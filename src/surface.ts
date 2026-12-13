import type { RiskScore } from "./api";
import { buildBulletin, phraseText } from "./bulletin";
import type { ChangeIndex } from "./changes";
import { h } from "./dom";
import { t, type BulletinSpan } from "./i18n";
import { eventsByFile, isDangerous, type BranchEvent, type Signal } from "./signal";
import { StatsView } from "./stats";

/**
 * The Overview page, in two tabs.
 *
 * Reading: three answers, top to bottom. The verdict (should I worry?), what
 * the branch did, and where the risk is — the verdict being where the other
 * two meet. Every row opens its file, at the declaration when it has a line.
 *
 * Numbers: the same files on the project's risk quadrant, and their table.
 */

interface Callbacks {
  onOpen: (path: string, line?: number) => void;
  onClose: () => void;
}

type Tab = "reading" | "numbers";

export interface SurfaceData {
  /** The project's risk scores, for the bulletin; null while they compute. */
  scores: RiskScore[] | null;
  /** The synthesis of events and terrain; null while the instruments still read. */
  signal: Signal | null;
}

/** How many events the page lists before "and N more". */
const EVENTS_SHOWN = 5;

export class SurfaceView {
  /** Reading preferences, kept across refreshes of the same session. */
  private readonly openPhrases = new Set<string>();
  /** The events list shows its first entries; the rest unfold on demand. */
  private eventsUnfolded = false;
  /** The acquitted events, those of reviewed files, wait behind a fold. */
  private acquittedUnfolded = false;
  /** The tab shown, kept across refreshes of the same session. */
  private tab: Tab = "reading";
  private readonly numbersHost = h("div", { class: "surface-numbers" });
  private readonly numbers: StatsView;

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: Callbacks,
  ) {
    this.numbers = new StatsView(this.numbersHost, { onOpen: (path) => callbacks.onOpen(path) });
  }

  /** Shows a tab: "see the numbers" in the risk block leads to the Numbers one. */
  showTab(tab: Tab): void {
    this.tab = tab;
    this.renderWith();
  }

  render(changes: ChangeIndex, surface: SurfaceData): void {
    const closeButton = h("button", { class: "icon-button", title: t.surfaceClose, "aria-label": t.surfaceClose }, "✕");
    closeButton.addEventListener("click", () => this.callbacks.onClose());

    this.renderWith = () => this.render(changes, surface);
    const header = h("div", { class: "surface-header" }, h("h2", {}, t.surfaceTitle), this.tabSwitch(), closeButton);
    let body: (HTMLElement | null)[];
    if (this.tab === "numbers") {
      this.numbers.render(changes, surface.scores ?? []);
      body = [this.numbersHost];
    } else {
      body = [
        h("p", { class: "surface-summary" }, t.surfaceSummary(changes.data?.base ?? null)),
        this.signalCard(surface.signal),
        this.eventsCard(surface.signal),
        this.terrainCard(surface.scores, surface.signal),
      ];
    }
    this.container.replaceChildren(h("div", { class: "surface-inner" }, header, ...body));
  }

  private tabSwitch(): HTMLElement {
    const button = (tab: Tab, label: string) => {
      const element = h("button", { "aria-pressed": String(this.tab === tab), "data-tab": tab }, label);
      element.addEventListener("click", () => this.showTab(tab));
      return element;
    };
    return h(
      "div",
      { class: "view-switch surface-tabs", role: "group", "aria-label": t.surfaceTabs },
      button("reading", t.surfaceReading),
      button("numbers", t.surfaceNumbers),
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
    // Acquitted, not erased: the events of reviewed files stay readable, greyed, behind a fold.
    const acquitted = signal.acquitted;
    let fold: HTMLElement | null = null;
    if (acquitted.length > 0) {
      fold = h(
        "button",
        { class: "acquitted-fold", "aria-expanded": String(this.acquittedUnfolded) },
        `${this.acquittedUnfolded ? "▾" : "▸"} ${t.acquittedFold(acquitted.length)}`,
      );
      fold.addEventListener("click", () => {
        this.acquittedUnfolded = !this.acquittedUnfolded;
        this.renderWith();
      });
    }
    const empty = acquitted.length > 0 ? t.eventsAllReviewed : t.eventsEmpty;
    return h(
      "section",
      { class: "surface-card events-card" },
      this.blockHead(t.eventsTitle),
      ...(events.length === 0 ? [h("p", { class: "surface-message" }, empty)] : rows),
      more,
      fold,
      ...(this.acquittedUnfolded
        ? acquitted.map((event) => {
            const row = this.eventRow(event);
            row.classList.add("event-acquitted");
            return row;
          })
        : []),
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
      // Only dangerous ground wears a tag: a calm file has nothing to say.
      isDangerous(event.terrain) ? h("span", { class: "terrain-tag danger" }, t.terrainTag[event.terrain!]) : null,
      value ? h("span", { class: "beacon-culprit-reach" }, value) : null,
    );
    row.addEventListener("click", () => this.callbacks.onOpen(event.file, event.line ?? undefined));
    return row;
  }

  private blockHead(title: string, action: HTMLElement | null = null): HTMLElement {
    return h("div", { class: "block-head" }, h("h3", {}, title), action);
  }

  // ---------------------------------------------------------------- terrain

  /** Where is the danger? The bulletin's sentences. */
  private terrainCard(scores: RiskScore[] | null, signal: Signal | null): HTMLElement {
    const numbers = h("button", { class: "stats-toggle" }, t.bulletinToggleNumbers);
    numbers.addEventListener("click", () => this.showTab("numbers"));
    return h(
      "section",
      { class: "surface-card terrain-card" },
      this.blockHead(t.terrainTitle, numbers),
      ...this.bulletinRows(scores, eventsByFile(signal)),
    );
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
        pill,
        h("span", { class: "bulletin-text" }, ...this.spans(entry.spans)),
        touched ? h("span", { class: "event-tag" }, t.eventTag[touched.kind]) : null,
        // Only a sentence that unfolds carries a chevron, at its end: the pills stay on the edge.
        several ? h("span", { class: "bulletin-chevron" }, "▶") : null,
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
}
