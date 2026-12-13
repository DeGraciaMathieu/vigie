import type { ChangeStatus, FileChange, GitChanges, Review, ReviewFinding, RiskScore } from "./api";
import { emptyAudit, type AuditState } from "./audit";
import { ChangeTree } from "./changetree";
import { append, basename, dirname, h } from "./dom";
import { t } from "./i18n";
import { hideQualityPopover, qualityPopover } from "./qualitypopover";

export const STATUS_LETTER: Record<ChangeStatus, string> = {
  added: "A",
  modified: "M",
  deleted: "D",
  renamed: "R",
};

export const STATUS_LABEL: Record<ChangeStatus, string> = {
  added: t.statusAdded,
  modified: t.statusModified,
  deleted: t.statusDeleted,
  renamed: t.statusRenamed,
};

/** A / M / D / R badge, shared by the list, the tree and ⌘P. */
export function statusBadge(change: FileChange): HTMLElement {
  return h(
    "span",
    { class: `status-badge status-${change.status}`, title: STATUS_LABEL[change.status] },
    STATUS_LETTER[change.status],
  );
}

export function lineStats(change: FileChange): HTMLElement | null {
  if (change.additions === null && change.deletions === null) {
    return h("span", { class: "change-stats" }, t.binary);
  }
  return h(
    "span",
    { class: "change-stats" },
    change.additions ? h("span", { class: "stat-added" }, `+${change.additions}`) : null,
    change.deletions ? h("span", { class: "stat-deleted" }, `−${change.deletions}`) : null,
  );
}

/** Changes indexed for fast lookups (tree, ⌘P, search). */
export class ChangeIndex {
  readonly byPath = new Map<string, FileChange>();
  /** Folders that contain at least one change (for the dots and the tree filter). */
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

  /** Files still on disk, in list order. */
  existingPaths(): string[] {
    return [...this.byPath.values()].filter((change) => change.status !== "deleted").map((change) => change.path);
  }
}

/** Composite risk of every file, as the backend computed it (0–100 absolute). */
export class RiskIndex {
  private readonly byPath: Map<string, RiskScore>;

  constructor(scores: RiskScore[] = []) {
    this.byPath = new Map(scores.map((entry) => [entry.file, entry]));
  }

  get empty(): boolean {
    return this.byPath.size === 0;
  }

  /** The file's 0–100 score, or null when the file wasn't analyzed. */
  percent(path: string): number | null {
    const entry = this.byPath.get(path);
    return entry === undefined ? null : Math.round(Math.min(100, Math.max(0, entry.score)));
  }

  /** Everything behind the score, for the popover's breakdown. */
  details(path: string): RiskScore | null {
    return this.byPath.get(path) ?? null;
  }

  level(percent: number | null): "high" | "medium" | null {
    return percent === null ? null : percent >= 66 ? "high" : percent >= 33 ? "medium" : null;
  }
}

type Filter = "all" | "todo" | "reviewed" | "uncommitted";
type View = "list" | "tree";
type Sort = "folder" | "risk";

interface Callbacks {
  onOpen: (path: string) => void;
  onBaseChange: (base: string) => void;
  onRefresh: () => void;
  /** Every file in the folder, to place the changes in the Tree view. */
  getFiles: () => Promise<string[]>;
}

/** "Changes" panel: what moved on the branch, grouped by folder. */
export class ChangesPanel {
  private readonly header = h("div", { class: "changes-header" });
  private readonly list = h("div", { class: "changes-list" });
  private readonly tree: ChangeTree;
  private filter: Filter = "all";
  private view: View = "tree";
  private sort: Sort = "folder";
  private index = new ChangeIndex(null);
  private reviewError: string | null = null;
  private findingsByFile = new Map<string, ReviewFinding[]>();
  private risk = new RiskIndex();
  /** The progressive audit: which files the user has reviewed, which ones came back. */
  private audit: AuditState = emptyAudit();
  private activePath: string | null = null;
  /** Discards a Tree view whose file list arrives after a newer render. */
  private renderToken = 0;

  constructor(
    container: HTMLElement,
    private readonly callbacks: Callbacks,
  ) {
    container.append(this.header, this.list);
    this.tree = new ChangeTree(this.list, (change, prefix, depth) => this.row(change, prefix, depth));
  }

  render(index: ChangeIndex): void {
    this.index = index;
    this.renderHeader();
    this.renderList();
  }

