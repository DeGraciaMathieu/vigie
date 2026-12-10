import { EditorSelection, EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { bracketMatching, foldGutter, foldKeymap, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { defaultKeymap } from "@codemirror/commands";
import { api } from "./api";
import { basename, formatSize, h, isMod } from "./dom";
import { languageFor } from "./languages";
import { vigieHighlight, vigieTheme } from "./theme";

export interface Tab {
  path: string;
  language: string;
  size: number;
  /** null quand le fichier n'est pas affichable (binaire ou trop gros). */
  state: EditorState | null;
  message?: string;
  scrollTop: number;
}

export interface Location {
  line: number;
  /** Colonne en unités UTF-16, à partir de 0. */
  column?: number;
  length?: number;
}

interface Callbacks {
  onActiveChange: (tab: Tab | null) => void;
  /** Mot cliqué avec ⌘ (ou Ctrl) : nom de classe, de fichier… */
  onSymbolClick: (word: string) => void;
}

const MAX_TABS = 15;

/** Caractères qui composent un symbole PHP qualifié : App\Models\User, $user, sum_points… */
const SYMBOL_CHAR = /[\w\\$]/;

function wordAt(state: EditorState, position: number): string | null {
  const line = state.doc.lineAt(position);
  const text = line.text;
  let start = position - line.from;
  let end = start;
  while (start > 0 && SYMBOL_CHAR.test(text[start - 1])) start--;
  while (end < text.length && SYMBOL_CHAR.test(text[end])) end++;
  const word = text.slice(start, end).replace(/^\\+|\\+$/g, "");
  return word.length > 0 ? word : null;
}

/**
 * Visionneuse de code : un seul EditorView CodeMirror, un EditorState par onglet
 * (on garde ainsi la sélection, le pliage et la position de chaque fichier).
 * Le document est en lecture seule : on peut sélectionner, chercher, copier, plier, jamais modifier.
 */
export class CodeViewer {
  private readonly view: EditorView;
  private readonly message = h("div", { class: "viewer-message", hidden: true });
  private readonly tabs = new Map<string, Tab>();
  private order: string[] = [];
  private active: Tab | null = null;
  private readonly baseExtensions: Extension[];

  constructor(
    private readonly tabBar: HTMLElement,
    host: HTMLElement,
    private readonly callbacks: Callbacks,
  ) {
    this.baseExtensions = [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      foldGutter(),
      drawSelection(),
      highlightActiveLine(),
      bracketMatching(),
      highlightSelectionMatches(),
      search({ top: true }),
      keymap.of([...searchKeymap, ...foldKeymap, ...defaultKeymap]),
      syntaxHighlighting(vigieHighlight),
      vigieTheme,
      EditorState.readOnly.of(true),
      EditorView.contentAttributes.of({ "aria-readonly": "true", "aria-label": "Code (lecture seule)" }),
      EditorView.domEventHandlers({
        mousedown: (event, view) => {
          if (event.button !== 0 || !isMod(event)) return false;
          const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
          if (position === null) return false;
          const word = wordAt(view.state, position);
          if (!word) return false;
          event.preventDefault();
          this.callbacks.onSymbolClick(word);
          return true;
        },
      }),
    ];
    this.view = new EditorView({ parent: host, state: EditorState.create({ extensions: this.baseExtensions }) });
    host.append(this.message);
    this.view.dom.hidden = true;
  }

  get activePath(): string | null {
    return this.active?.path ?? null;
  }

  async open(path: string, location?: Location): Promise<void> {
    let tab = this.tabs.get(path);
    if (!tab) {
      tab = await this.load(path);
      this.tabs.set(path, tab);
      this.order.push(path);
      if (this.order.length > MAX_TABS) this.close(this.order[0]);
    }
    // Avec une position cible, on ne restaure pas l'ancien défilement : il écraserait le saut.
    this.activate(tab, !location);
    if (location) this.goTo(location);
  }

  /** Relit le fichier actif sur le disque (après un passage de l'agent), en gardant la position. */
  async reload(): Promise<void> {
    const current = this.active;
    if (!current) return;
    const scrollTop = this.view.scrollDOM.scrollTop;
    const previousLine = current.state ? current.state.doc.lineAt(this.view.state.selection.main.head).number : 1;
    const fresh = await this.load(current.path);
    fresh.scrollTop = scrollTop;
    if (fresh.state) {
      const line = fresh.state.doc.line(Math.min(previousLine, fresh.state.doc.lines));
      fresh.state = fresh.state.update({ selection: EditorSelection.cursor(line.from) }).state;
    }
    this.tabs.set(current.path, fresh);
    this.active = null;
    this.activate(fresh);
  }

  close(path: string): void {
    const tab = this.tabs.get(path);
    if (!tab) return;
    const index = this.order.indexOf(path);
    this.tabs.delete(path);
    this.order.splice(index, 1);
    if (this.active === tab) {
      this.active = null;
      const next = this.order[Math.min(index, this.order.length - 1)];
      if (next) {
        this.activate(this.tabs.get(next)!);
        return;
      }
      this.view.dom.hidden = true;
      this.message.hidden = true;
      this.callbacks.onActiveChange(null);
    }
    this.renderTabs();
  }

  closeAll(): void {
    this.tabs.clear();
    this.order = [];
    this.active = null;
    this.view.setState(EditorState.create({ extensions: this.baseExtensions }));
    this.view.dom.hidden = true;
    this.message.hidden = true;
    this.renderTabs();
    this.callbacks.onActiveChange(null);
  }

  focus(): void {
    if (this.active?.state) this.view.focus();
  }

  private async load(path: string): Promise<Tab> {
    const language = languageFor(path);
    const file = await api.readFile(path);
    if (file.binary || file.tooLarge) {
      return {
        path,
        language: language.name,
        size: file.size,
        state: null,
        scrollTop: 0,
        message: file.binary
          ? `${basename(path)} est un fichier binaire : il n'est pas affiché.`
          : `${basename(path)} pèse ${formatSize(file.size)} : trop lourd pour l'aperçu.`,
      };
    }
    const languageExtension = await language.load();
    const state = EditorState.create({
      doc: file.content,
      extensions: [this.baseExtensions, languageExtension],
    });
    return { path, language: language.name, size: file.size, state, scrollTop: 0 };
  }

  private activate(tab: Tab, restoreScroll = true): void {
    if (this.active && this.active !== tab && this.active.state) {
      this.active.state = this.view.state;
      this.active.scrollTop = this.view.scrollDOM.scrollTop;
    }
    this.active = tab;

    if (tab.state) {
      this.message.hidden = true;
      this.view.dom.hidden = false;
      this.view.setState(tab.state);
      if (restoreScroll) {
        const scrollTop = tab.scrollTop;
        requestAnimationFrame(() => (this.view.scrollDOM.scrollTop = scrollTop));
      }
    } else {
      this.view.dom.hidden = true;
      this.message.hidden = false;
      this.message.textContent = tab.message ?? "";
    }
    this.renderTabs();
    this.callbacks.onActiveChange(tab);
  }

  private goTo(location: Location): void {
    const state = this.active?.state;
    if (!state) return;
    const line = state.doc.line(Math.max(1, Math.min(location.line, state.doc.lines)));
    const from = Math.min(line.from + (location.column ?? 0), line.to);
    const to = Math.min(from + (location.length ?? 0), line.to);
    this.view.dispatch({
      selection: EditorSelection.range(from, to),
      effects: EditorView.scrollIntoView(from, { y: "center" }),
    });
    this.view.focus();
  }

  private renderTabs(): void {
    this.tabBar.replaceChildren(
      ...this.order.map((path) => {
        const isActive = this.active?.path === path;
        const close = h(
          "button",
          { class: "tab-close", "aria-label": `Fermer ${basename(path)}`, title: "Fermer" },
          "×",
        );
        close.addEventListener("click", (event) => {
          event.stopPropagation();
          this.close(path);
        });
        const tab = h(
          "div",
          { class: `tab${isActive ? " active" : ""}`, role: "tab", "aria-selected": String(isActive), title: path },
          h("button", { class: "tab-label" }, basename(path)),
          close,
        );
        tab.querySelector(".tab-label")!.addEventListener("click", () => this.activate(this.tabs.get(path)!));
        // clic molette : fermer
        tab.addEventListener("auxclick", (event) => {
          if (event.button === 1) this.close(path);
        });
        return tab;
      }),
    );
    this.tabBar.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}
