import { Compartment, EditorSelection, EditorState, Prec, type Extension } from "@codemirror/state";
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
import { unifiedMergeView } from "@codemirror/merge";
import { api, type FileChange, type Hunk } from "./api";
import { changeMarkers } from "./changegutter";
import { basename, contextMenu, formatSize, h, isMod, toast } from "./dom";
import { languageFor } from "./languages";
import { vigieHighlight, vigieTheme } from "./theme";
import { t } from "./i18n";

export interface Tab {
  path: string;
  language: string;
  size: number;
  /** Git status of the file on the branch, if it changed. */
  change?: FileChange;
  /** Blocks changed compared with the base, in file order. */
  hunks: Hunk[];
  /** null when the file can't be shown (binary or too large). */
  state: EditorState | null;
  message?: string;
  scrollTop: number;
  /** Base version, read the first time it's needed; null if it can't be read. */
  original?: string | null;
  /** The old code is interleaved in the tab's state. */
  diffShown: boolean;
}

export interface Location {
  line: number;
  /** Column in UTF-16 units, starting at 0. */
  column?: number;
  length?: number;
}

interface Callbacks {
  onActiveChange: (tab: Tab | null) => void;
  /** Git status of a file on the branch. */
  getChange: (path: string) => FileChange | undefined;
  /** The cursor moved (to show "change 2 / 5"). */
  onCursorMove: () => void;
  /** Word clicked with ⌘ (or Ctrl): a class name, a file name… */
  onSymbolClick: (word: string) => void;
}

const MAX_TABS = 15;

/** Characters that make up a qualified PHP symbol: App\Models\User, $user, sum_points… */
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
 * Code viewer: a single CodeMirror EditorView, one EditorState per tab
 * (so each file keeps its selection, folding and position).
 * The document is read-only: you can select, search, copy and fold, never edit.
 */
