import type { DependencyChange, Review, RiskScore } from "./api";
import { BANDS, branchMaintainability, buildBulletin, phraseText } from "./bulletin";
import type { ChangeIndex } from "./changes";
import type { ContractAnalysis, ContractChange } from "./declarations";
import { h } from "./dom";
import { t, type BulletinSpan } from "./i18n";
import { eventsByFile, isDangerous, type BranchEvent, type Signal } from "./signal";

/**
 * "Branch surface" view, the Bulletin page: three answers, top to bottom.
 * The signal (should I worry?), the events (what did the branch do?) and the
 * terrain (where is the danger?) — the signal being where the other two meet.
 * Every row opens its file, at the declaration when it has a line.
 *
 * Under them, behind a setting, the full contracts and dependencies: the
 * contracts the changed files expose (declarations compared as written) and
 * the dependencies the manifests declare.
 *
 * The contracts stay readable at agent-branch volume: filters by verdict,
 * widened members grouped by class, protected widenings folded away, and
 * one line per row — the click already opens the file for the full story.
 */

interface Callbacks {
  onOpen: (path: string, line?: number) => void;
  onClose: () => void;
  /** "See the numbers": the Statistics view, where the table lives. */
  onNumbers: () => void;
}

/** One side of the surface, still loading (null) or failed (error). */
export interface SurfaceData {
  dependencies: DependencyChange[] | null;
  dependencyError?: string;
  contracts: ContractAnalysis | null;
  contractError?: string;
  /** Files depending on a given file (the risk score's incoming coupling), when known. */
  dependents?: (path: string) => number | null;
  /** The project's risk scores, for the bulletin; null while they compute. */
  scores: RiskScore[] | null;
  /** The settings flag: contracts and dependencies shown under the bulletin. */
  details: boolean;
  /** The synthesis of events and terrain; null while the instruments still read. */
  signal: Signal | null;
  /** ast-metrics' review, for the maintainability card's movement sentence. */
  review: Review | null;
}

/** Heaviest first: a new dependency weighs more than a constraint that moved. */
const KIND_ORDER: Record<DependencyChange["kind"], number> = { added: 0, updated: 1, removed: 2 };

export function sortDependencies(dependencies: DependencyChange[]): DependencyChange[] {
  return [...dependencies].sort(
    (a, b) =>
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      Number(a.dev) - Number(b.dev) ||
      a.manifest.localeCompare(b.manifest) ||
      a.name.localeCompare(b.name),
  );
}

const CONTRACT_ORDER: Record<ContractChange["kind"], number> = { broken: 0, default: 1, renamed: 2, widened: 3, new: 4 };
const CONTRACT_KINDS = Object.keys(CONTRACT_ORDER) as ContractChange["kind"][];

/** Verdicts whose weight is their callers: the dependents count shows and sorts them. */
const CALLER_FACING = new Set<ContractChange["kind"]>(["broken", "default", "renamed"]);

/**
 * Severity first, then — once the risk scores arrived — how many files depend
 * on the one whose contract moved: a break in a pivot outranks one in a leaf.
 */
export function sortContracts(
  contracts: ContractChange[],
  dependents?: (path: string) => number | null,
): ContractChange[] {
  return [...contracts].sort(
    (a, b) =>
      CONTRACT_ORDER[a.kind] - CONTRACT_ORDER[b.kind] ||
      (dependents ? (dependents(b.file) ?? -1) - (dependents(a.file) ?? -1) : 0) ||
      a.file.localeCompare(b.file) ||
      a.name.localeCompare(b.name),
  );
}

const CONTRACT_LABEL: Record<ContractChange["kind"], () => string> = {
  broken: () => t.contractBroken,
  default: () => t.contractDefault,
  renamed: () => t.contractRenamed,
  widened: () => t.contractWidened,
  new: () => t.contractNew,
};

const CHIP_LABEL: Record<ContractChange["kind"], () => string> = {
  broken: () => t.chipBroken,
  default: () => t.chipDefault,
  renamed: () => t.chipRenamed,
  widened: () => t.chipWidened,
  new: () => t.chipNew,
};

