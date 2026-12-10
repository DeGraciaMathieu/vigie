import type { ChangeStatus, FileChange, GitChanges } from "./api";
import { append, basename, dirname, h } from "./dom";

export const STATUS_LETTER: Record<ChangeStatus, string> = {
  added: "A",
  modified: "M",
  deleted: "D",
  renamed: "R",
};

export const STATUS_LABEL: Record<ChangeStatus, string> = {
  added: "Ajouté",
  modified: "Modifié",
  deleted: "Supprimé",
  renamed: "Renommé",
};

/** Pastille A / M / D / R, partagée par la liste, l'arbre et ⌘P. */
export function statusBadge(change: FileChange): HTMLElement {
  return h(
    "span",
    { class: `status-badge status-${change.status}`, title: STATUS_LABEL[change.status] },
    STATUS_LETTER[change.status],
  );
}

export function lineStats(change: FileChange): HTMLElement | null {
  if (change.additions === null && change.deletions === null) {
    return h("span", { class: "change-stats" }, "binaire");
  }
  return h(
    "span",
    { class: "change-stats" },
    change.additions ? h("span", { class: "stat-added" }, `+${change.additions}`) : null,
    change.deletions ? h("span", { class: "stat-deleted" }, `−${change.deletions}`) : null,
  );
}

/** Les changements indexés pour des recherches rapides (arbre, ⌘P, recherche). */
export class ChangeIndex {
  readonly byPath = new Map<string, FileChange>();
  /** Dossiers qui contiennent au moins un changement (pour les pastilles et le filtre de l'arbre). */
  readonly dirs = new Set<string>();

  constructor(readonly data: GitChanges | null) {
    for (const change of data?.changes ?? []) {
      this.byPath.set(change.path, change);
      let dir = dirname(change.path);
      while (dir) {
        this.dirs.add(dir);
        dir = dirname(dir);
      }
    }
  }

  get(path: string): FileChange | undefined {
    return this.byPath.get(path);
  }

  get size(): number {
    return this.byPath.size;
  }

  /** Fichiers encore présents sur le disque, dans l'ordre de la liste. */
  existingPaths(): string[] {
    return [...this.byPath.values()].filter((change) => change.status !== "deleted").map((change) => change.path);
  }
}

type Filter = "all" | "uncommitted";

interface Callbacks {
  onOpen: (path: string) => void;
  onBaseChange: (base: string) => void;
  onRefresh: () => void;
}

/** Panneau « Changements » : ce qui a bougé sur la branche, groupé par dossier. */
export class ChangesPanel {
  private readonly header = h("div", { class: "changes-header" });
  private readonly list = h("div", { class: "changes-list" });
  private filter: Filter = "all";
  private index = new ChangeIndex(null);
  private activePath: string | null = null;

  constructor(
    container: HTMLElement,
    private readonly callbacks: Callbacks,
  ) {
    container.append(this.header, this.list);
  }

  render(index: ChangeIndex): void {
    this.index = index;
    this.renderHeader();
    this.renderList();
  }

  setActive(path: string | null): void {
    this.activePath = path;
    for (const row of this.list.querySelectorAll<HTMLElement>(".change-row")) {
      row.classList.toggle("active", row.dataset.path === path);
    }
  }