  /** Quality findings of the branch (ast-metrics), shown next to the Git changes. */
  setReview(review: Review | null, error: string | null = null): void {
    this.reviewError = error;
    this.findingsByFile = new Map();
    for (const finding of [...(review?.regressions ?? []), ...(review?.improvements ?? [])]) {
      this.findingsByFile.set(finding.file, [...(this.findingsByFile.get(finding.file) ?? []), finding]);
    }
    this.renderHeader();
    this.renderList();
  }

  /** Risk of every file of the project (churn × complexity), to spot hotspots. */
  setRisk(risk: RiskIndex): void {
    this.risk = risk;
    this.renderHeader();
    this.renderList();
  }

  /** The progressive audit: reviewed files wear a tick, retouched ones say why they came back. */
  setAudit(audit: AuditState): void {
    this.audit = audit;
    this.renderHeader();
    this.renderList();
  }

  private isReviewed(path: string): boolean {
    return path in this.audit.reviewed;
  }

  /** The current filter as a predicate, shared by the list and the tree. */
  private shows(change: FileChange): boolean {
    switch (this.filter) {
      case "todo":
        return !this.isReviewed(change.path);
      case "reviewed":
        return this.isReviewed(change.path);
      case "uncommitted":
        return change.uncommitted;
      default:
        return true;
    }
  }

  /** Only when ast-metrics failed: the findings themselves live on the file rows. */
  private qualityLine(): HTMLElement | null {
    if (this.reviewError) return h("div", { class: "changes-quality quality-error" }, t.qualityError(this.reviewError));
    return null;
  }

  /**
   * The file's risk score when it deserves attention (≥ 33): a weak score on
   * every row would say nothing. A file with findings but a weak or missing
   * score shows ▲/✓ instead, so the popover stays reachable.
   */
  private qualityIndicator(path: string): HTMLElement | null {
    const findings = this.findingsByFile.get(path);
    const risk = this.risk.percent(path);
    const level = this.risk.level(risk);
    if (!level && !findings?.length) return null;
    let indicator: HTMLElement;
    if (level) {
      indicator = h("span", { class: `risk-score risk-pill risk-${level}` }, String(risk));
      if (!findings?.length) indicator.append(h("span", { class: "sr-only" }, t.riskTitle(risk as number)));
    } else {
      const severities = (findings ?? []).filter((finding) => finding.kind === "regression").map((finding) => finding.severity);
      const worst = severities.includes("high") ? "high" : severities.length > 0 ? "medium" : null;
      indicator = h("span", { class: `risk-score${worst ? ` risk-${worst}` : " improvement"}` }, worst ? "▲" : "✓");
    }
    if (findings?.length) {
      indicator.append(
        h("span", { class: "sr-only" }, [t.qualityBadge(findings.length), ...findings.map((finding) => finding.message)].join(". ")),
      );
    }
    const details = this.risk.details(path);
    if (findings?.length || details) qualityPopover(indicator, path, findings ?? [], details);
    return indicator;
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
      this.header.replaceChildren(h("div", { class: "changes-message" }, t.readingGit));
      return;
    }
    if (!data.isRepo) {
      this.header.replaceChildren(h("div", { class: "changes-message" }, data.message ?? t.noGitRepo));
      return;
    }

    const select = h("select", { class: "base-select", "aria-label": t.compareBranch });
    const bases = new Set([...(data.base ? [data.base] : []), ...data.availableBases]);
    for (const base of bases) {
      const option = h("option", { value: base }, base);
      if (base === data.base) option.selected = true;
      select.append(option);
    }
    select.addEventListener("change", () => this.callbacks.onBaseChange(select.value));

    const refresh = h("button", { class: "icon-button", title: t.reloadChanges, "aria-label": t.reloadChanges });
    refresh.innerHTML =
      '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></svg>';
    refresh.addEventListener("click", () => this.callbacks.onRefresh());

    const changes = data.changes;
    const uncommitted = changes.filter((change) => change.uncommitted).length;
    const reviewed = changes.filter((change) => this.isReviewed(change.path)).length;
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

    const sortButton = () => {
      const button = h(
        "button",
        {
          class: `filter-chip${this.sort === "risk" ? " active" : ""}`,
          "aria-pressed": String(this.sort === "risk"),
          title: t.sortRiskTitle,
        },
        t.sortRisk,
      );
      button.addEventListener("click", () => {
        this.sort = this.sort === "risk" ? "folder" : "risk";
        this.renderHeader();
        this.renderList();
      });
      return button;
    };