export class CodeViewer {
  private readonly view: EditorView;
  private readonly message = h("div", { class: "viewer-message", hidden: true });
  private readonly tabs = new Map<string, Tab>();
  private order: string[] = [];
  private active: Tab | null = null;
  private readonly baseExtensions: Extension[];
  private readonly diff = new Compartment();
  private showOriginal = false;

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
      Prec.highest(
        keymap.of([
          { key: "Alt-ArrowDown", run: () => this.goToChange(1) },
          { key: "Alt-ArrowUp", run: () => this.goToChange(-1) },
          { key: "F7", run: () => this.goToChange(1) },
          { key: "Shift-F7", run: () => this.goToChange(-1) },
        ]),
      ),
      keymap.of([...searchKeymap, ...foldKeymap, ...defaultKeymap]),
      syntaxHighlighting(vigieHighlight),
      vigieTheme,
      EditorState.readOnly.of(true),
      EditorView.updateListener.of((update) => {
        if (update.selectionSet) this.callbacks.onCursorMove();
      }),
      EditorView.contentAttributes.of({ "aria-readonly": "true", "aria-label": t.codeReadOnly }),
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
    const isNew = !tab;
    if (!tab) {
      tab = await this.load(path);
      this.tabs.set(path, tab);
      this.order.push(path);
      if (this.order.length > MAX_TABS) this.close(this.order[0]);
    }
    // The first time a changed file is opened, we go straight to its first change.
    const target = location ?? (isNew && tab.hunks.length > 0 ? { line: tab.hunks[0].from } : undefined);
    // With a target position, we don't restore the old scroll: it would override the jump.
    this.activate(tab, !target);
    if (target) this.goTo(target);
  }

  /** Goes to the next (1) or previous (-1) change, wrapping around. Returns false if there are none. */
  goToChange(direction: 1 | -1): boolean {
    const tab = this.active;
    if (!tab?.state || tab.hunks.length === 0) return false;
    const current = this.view.state.doc.lineAt(this.view.state.selection.main.head).number;
    const hunks = tab.hunks;
    const next =
      direction === 1
        ? hunks.find((hunk) => hunk.from > current) ?? hunks[0]
        : [...hunks].reverse().find((hunk) => hunk.to < current) ?? hunks[hunks.length - 1];
    this.goTo({ line: next.from });
    return true;
  }

  /** Cursor position in the list of changes: "2 / 5", or null. */
  changePosition(): { index: number; total: number } | null {
    const tab = this.active;
    if (!tab?.state || tab.hunks.length === 0) return null;
    const current = this.view.state.doc.lineAt(this.view.state.selection.main.head).number;
    let index = 0;
    tab.hunks.forEach((hunk, position) => {
      if (hunk.from <= current) index = position + 1;
    });
    return { index, total: tab.hunks.length };
  }

  /** A file changed on the branch, still present and displayable, can show its old code. */
  canShowOriginal(tab: Tab): boolean {
    return tab.state !== null && tab.change !== undefined && tab.change.status !== "deleted";
  }

  /** Interleaves (or removes) the old code in every tab, starting with the active one. */
  setShowOriginal(value: boolean): void {
    this.showOriginal = value;
    if (this.active) void this.syncDiff(this.active);
  }

  /** Rereads the active file from disk (after the agent has run), keeping the position. */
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

  /** Keeps only the `kept` tabs; if the active tab goes away, `path` takes its place. */
  private keepOnly(kept: string[], path: string): void {
    for (const closed of this.order.filter((other) => !kept.includes(other))) this.tabs.delete(closed);
    this.order = kept;
    if (this.active && !this.tabs.has(this.active.path)) {
      this.active = null;
      this.activate(this.tabs.get(path)!);
      return;
    }
    this.renderTabs();
  }

  private showTabMenu(event: MouseEvent, path: string): void {
    const index = this.order.indexOf(path);
    contextMenu(event, [
      { label: t.close, run: () => this.close(path) },
      { label: t.closeOthers, disabled: this.order.length === 1, run: () => this.keepOnly([path], path) },
      {
        label: t.closeRight,
        disabled: index === this.order.length - 1,
        run: () => this.keepOnly(this.order.slice(0, index + 1), path),
      },
      { label: t.closeLeft, disabled: index === 0, run: () => this.keepOnly(this.order.slice(index), path) },
      { label: t.closeAll, run: () => this.closeAll() },
    ]);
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
    const change = this.callbacks.getChange(path);
    const deleted = change?.status === "deleted";
    // A file deleted on the branch stays readable: we show its base version.
    const file = deleted ? await api.baseFile(path) : await api.readFile(path);
    if (file.binary || file.tooLarge) {
      return {
        path,
        language: language.name,
        size: file.size,
        change,
        hunks: [],
        state: null,
        scrollTop: 0,
        message: file.binary
          ? t.binaryFile(basename(path))
          : t.tooLarge(basename(path), formatSize(file.size)),
        diffShown: false,
      };
    }
    const [languageExtension, hunks] = await Promise.all([
      language.load(),
      change && !deleted ? api.fileHunks(path, change.oldPath).catch(() => []) : Promise.resolve([]),
    ]);
    const doc = EditorState.create({ doc: file.content }).doc;
    const state = EditorState.create({
      doc,
      extensions: [this.baseExtensions, languageExtension, changeMarkers(doc, hunks, deleted), this.diff.of([])],
    });
    return { path, language: language.name, size: file.size, change, hunks, state, scrollTop: 0, diffShown: false };
  }

  /** Brings the active tab in line with the "Old code" choice, reading the base if needed. */
  private async syncDiff(tab: Tab): Promise<void> {
    const wanted = this.showOriginal && this.canShowOriginal(tab);
    if (tab.diffShown === wanted) return;
    if (wanted && tab.original === undefined) {
      tab.original = await this.loadOriginal(tab.change!);
      // The choice or the tab may have changed during the read: start again from the current state.
      if (this.active === tab) await this.syncDiff(tab);
      return;
    }
    if (wanted && tab.original === null) return;
    tab.diffShown = wanted;
    this.view.dispatch({
      effects: this.diff.reconfigure(
        wanted ? unifiedMergeView({ original: tab.original!, mergeControls: false, gutter: false }) : [],
      ),
    });
  }

  private async loadOriginal(change: FileChange): Promise<string | null> {
    // An added file doesn't exist in the base: all its content is new.
    if (change.status === "added") return "";
    try {
      const file = await api.baseFile(change.oldPath ?? change.path);
      return file.binary || file.tooLarge ? null : file.content;
    } catch (error) {
      toast(t.cannotReadOriginal(error));
      return null;
    }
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
    void this.syncDiff(tab);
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
          { class: "tab-close", "aria-label": t.closeTab(basename(path)), title: t.close },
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
        // middle click: close
        tab.addEventListener("auxclick", (event) => {
          if (event.button === 1) this.close(path);
        });
        tab.addEventListener("contextmenu", (event) => this.showTabMenu(event, path));
        return tab;
      }),
    );
    this.tabBar.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}