  private renderHeader(): void {
    const data = this.index.data;
    if (!data) {
      this.header.replaceChildren(h("div", { class: "changes-message" }, "Lecture de Git…"));
      return;
    }
    if (!data.isRepo) {
      this.header.replaceChildren(h("div", { class: "changes-message" }, data.message ?? "Pas de dépôt Git."));
      return;
    }

    const select = h("select", { class: "base-select", "aria-label": "Branche de comparaison" });
    const bases = new Set([...(data.base ? [data.base] : []), ...data.availableBases]);
    for (const base of bases) {
      const option = h("option", { value: base }, base);
      if (base === data.base) option.selected = true;
      select.append(option);
    }
    select.addEventListener("change", () => this.callbacks.onBaseChange(select.value));

    const refresh = h("button", { class: "icon-button", title: "Relire les changements", "aria-label": "Relire les changements" });
    refresh.innerHTML =
      '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></svg>';
    refresh.addEventListener("click", () => this.callbacks.onRefresh());

    const changes = data.changes;
    const uncommitted = changes.filter((change) => change.uncommitted).length;
    const additions = changes.reduce((sum, change) => sum + (change.additions ?? 0), 0);
    const deletions = changes.reduce((sum, change) => sum + (change.deletions ?? 0), 0);

    const filterButton = (value: Filter, label: string, count: number) => {
      const button = h(
        "button",
        { class: `filter-chip${this.filter === value ? " active" : ""}`, "aria-pressed": String(this.filter === value) },
        label,
        h("span", { class: "filter-count" }, String(count)),
      );
      button.addEventListener("click", () => {
        this.filter = value;
        this.renderHeader();
        this.renderList();
      });
      return button;
    };

    this.header.replaceChildren();
    append(
      this.header,
      h(
        "div",
        { class: "changes-branch" },
        h("span", { class: "branch-name", title: data.branch ?? "" }, data.branch ?? "?"),
        h("span", { class: "branch-vs" }, "comparé à"),
        select,
        refresh,
      ),
      h(
        "div",
        { class: "changes-summary" },
        `${changes.length} fichier${changes.length > 1 ? "s" : ""} · `,
        h("span", { class: "stat-added" }, `+${additions}`),
        " ",
        h("span", { class: "stat-deleted" }, `−${deletions}`),
        ` · ${data.commits} commit${data.commits > 1 ? "s" : ""}`,
      ),
      data.message ? h("div", { class: "changes-message" }, data.message) : null,
      changes.length > 0
        ? h(
            "div",
            { class: "changes-filters", role: "group", "aria-label": "Filtrer les changements" },
            filterButton("all", "Tout", changes.length),
            filterButton("uncommitted", "Non commité", uncommitted),
          )
        : null,
    );
  }

  private renderList(): void {
    const data = this.index.data;
    if (!data?.isRepo) {
      this.list.replaceChildren();
      return;
    }
    const changes = data.changes.filter((change) => this.filter === "all" || change.uncommitted);
    if (changes.length === 0) {
      this.list.replaceChildren(
        h(
          "div",
          { class: "changes-empty" },
          this.filter === "uncommitted" ? "Tout est commité." : "Aucun changement sur cette branche.",
        ),
      );
      return;
    }

    const groups = new Map<string, FileChange[]>();
    for (const change of changes) {
      const dir = dirname(change.path);
      groups.set(dir, [...(groups.get(dir) ?? []), change]);
    }

    this.list.replaceChildren(
      ...[...groups].map(([dir, files]) =>
        h(
          "div",
          { class: "changes-group" },
          h("div", { class: "changes-dir", title: dir || "racine" }, dir || "racine du dossier"),
          ...files.map((change) => this.row(change)),
        ),
      ),
    );
  }

  private row(change: FileChange): HTMLElement {
    const row = h(
      "button",
      {
        class: `change-row${change.path === this.activePath ? " active" : ""}${change.status === "deleted" ? " is-deleted" : ""}`,
        title: change.oldPath ? `${change.oldPath} → ${change.path}` : change.path,
      },
      statusBadge(change),
      h(
        "span",
        { class: "change-name" },
        basename(change.path),
        change.oldPath ? h("span", { class: "change-old" }, ` ← ${basename(change.oldPath)}`) : null,
      ),
      change.uncommitted ? h("span", { class: "uncommitted-dot", title: "Pas encore commité" }) : null,
      lineStats(change),
    );
    row.dataset.path = change.path;
    row.addEventListener("click", () => this.callbacks.onOpen(change.path));
    return row;
  }
}
