import type { FileChange } from "./api";
import { statusBadge } from "./changes";
import { basename, dirname, h } from "./dom";

interface Scored {
  path: string;
  score: number;
  /** Positions des caractères trouvés, pour les surligner. */
  hits: number[];
}

const MAX_RESULTS = 60;
/** Bonus de score des fichiers modifiés sur la branche : à pertinence proche, ils passent devant. */
const CHANGED_BONUS = 10;

/**
 * Recherche floue sur le chemin. Chaque mot de la requête doit s'y retrouver, lettres dans l'ordre,
 * mais les mots entre eux peuvent venir dans n'importe quel ordre (« user model »).
 * On favorise les lettres consécutives, les débuts de mot et les correspondances dans le nom du fichier.
 */
export function fuzzyScore(query: string, path: string): Scored | null {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { path, score: 0, hits: [] };
  const haystack = path.toLowerCase();
  const nameStart = path.lastIndexOf("/") + 1;
  let score = -path.length * 0.02;
  const hits: number[] = [];
  for (const token of tokens) {
    const result = scoreToken(token, path, haystack, nameStart);
    if (!result) return null;
    score += result.score;
    hits.push(...result.hits);
  }
  return { path, score, hits };
}

function scoreToken(
  needle: string,
  path: string,
  haystack: string,
  nameStart: number,
): { score: number; hits: number[] } | null {
  const hits: number[] = [];
  let score = 0;
  let previous = -2;
  let position = 0;

  for (const char of needle) {
    const found = haystack.indexOf(char, position);
    if (found === -1) return null;
    hits.push(found);
    score += 1;
    if (found === previous + 1) score += 5;
    const before = path[found - 1];
    if (found === 0 || before === "/" || before === "_" || before === "-" || before === "." ||
      (path[found] !== path[found].toLowerCase() && before === before?.toLowerCase())) {
      score += 4;
    }
    if (found >= nameStart) score += 2;
    previous = found;
    position = found + 1;
  }
  // Nom de fichier qui commence par la requête : très probablement ce qu'on cherche.
  if (haystack.slice(nameStart).startsWith(needle)) score += 15;
  return { score, hits };
}

/** Palette d'ouverture rapide de fichier (⌘P). */
export class QuickOpen {
  private readonly overlay: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly list: HTMLElement;
  private results: Scored[] = [];
  private selected = 0;
  private files: string[] = [];
  private previousFocus: HTMLElement | null = null;

  constructor(
    private readonly getFiles: () => Promise<string[]>,
    private readonly getChange: (path: string) => FileChange | undefined,
    private readonly onOpen: (path: string) => void,
  ) {
    this.input = h("input", {
      class: "quickopen-input",
      type: "text",
      placeholder: "Nom de fichier ou chemin…",
      "aria-label": "Aller au fichier",
      autocomplete: "off",
      spellcheck: "false",
    });
    this.list = h("div", { class: "quickopen-list", role: "listbox" });
    this.overlay = h(
      "div",
      { class: "overlay", hidden: true },
      h("div", { class: "quickopen", role: "dialog", "aria-label": "Aller au fichier" }, this.input, this.list),
    );
    document.body.append(this.overlay);

    this.overlay.addEventListener("mousedown", (event) => {
      if (event.target === this.overlay) this.close();
    });
    this.input.addEventListener("input", () => this.update());
    this.input.addEventListener("keydown", (event) => this.onKey(event));
  }

  async open(initialQuery = ""): Promise<void> {
    this.previousFocus = document.activeElement as HTMLElement | null;
    this.overlay.hidden = false;
    this.input.value = initialQuery;
    this.input.focus();
    this.input.select();
    this.list.replaceChildren(h("div", { class: "quickopen-hint" }, "Indexation des fichiers…"));
    this.files = await this.getFiles();
    this.update();
  }

  close(): void {
    this.overlay.hidden = true;
    this.previousFocus?.focus();
  }

  get isOpen(): boolean {
    return !this.overlay.hidden;
  }

  private update(): void {
    const query = this.input.value.trim();
    const scored: Scored[] = [];
    for (const path of this.files) {
      const result = fuzzyScore(query, path);
      if (!result) continue;
      if (this.getChange(path)) result.score += CHANGED_BONUS;
      scored.push(result);
    }
    // Sans requête : les fichiers modifiés d'abord, puis le reste dans l'ordre alphabétique.
    scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    this.results = scored.slice(0, MAX_RESULTS);
    this.selected = 0;
    this.render();
  }

  private render(): void {
    if (this.results.length === 0) {
      this.list.replaceChildren(h("div", { class: "quickopen-hint" }, "Aucun fichier ne correspond."));
      return;
    }
    this.list.replaceChildren(
      ...this.results.map((result, index) => {
        const name = basename(result.path);
        const nameStart = result.path.length - name.length;
        const row = h(
          "div",
          { class: `quickopen-row${index === this.selected ? " selected" : ""}`, role: "option" },
          h("span", { class: "quickopen-name" }, ...this.marked(name, result.hits, nameStart)),
          h("span", { class: "quickopen-dir" }, dirname(result.path)),
        );
        const change = this.getChange(result.path);
        if (change) row.append(statusBadge(change));
        row.addEventListener("mousedown", (event) => {
          event.preventDefault();
          this.choose(index);
        });
        return row;
      }),
    );
    this.list.children[this.selected]?.scrollIntoView({ block: "nearest" });
  }

  private marked(text: string, hits: number[], offset: number): Node[] {
    const set = new Set(hits.map((hit) => hit - offset));
    return [...text].map((char, index) =>
      set.has(index) ? h("mark", {}, char) : document.createTextNode(char),
    );
  }

  private onKey(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      this.close();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      this.selected = Math.min(this.selected + 1, this.results.length - 1);
      this.render();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      this.selected = Math.max(this.selected - 1, 0);
      this.render();
    } else if (event.key === "Enter") {
      event.preventDefault();
      this.choose(this.selected);
    }
  }

  private choose(index: number): void {
    const result = this.results[index];
    if (!result) return;
    this.overlay.hidden = true;
    this.onOpen(result.path);
  }
}
