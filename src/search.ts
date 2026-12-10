import { api, type SearchMatch } from "./api";
import { basename, dirname, h, highlight } from "./dom";
import type { Location } from "./viewer";

/** Recherche de texte dans tout le dossier, résultats groupés par fichier. */
export class SearchPanel {
  private readonly input: HTMLInputElement;
  private readonly caseToggle: HTMLButtonElement;
  private readonly summary: HTMLElement;
  private readonly results: HTMLElement;
  private caseSensitive = false;
  private onlyChanged = false;
  private readonly changedToggle: HTMLButtonElement;
  private requestId = 0;
  private debounce: number | undefined;

  constructor(
    container: HTMLElement,
    private readonly onOpen: (path: string, location: Location) => void,
    /** Fichiers modifiés sur la branche, ou null hors d'un dépôt Git. */
    private readonly getChangedPaths: () => string[] | null,
  ) {
    this.input = h("input", {
      class: "search-input",
      type: "text",
      placeholder: "Rechercher dans le code",
      "aria-label": "Rechercher dans le code",
      spellcheck: "false",
    });
    this.caseToggle = h(
      "button",
      { class: "search-case", title: "Respecter la casse", "aria-pressed": "false" },
      "Aa",
    );
    this.changedToggle = h(
      "button",
      { class: "search-scope", title: "Chercher seulement dans les fichiers modifiés sur la branche", "aria-pressed": "false" },
      "Modifiés seulement",
    );
    this.summary = h("div", { class: "search-summary" });
    this.results = h("div", { class: "search-results" });
    container.append(
      h("div", { class: "search-bar" }, this.input, this.caseToggle),
      h("div", { class: "search-options" }, this.changedToggle),
      this.summary,
      this.results,
    );
    this.changedToggle.addEventListener("click", () => {
      this.onlyChanged = !this.onlyChanged;
      this.changedToggle.setAttribute("aria-pressed", String(this.onlyChanged));
      this.run();
    });

    this.input.addEventListener("input", () => {
      window.clearTimeout(this.debounce);
      this.debounce = window.setTimeout(() => this.run(), 300);
    });
    this.input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        window.clearTimeout(this.debounce);
        this.run();
      }
    });
    this.caseToggle.addEventListener("click", () => {
      this.caseSensitive = !this.caseSensitive;
      this.caseToggle.setAttribute("aria-pressed", String(this.caseSensitive));
      this.run();
    });
  }

  focus(prefill?: string): void {
    if (prefill) this.input.value = prefill;
    this.input.focus();
    this.input.select();
    if (prefill) this.run();
  }

  clear(): void {
    this.input.value = "";
    this.summary.textContent = "";
    this.results.replaceChildren();
  }

  private async run(): Promise<void> {
    const query = this.input.value;
    const id = ++this.requestId;
    if (query.trim().length < 2) {
      this.summary.textContent = query ? "Tapez au moins 2 caractères." : "";
      this.results.replaceChildren();
      return;
    }
    const paths = this.onlyChanged ? this.getChangedPaths() ?? [] : null;
    if (paths && paths.length === 0) {
      this.summary.textContent = "Aucun fichier modifié sur la branche.";
      this.results.replaceChildren();
      return;
    }
    this.summary.textContent = "Recherche…";
    try {
      const result = await api.searchText(query, this.caseSensitive, paths);
      if (id !== this.requestId) return; // une recherche plus récente est partie entre-temps
      this.render(query, result.matches, result.truncated);
    } catch (error) {
      if (id === this.requestId) this.summary.textContent = String(error);
    }
  }

  private render(query: string, matches: SearchMatch[], truncated: boolean): void {
    const byFile = new Map<string, SearchMatch[]>();
    for (const match of matches) {
      const list = byFile.get(match.path) ?? [];
      list.push(match);
      byFile.set(match.path, list);
    }
    const count = `${matches.length}${truncated ? "+" : ""} résultat${matches.length > 1 ? "s" : ""}`;
    this.summary.textContent =
      matches.length === 0 ? "Aucun résultat." : `${count} dans ${byFile.size} fichier${byFile.size > 1 ? "s" : ""}`;

    this.results.replaceChildren(
      ...[...byFile].map(([path, fileMatches]) =>
        h(
          "div",
          { class: "search-file" },
          h(
            "div",
            { class: "search-file-name", title: path },
            h("span", {}, basename(path)),
            h("span", { class: "search-file-dir" }, dirname(path)),
          ),
          ...fileMatches.map((match) => {
            const row = h(
              "button",
              { class: "search-match" },
              h("span", { class: "search-line" }, String(match.line)),
              h("span", { class: "search-preview" }, ...highlight(match.preview.trimStart(), query)),
            );
            row.addEventListener("click", () =>
              this.onOpen(match.path, { line: match.line, column: match.column, length: match.length }),
            );
            return row;
          }),
        ),
      ),
    );
  }
}