    const viewButton = (value: View, label: string) => {
      const button = h("button", { "aria-pressed": String(this.view === value) }, label);
      button.addEventListener("click", () => {
        this.view = value;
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
        h("span", { class: "branch-vs" }, t.comparedTo),
        select,
        refresh,
      ),
      h(
        "div",
        { class: "changes-summary" },
        t.summaryFiles(changes.length),
        h("span", { class: "stat-added" }, `+${additions}`),
        " ",
        h("span", { class: "stat-deleted" }, `−${deletions}`),
        t.summaryCommits(data.commits),
      ),
      changes.length > 0
        ? h(
            "div",
            { class: "audit-progress" },
            h("span", {}, t.auditProgress(reviewed, changes.length)),
            h("span", { class: "audit-bar" }, h("i", { style: `width: ${(reviewed / changes.length) * 100}%` })),
          )
        : null,
      changes.length > 0 ? this.qualityLine() : null,
      data.message ? h("div", { class: "changes-message" }, data.message) : null,
      changes.length > 0
        ? h(
            "div",
            { class: "changes-controls" },
            h(
              "div",
              { class: "changes-filters", role: "group", "aria-label": t.filterChanges },
              filterButton("all", t.filterAll, changes.length),
              filterButton("todo", t.filterTodo, changes.length - reviewed),
              filterButton("reviewed", t.filterReviewed, reviewed),
              filterButton("uncommitted", t.filterUncommitted, uncommitted),
              this.view === "list" && !this.risk.empty ? sortButton() : null,
            ),
            h(
              "div",
              { class: "view-switch", role: "group", "aria-label": t.changesView },
              viewButton("list", t.viewList),
              viewButton("tree", t.viewTree),
            ),
          )
        : null,
    );
  }

  private renderList(): void {
    hideQualityPopover(); // its anchor is about to be replaced
    const token = ++this.renderToken;
    const data = this.index.data;
    if (!data?.isRepo) {
      this.list.replaceChildren();
      return;
    }
    const changes = data.changes.filter((change) => this.shows(change));
    if (changes.length === 0) {
      this.list.replaceChildren(
        h(
          "div",
          { class: "changes-empty" },
          this.filter === "uncommitted"
            ? t.allCommitted
            : this.filter === "todo"
              ? t.allReviewed
              : this.filter === "reviewed"
                ? t.noneReviewed
                : t.noChangeHere,
        ),
      );
      return;
    }

    if (this.view === "tree") {
      void this.callbacks.getFiles().then((files) => {
        if (token !== this.renderToken) return;
        this.tree.render(files, data.changes, (change) => this.shows(change));
        this.setActive(this.activePath);
      });
      return;
    }

    if (this.sort === "risk" && !this.risk.empty) {
      const sorted = [...changes].sort(
        (a, b) => (this.risk.percent(b.path) ?? -1) - (this.risk.percent(a.path) ?? -1),
      );
      this.list.replaceChildren(h("div", { class: "changes-group" }, ...sorted.map((change) => this.row(change))));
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
          h("div", { class: "changes-dir", title: dir || t.root }, dir || t.rootOfFolder),
          ...files.map((change) => this.row(change)),
        ),
      ),
    );
  }

  private row(change: FileChange, prefix = "", depth?: number): HTMLElement {
    const reviewed = this.isReviewed(change.path);
    const retouched = this.audit.retouched.includes(change.path);
    const row = h(
      "button",
      {
        class: `change-row${change.path === this.activePath ? " active" : ""}${change.status === "deleted" ? " is-deleted" : ""}${reviewed ? " is-reviewed" : ""}`,
        style: depth === undefined ? undefined : `--depth: ${depth}`,
        title: change.oldPath ? `${change.oldPath} → ${change.path}` : change.path,
      },
      statusBadge(change),
      h(
        "span",
        { class: "change-name" },
        prefix ? h("span", { class: "change-prefix" }, prefix) : null,
        basename(change.path),
        change.oldPath ? h("span", { class: "change-old" }, ` ← ${basename(change.oldPath)}`) : null,
      ),
      retouched ? h("span", { class: "retouched-tag", title: t.retouchedTitle }, t.retouchedTag) : null,
      reviewed ? h("span", { class: "reviewed-tick", title: t.reviewedTitle, "aria-label": t.reviewedTitle }, "✓") : null,
      this.qualityIndicator(change.path),
      lineStats(change),
    );
    row.dataset.path = change.path;
    row.addEventListener("click", () => this.callbacks.onOpen(change.path));
    return row;
  }
}