/** The short name, for de-duplicating "User::isStaff — isStaff(): bool". */
const shortName = (qualified: string) => qualified.split(/::|\./).pop() ?? qualified;

/** "isStaff(): bool" → "(): bool": the row's name already says the rest. */
function stripName(signature: string, qualified: string): string {
  return signature.replace(`${shortName(qualified)}(`, "(");
}

/** How many events the page lists before "and N more". */
const EVENTS_SHOWN = 5;

/** Folded by default: a protected widening is the subclasses' business only. */
const foldable = (contract: ContractChange) => contract.kind === "widened" && contract.inherited;

const groupKey = (contract: ContractChange) => `${contract.file}|${contract.container}`;

export class SurfaceView {
  /** Reading preferences, kept across refreshes of the same session. */
  private filter: ContractChange["kind"] | "all" = "all";
  private showInherited = false;
  private readonly openGroups = new Set<string>();
  private readonly openPhrases = new Set<string>();
  /** The events list shows its first entries; the rest unfold on demand. */
  private eventsUnfolded = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: Callbacks,
  ) {}

  render(changes: ChangeIndex, surface: SurfaceData): void {
    const closeButton = h("button", { class: "icon-button", title: t.surfaceClose, "aria-label": t.surfaceClose }, "✕");
    closeButton.addEventListener("click", () => this.callbacks.onClose());

    this.renderWith = () => this.render(changes, surface);
    this.container.replaceChildren(
      h(
        "div",
        { class: "surface-inner" },
        h("div", { class: "surface-header" }, h("h2", {}, t.surfaceTitle), closeButton),
        h("p", { class: "surface-summary" }, t.surfaceSummary(changes.data?.base ?? null)),
        this.signalCard(surface.signal),
        this.eventsCard(surface.signal),
        this.terrainCard(surface.scores, surface.review, surface.signal),
        // The analysis always runs (the sidebar dots and the tab count live on
        // it); the settings flag only decides whether the cards are displayed.
        surface.details
          ? h(
              "section",
              { class: "surface-card" },
              h("h3", {}, t.surfaceContracts),
              ...this.contractRows(surface.contracts, surface.dependents, surface.contractError),
            )
          : null,
        surface.details
          ? h(
              "section",
              { class: "surface-card" },
              h("h3", {}, t.surfaceDependencies),
              ...this.dependencyRows(surface.dependencies, surface.dependencyError),
            )
          : null,
        surface.details ? h("p", { class: "surface-scope" }, t.surfaceScope) : null,
      ),
    );
  }

  private renderWith: () => void = () => {};

  // ---------------------------------------------------------------- signal

  /** Should I worry? A color, a word, and the crossing that decided it. */
  private signalCard(signal: Signal | null): HTMLElement {
    const WORDS = {
      none: () => t.beaconOkWord,
      weak: () => t.beaconWatchWord,
      strong: () => t.beaconBreakWord,
    };
    return h(
      "div",
      { class: `surface-beacon beacon-${signal?.level ?? "pending"}`, role: "status" },
      h("span", { class: "beacon-lamp", "aria-hidden": "true" }),
      h(
        "div",
        { class: "beacon-body" },
        h("div", { class: "beacon-word" }, signal ? WORDS[signal.level]() : t.beaconPendingWord),
        h("div", { class: "beacon-why" }, ...(signal ? this.spans(signal.reason) : [t.beaconPending])),
      ),
    );
  }

  private spans(spans: BulletinSpan[]): (HTMLElement | string)[] {
    return spans.map((span) => (span.tone ? h("span", { class: `bt-${span.tone}` }, span.text) : span.text));
  }

  // ---------------------------------------------------------------- events

  /** What did the branch do? Each event on its ground, strongest first. */
  private eventsCard(signal: Signal | null): HTMLElement | null {
    if (signal === null) return null;
    const events = signal.events;
    const shown = this.eventsUnfolded ? events : events.slice(0, EVENTS_SHOWN);
    const rows = shown.map((event) => this.eventRow(event));
    const rest = events.length - EVENTS_SHOWN;
    let more: HTMLElement | null = null;
    if (rest > 0) {
      more = h("button", { class: "beacon-more" }, this.eventsUnfolded ? t.beaconFold : t.beaconMore(rest));
      more.addEventListener("click", () => {
        this.eventsUnfolded = !this.eventsUnfolded;
        this.renderWith();
      });
    }
    return h(
      "section",
      { class: "surface-card events-card" },
      this.blockHead(t.eventsTitle, t.eventsSubtitle),
      ...(events.length === 0 ? [h("p", { class: "surface-message" }, t.eventsEmpty)] : rows),
      more,
    );
  }

  private eventRow(event: BranchEvent): HTMLElement {
    const value =
      event.values !== null
        ? `${event.values.before} → ${event.values.after}`
        : event.kind === "dependency"
          ? event.detail ?? ""
          : event.dependents !== null && event.dependents > 0
            ? t.dependentsCount(event.dependents)
            : "";
    const row = h(
      "button",
      { class: `event-row event-${event.weight}`, title: t.beaconOpen(event.file, event.line), "data-name": event.name },
      h("span", { class: "beacon-culprit-name" }, event.name),
      event.cause ? h("span", { class: "beacon-culprit-cause" }, t.cause[event.cause]) : null,
      event.terrain
        ? h("span", { class: `terrain-tag${isDangerous(event.terrain) ? " danger" : ""}` }, t.terrainTag[event.terrain])
        : null,
      value ? h("span", { class: "beacon-culprit-reach" }, value) : null,
    );
    row.addEventListener("click", () => this.callbacks.onOpen(event.file, event.line ?? undefined));
    return row;
  }

  private blockHead(title: string, subtitle: string, action: HTMLElement | null = null): HTMLElement {
    return h(
      "div",
      { class: "block-head" },
      h("h3", {}, title),
      h("span", { class: "block-subtitle" }, subtitle),
      action,
    );
  }

  // ---------------------------------------------------------------- terrain

  /** Where is the danger? The maintainability grains, then the bulletin's sentences. */
  private terrainCard(scores: RiskScore[] | null, review: Review | null, signal: Signal | null): HTMLElement {
    const numbers = h("button", { class: "stats-toggle" }, t.bulletinToggleNumbers);
    numbers.addEventListener("click", () => this.callbacks.onNumbers());
    return h(
      "section",
      { class: "surface-card terrain-card" },
      this.blockHead(t.terrainTitle, t.terrainSubtitle, numbers),
      this.maintainabilityLandscape(scores, review),
      ...this.bulletinRows(scores, eventsByFile(signal)),
    );
  }

  /** The landscape: one grain per scored file, worst first, and the counts on the same line. */
  private maintainabilityLandscape(scores: RiskScore[] | null, review: Review | null): HTMLElement | null {
    if (scores === null) return null;
    const landscape = branchMaintainability(scores.filter((score) => score.onBranch), review);
    if (landscape === null) return null;

    const grains = h("div", { class: "mi-grains", role: "group", "aria-label": t.miTitle });
    landscape.grains.forEach((grain, index) => {
      if (index > 0 && landscape.grains[index - 1].band !== grain.band) grains.append(h("span", { class: "mi-grain-gap" }));
      const label = t.miGrain(grain.file, grain.mi, grain.before);
      const button = h("button", {
        class: `mi-grain mi-${grain.band}${grain.before !== null ? " dropped" : ""}`,
        title: label,
        "aria-label": label,
      });
      button.addEventListener("click", () => this.callbacks.onOpen(grain.file));
      grains.append(button);
    });
    // Best band first in words: the legend reads like a sentence, the grains like a scale.
    const legend = [...BANDS]
      .reverse()
      .filter((band) => landscape.counts[band] > 0)
      .map((band) => t.miBand[band](landscape.counts[band]))
      .join(" · ");
    return h("div", { class: "mi-landscape" }, grains, h("span", { class: "mi-legend" }, legend));
  }

  private bulletinRows(scores: RiskScore[] | null, events: Map<string, BranchEvent>): HTMLElement[] {
    if (scores === null) return [h("p", { class: "surface-message" }, t.statsPending)];
    const branch = scores.filter((score) => score.onBranch).sort((a, b) => b.score - a.score);
    if (branch.length === 0) return [h("p", { class: "surface-message" }, t.bulletinEmpty)];

    const rows: HTMLElement[] = [];
    for (const entry of buildBulletin(branch)) {
      const key = entry.files[0].file;
      const several = entry.files.length > 1;
      const open = several && this.openPhrases.has(key);
      const pill =
        entry.pillLevel === "low"
          ? h("span", { class: "risk-score" }, entry.pill)
          : h("span", { class: `risk-score risk-pill risk-${entry.pillLevel}` }, entry.pill);
      // A sentence about a file the branch acted on carries that event: where the two blocks meet.
      const touched = several ? undefined : events.get(entry.files[0].file);
      const row = h(
        "button",
        {
          class: `bulletin-phrase${open ? " open" : ""}`,
          title: several ? phraseText(entry) : `${phraseText(entry)} — ${entry.files[0].file}`,
          "aria-expanded": several ? String(open) : undefined,
        },
        h("span", { class: "bulletin-chevron" }, several ? "▶" : ""),
        pill,
        h("span", { class: "bulletin-text" }, ...this.spans(entry.spans)),
        touched ? h("span", { class: "event-tag" }, t.eventTag[touched.kind]) : null,
      );
      row.addEventListener("click", () => {
        if (!several) {
          this.callbacks.onOpen(entry.files[0].file);
          return;
        }
        if (this.openPhrases.has(key)) this.openPhrases.delete(key);
        else this.openPhrases.add(key);
        this.renderWith();
      });
      rows.push(row);
      if (open) {
        rows.push(
          h(
            "div",
            { class: "bulletin-files" },
            ...entry.files.map((score) => {
              const chip = h(
                "button",
                { class: "bulletin-file", title: score.file },
                `${score.file} · ${Math.round(Math.min(100, Math.max(0, score.score)))}`,
              );
              chip.addEventListener("click", () => this.callbacks.onOpen(score.file));
              return chip;
            }),
          ),
        );
      }
    }
    return rows;
  }

  // ---------------------------------------------------------------- contracts

  private contractRows(
    analysis: ContractAnalysis | null,
    dependents: SurfaceData["dependents"],
    error?: string,
  ): HTMLElement[] {
    if (error) return [h("p", { class: "surface-message" }, t.contractsError(error))];
    if (analysis === null) return [h("p", { class: "surface-message" }, t.contractsPending)];
    const summary = h(
      "p",
      { class: "surface-foot" },
      t.contractsSummary(analysis.analyzedFiles, analysis.unreadableFiles.length),
    );
    if (analysis.contracts.length === 0) {
      return [h("p", { class: "surface-message" }, t.contractsEmpty), summary];
    }

    const all = sortContracts(analysis.contracts, dependents);
    if (this.filter !== "all" && !all.some((contract) => contract.kind === this.filter)) this.filter = "all";
    const inheritedCount = all.filter(foldable).length;
    const kept = all
      .filter((contract) => this.showInherited || !foldable(contract))
      .filter((contract) => this.filter === "all" || contract.kind === this.filter);

    // Widened members of one class speak together once they are two or more.
    const groupSizes = new Map<string, number>();
    for (const contract of kept) {
      if (contract.kind === "widened" && contract.container !== null) {
        groupSizes.set(groupKey(contract), (groupSizes.get(groupKey(contract)) ?? 0) + 1);
      }
    }
    const rendered = new Set<string>();
    const rows: HTMLElement[] = [];
    for (const contract of kept) {
      const key = groupKey(contract);
      const grouped = contract.kind === "widened" && contract.container !== null && (groupSizes.get(key) ?? 0) >= 2;
      if (!grouped) {
        rows.push(this.contractRow(contract, dependents));
        continue;
      }
      if (rendered.has(key)) continue;
      rendered.add(key);
      const members = kept.filter((other) => groupKey(other) === key && other.kind === "widened");
      rows.push(this.groupRow(contract, members));
      if (this.openGroups.has(key)) rows.push(...members.map((member) => this.memberRow(member)));
    }

    return [this.chipBar(all, inheritedCount), ...rows, summary];
  }

  private chipBar(all: ContractChange[], inheritedCount: number): HTMLElement {
    const chip = (label: string, count: number, active: boolean, onPick: () => void) => {
      const button = h(
        "button",
        {
          class: `surface-chip${active ? " active" : ""}${count === 0 ? " zero" : ""}`,
          "aria-pressed": String(active),
          disabled: count === 0,
        },
        `${label} ${count}`,
      );
      button.addEventListener("click", () => {
        onPick();
        this.renderWith();
      });
      return button;
    };
    const bar = h(
      "div",
      { class: "surface-chips", role: "group", "aria-label": t.surfaceContracts },
      chip(t.filterAll, all.length, this.filter === "all", () => (this.filter = "all")),
      ...CONTRACT_KINDS.map((kind) =>
        chip(CHIP_LABEL[kind](), all.filter((contract) => contract.kind === kind).length, this.filter === kind, () => {
          this.filter = this.filter === kind ? "all" : kind;
        }),
      ),
    );
    if (inheritedCount > 0) {
      const toggle = h(
        "button",
        { class: `surface-chip inherit${this.showInherited ? " active" : ""}`, "aria-pressed": String(this.showInherited) },
        t.inheritChip(inheritedCount, this.showInherited),
      );
      toggle.addEventListener("click", () => {
        this.showInherited = !this.showInherited;
        this.renderWith();
      });
      bar.append(toggle);
    }
    return bar;
  }

  private contractDetail(contract: ContractChange): HTMLElement {
    const detail = h("span", { class: "surface-versions" });
    if (contract.note === "removed") {
      detail.append(h("span", { class: "surface-before" }, contract.before ?? ""), " · ", t.noteRemoved);
    } else if (contract.note === "definition") {
      detail.append(t.noteDefinition);
    } else if (contract.kind === "renamed") {
      detail.append(h("span", { class: "surface-before" }, contract.before ?? ""), " → ", contract.after ?? "");
    } else if (contract.before !== null && contract.after !== null) {
      detail.append(
        h("span", { class: "surface-before" }, stripName(contract.before, contract.name)),
        " → ",
        stripName(contract.after, contract.name),
      );
    } else if (contract.after !== null) {
      detail.append(stripName(contract.after, contract.name));
    } else if (contract.members !== null) {
      detail.append(t.membersCount(contract.members));
    }
    if (contract.note === "exhaustive") detail.append(` · ${t.noteExhaustive}`);
    return detail;
  }

  private contractRow(contract: ContractChange, dependents: SurfaceData["dependents"]): HTMLElement {
    const detail = this.contractDetail(contract);
    const row = h(
      "button",
      {
        class: "surface-row",
        title: `${detail.textContent} — ${t.surfaceOpenManifest(contract.file)}`,
        "data-name": contract.name,
      },
      h("span", { class: `surface-kind ${contract.kind}` }, CONTRACT_LABEL[contract.kind]()),
      h("span", { class: "surface-name" }, contract.name),
      detail,
      contract.inherited ? h("span", { class: "surface-dev" }, t.inheritedTag) : null,
      this.where(contract, dependents),
    );
    row.addEventListener("click", () => this.callbacks.onOpen(contract.file, contract.line ?? undefined));
    return row;
  }

  /** One line for a class whose surface only grew: "Post — 3 méthodes : …". */
  private groupRow(first: ContractChange, members: ContractChange[]): HTMLElement {
    const key = groupKey(first);
    const open = this.openGroups.has(key);
    const kinds = new Set(members.map((member) => member.member));
    const label = t.groupCount(members.length, kinds.size === 1 ? (members[0].member ?? "method") : "member");
    const row = h(
      "button",
      {
        class: `surface-row surface-group${open ? " open" : ""}`,
        "aria-expanded": String(open),
        "data-name": first.container ?? "",
      },
      h("span", { class: "surface-chevron" }, "▶"),
      h("span", { class: `surface-kind ${first.kind}` }, CONTRACT_LABEL[first.kind]()),
      h("span", { class: "surface-name" }, first.container ?? ""),
      h("span", { class: "surface-versions" }, `${label} : ${members.map((member) => shortName(member.name)).join(", ")}`),
      h("span", { class: "surface-manifest" }, first.file),
    );
    row.addEventListener("click", () => {
      if (this.openGroups.has(key)) this.openGroups.delete(key);
      else this.openGroups.add(key);
      this.renderWith();
    });
    return row;
  }

  private memberRow(contract: ContractChange): HTMLElement {
    const detail = this.contractDetail(contract);
    const row = h(
      "button",
      {
        class: "surface-row surface-member",
        title: `${detail.textContent} — ${t.surfaceOpenManifest(contract.file)}`,
        "data-name": contract.name,
      },
      h("span", { class: "surface-name" }, shortName(contract.name)),
      detail,
      contract.inherited ? h("span", { class: "surface-dev" }, t.inheritedTag) : null,
      h("span", { class: "surface-manifest" }, contract.line === null ? "" : t.qualityLine(contract.line)),
    );
    row.addEventListener("click", () => this.callbacks.onOpen(contract.file, contract.line ?? undefined));
    return row;
  }

  /** The file, preceded by how many files its contract reaches, when that matters. */
  private where(contract: ContractChange, dependents: SurfaceData["dependents"]): HTMLElement {
    const count = CALLER_FACING.has(contract.kind) ? dependents?.(contract.file) ?? null : null;
    return h(
      "span",
      { class: "surface-manifest" },
      count !== null && count > 0 ? h("span", { class: "surface-deps" }, t.dependentsCount(count), " · ") : null,
      contract.file,
    );
  }

  // ---------------------------------------------------------------- dependencies

  private dependencyRows(dependencies: DependencyChange[] | null, error?: string): HTMLElement[] {
    if (error) return [h("p", { class: "surface-message" }, t.surfaceError(error))];
    if (dependencies === null) return [h("p", { class: "surface-message" }, t.surfacePending)];
    if (dependencies.length === 0) return [h("p", { class: "surface-message" }, t.surfaceEmpty)];
    return sortDependencies(dependencies).map((dependency) => this.row(dependency));
  }

  private row(dependency: DependencyChange): HTMLElement {
    const kindLabel = { added: t.depAdded, removed: t.depRemoved, updated: t.depUpdated }[dependency.kind];
    const row = h(
      "button",
      {
        class: "surface-row",
        title: t.surfaceOpenManifest(dependency.manifest),
        "data-name": dependency.name,
      },
      h("span", { class: `surface-kind ${dependency.kind}` }, kindLabel),
      h("span", { class: "surface-name" }, dependency.name),
      this.versions(dependency),
      dependency.dev ? h("span", { class: "surface-dev" }, t.depDev) : null,
      h("span", { class: "surface-manifest" }, dependency.manifest),
    );
    row.addEventListener("click", () => this.callbacks.onOpen(dependency.manifest));
    return row;
  }

  private versions(dependency: DependencyChange): HTMLElement {
    const span = h("span", { class: "surface-versions" });
    if (dependency.kind === "updated") {
      span.append(h("span", { class: "surface-before" }, dependency.before ?? ""), " → ", dependency.after ?? "");
    } else if (dependency.kind === "removed") {
      span.append(h("span", { class: "surface-before" }, dependency.before ?? ""));
    } else {
      span.append(dependency.after ?? "");
    }
    return span;
  }
}
