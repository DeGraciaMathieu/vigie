import type { RiskScore } from "./api";
import { buildBulletin, phraseText } from "./bulletin";
import type { ChangeIndex } from "./changes";
import { basename, h } from "./dom";
import { t } from "./i18n";

/**
 * "Statistics" view: the branch's files on the project's risk quadrant.
 *
 * Same geometry as the backend's score: activity (commits over a year, a file
 * the branch touches counts as fully active) against cyclomatic complexity,
 * both relative to the project's maximum. Only the branch's files are colored,
 * labeled and listed; the rest of the project stays as gray context, because
 * the axes only mean something against the whole project.
 */

const SVG = "http://www.w3.org/2000/svg";

/** Like dom's `h`, for SVG elements. */
function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  ...children: (Node | string | null)[]
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  for (const child of children) {
    if (child !== null) element.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return element;
}

// The plot's frame, in viewBox units (the SVG itself scales with the panel).
const WIDTH = 720;
const HEIGHT = 440;
const LEFT = 50;
const RIGHT = 700;
const TOP = 16;
const BOTTOM = 400;
/** How many of the branch's riskiest dots carry their name. */
const LABELED_DOTS = 3;

/** The maintainability bands of the distribution bar, worst first. */
const MI_BANDS = [40, 65, 85];
/** One color per band, fixed in both themes (data ink, not chrome). */
const MI_COLORS = ["#f2a541", "#2a9486", "#3dd6c4", "#7fe6d9"];
const miBand = (value: number) => MI_BANDS.findIndex((limit) => value < limit) === -1 ? 3 : MI_BANDS.findIndex((limit) => value < limit);

const clampScore = (score: RiskScore) => Math.round(Math.min(100, Math.max(0, score.score)));
const level = (score: RiskScore) => {
  const value = clampScore(score);
  return value >= 66 ? "risk-high" : value >= 33 ? "risk-medium" : "risk-low";
};

interface Callbacks {
  onOpen: (path: string) => void;
  onClose: () => void;
}

export class StatsView {
  private branch: RiskScore[] = [];
  /** The bulletin reads first; the table stays one click away, as the proof. */
  private showNumbers = false;
  private readonly openPhrases = new Set<string>();
  private lastIndex: ChangeIndex | null = null;
  private lastScores: RiskScore[] = [];

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: Callbacks,
  ) {}

  private rerender(): void {
    if (this.lastIndex) this.render(this.lastIndex, this.lastScores);
  }

  render(index: ChangeIndex, scores: RiskScore[]): void {
    const data = index.data;
    this.lastIndex = index;
    this.lastScores = scores;
    this.branch = scores.filter((score) => score.onBranch).sort((a, b) => b.score - a.score);

    const close = h("button", { class: "icon-button", title: t.statsClose, "aria-label": t.statsClose }, "✕");
    close.addEventListener("click", () => this.callbacks.onClose());
    const header = h("div", { class: "stats-header" }, h("h2", {}, t.statsTitle), close);

    let body: (HTMLElement | null)[];
    if (!data?.isRepo || index.size === 0) {
      body = [h("div", { class: "stats-message" }, t.noChangeHere)];
    } else if (scores.length === 0) {
      body = [h("div", { class: "stats-message" }, t.statsPending)];
    } else {
      body = [
        h("p", { class: "stats-summary" }, t.statsSummary(this.branch.length, data.base)),
        h("div", { class: "stats-card" }, this.scatter(scores), h("div", { class: "stats-hint" }, t.statsScatterHint)),
        this.maintainabilityCard(),
        this.branch.length > 0 ? this.filesCard() : null,
      ];
    }
    this.container.replaceChildren(h("div", { class: "stats-inner" }, header, ...body.filter((node): node is HTMLElement => node !== null)));
  }

  /** The quadrant: every analyzed file placed, the branch's files in color. */
  private scatter(scores: RiskScore[]): SVGSVGElement {
    const first = scores[0];
    const x = (score: RiskScore) => {
      const activity = score.onBranch ? 1 : score.maxCommits > 0 ? score.commits / score.maxCommits : 0;
      return LEFT + activity * (RIGHT - LEFT);
    };
    const y = (score: RiskScore) => {
      const complexity = score.maxCyclomatic > 0 ? score.cyclomatic / score.maxCyclomatic : 0;
      return BOTTOM - complexity * (BOTTOM - TOP);
    };
    const radius = (score: RiskScore) => 4 + (score.maxAfferent > 0 ? 4.5 * (score.afferent / score.maxAfferent) : 0);

    const plot = svg("svg", { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, width: "100%", role: "img", "aria-label": t.statsScatterLabel });

    // Quiet gridlines, then the risk-100 corner, then the axes.
    for (const fraction of [0.25, 0.5, 0.75]) {
      const gx = LEFT + fraction * (RIGHT - LEFT);
      const gy = BOTTOM - fraction * (BOTTOM - TOP);
      plot.append(
        svg("line", { class: "stats-gridline", x1: String(gx), y1: String(TOP), x2: String(gx), y2: String(BOTTOM) }),
        svg("line", { class: "stats-gridline", x1: String(LEFT), y1: String(gy), x2: String(RIGHT), y2: String(gy) }),
      );
    }
    plot.append(
      svg("path", { class: "stats-corner", d: `M ${RIGHT} ${TOP + 150} A 150 150 0 0 1 ${RIGHT - 150} ${TOP} L ${RIGHT} ${TOP} Z` }),
      svg("path", { class: "stats-corner-arc", d: `M ${RIGHT} ${TOP + 150} A 150 150 0 0 1 ${RIGHT - 150} ${TOP}` }),
      svg("text", { class: "stats-corner-label", x: String(RIGHT - 14), y: String(TOP + 134), "text-anchor": "end" }, t.statsRiskCorner),
      svg("line", { class: "stats-axis", x1: String(LEFT), y1: String(TOP), x2: String(LEFT), y2: String(BOTTOM) }),
      svg("line", { class: "stats-axis", x1: String(LEFT), y1: String(BOTTOM), x2: String(RIGHT), y2: String(BOTTOM) }),
    );

    // Context first, the branch on top; within each group, big dots first so
    // small neighbors stay hoverable. A context file the report measured no
    // complexity for would sit at zero and say nothing: it stays off the plot
    // (the branch's own files are the subject, so they are always drawn).
    const byRadius = (a: RiskScore, b: RiskScore) => radius(b) - radius(a);
    for (const score of scores.filter((entry) => !entry.onBranch && entry.cyclomatic > 0).sort(byRadius)) {
      plot.append(
        svg(
          "circle",
          { class: "stats-dot context", cx: x(score).toFixed(1), cy: y(score).toFixed(1), r: radius(score).toFixed(1) },
          svg("title", {}, score.file),
        ),
      );
    }
    for (const score of [...this.branch].sort(byRadius)) {
      const dot = svg(
        "circle",
        {
          class: `stats-dot branch ${level(score)}`,
          cx: x(score).toFixed(1),
          cy: y(score).toFixed(1),
          r: radius(score).toFixed(1),
        },
        svg("title", {}, t.statsDotTitle(score.file, clampScore(score))),
      );
      dot.addEventListener("click", () => this.callbacks.onOpen(score.file));
      plot.append(dot);
    }

    // The riskiest branch files carry their name; the rest speak on hover.
    for (const score of this.branch.slice(0, LABELED_DOTS)) {
      const cx = x(score);
      const flip = cx > RIGHT - 120;
      plot.append(
        svg(
          "text",
          {
            class: "stats-dot-label",
            x: (flip ? cx - radius(score) - 5 : cx + radius(score) + 5).toFixed(1),
            y: (Math.max(y(score), TOP + 8) + 3.5).toFixed(1),
            "text-anchor": flip ? "end" : "start",
          },
          basename(score.file),
        ),
      );
    }

    plot.append(
      svg("text", { class: "stats-tick", x: String(LEFT - 8), y: String(TOP + 4), "text-anchor": "end" }, String(Math.round(first.maxCyclomatic))),
      svg("text", { class: "stats-tick", x: String(LEFT - 8), y: String(BOTTOM + 3), "text-anchor": "end" }, "0"),
      svg("text", { class: "stats-axis-label", x: String(RIGHT), y: String(BOTTOM + 34), "text-anchor": "end" }, t.statsAxisActivity),
      svg(
        "text",
        { class: "stats-axis-label", x: "14", y: "300", transform: "rotate(-90 14 300)" },
        t.statsAxisComplexity,
      ),
    );
    return plot;
  }

  /** How the branch's files spread across the maintainability bands. */
  private maintainabilityCard(): HTMLElement | null {
    const scored = this.branch
      .filter((score) => score.maintainability !== null)
      .map((score) => ({ file: score.file, value: score.maintainability as number }));
    if (scored.length === 0) return null;

    const counts = [0, 0, 0, 0];
    for (const { value } of scored) counts[miBand(value)] += 1;
    const bar = h(
      "div",
      { class: "stats-mi-bar", role: "img", "aria-label": counts.map((count, index) => `${t.statsMiBands[index]}: ${count}`).join(" · ") },
      ...counts.map((count, index) =>
        count === 0
          ? null
          : h(
              "div",
              {
                class: "stats-mi-block",
                style: `flex: ${count} 1 26px; background: ${MI_COLORS[index]}`,
                title: `${t.statsMiBands[index]} — ${count}`,
              },
              String(count),
            ),
      ),
    );
    const legend = h(
      "div",
      { class: "stats-mi-legend" },
      ...t.statsMiBands.map((label, index) =>
        h("span", {}, h("span", { class: "stats-mi-swatch", style: `background: ${MI_COLORS[index]}`, "aria-hidden": "true" }), label),
      ),
    );
    const criticals = scored.filter((entry) => entry.value < MI_BANDS[0]).sort((a, b) => a.value - b.value);
    const note =
      criticals.length === 0
        ? null
        : h(
            "div",
            { class: "stats-mi-note" },
            t.statsMiCriticalLine,
            ...criticals.flatMap((entry, index) => [
              index > 0 ? ", " : null,
              h("span", { class: "stats-mi-file" }, `${basename(entry.file)} (${Math.round(entry.value)})`),
            ]),
          );
    return h("div", { class: "stats-card" }, h("h3", { class: "stats-card-title" }, t.statsMiTitle(scored.length)), bar, legend, note);
  }

  /** The branch's files: the bulletin's sentences, the table behind a toggle. */
  private filesCard(): HTMLElement {
    const toggle = h(
      "button",
      { class: "stats-toggle" },
      this.showNumbers ? t.bulletinTogglePhrases : t.bulletinToggleNumbers,
    );
    toggle.addEventListener("click", () => {
      this.showNumbers = !this.showNumbers;
      this.rerender();
    });
    return h(
      "div",
      { class: "stats-card" },
      h(
        "div",
        { class: "bulletin-head" },
        h("h3", { class: "stats-card-title" }, this.showNumbers ? t.bulletinNumbersTitle : t.bulletinTitle),
        toggle,
      ),
      this.showNumbers ? this.table() : this.bulletin(),
    );
  }

  private bulletin(): HTMLElement {
    const list = h("div", { class: "bulletin" });
    for (const entry of buildBulletin(this.branch)) {
      const key = entry.files[0].file;
      const several = entry.files.length > 1;
      const open = several && this.openPhrases.has(key);
      const pill =
        entry.pillLevel === "low"
          ? h("span", { class: "risk-score" }, entry.pill)
          : h("span", { class: `risk-score risk-pill risk-${entry.pillLevel}` }, entry.pill);
      const row = h(
        "button",
        {
          class: `bulletin-phrase${open ? " open" : ""}`,
          title: several ? phraseText(entry) : `${phraseText(entry)} — ${entry.files[0].file}`,
          "aria-expanded": several ? String(open) : undefined,
        },
        h("span", { class: "bulletin-chevron" }, several ? "▶" : ""),
        pill,
        h(
          "span",
          { class: "bulletin-text" },
          ...entry.spans.map((span) => (span.tone ? h("span", { class: `bt-${span.tone}` }, span.text) : span.text)),
        ),
      );
      row.addEventListener("click", () => {
        if (!several) {
          this.callbacks.onOpen(entry.files[0].file);
          return;
        }
        if (this.openPhrases.has(key)) this.openPhrases.delete(key);
        else this.openPhrases.add(key);
        this.rerender();
      });
      list.append(row);
      if (open) {
        list.append(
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
    return list;
  }

  /** The branch's files, riskiest first; a row opens its file. */
  private table(): HTMLElement {
    const column = (label: string, title?: string) =>
      h("th", { scope: "col", class: "stats-cell-num", title }, label);
    const number = (value: number) => h("td", { class: "stats-cell-num" }, String(Math.round(value)));
    const rows = this.branch.map((score) => {
      const value = clampScore(score);
      const pill = level(score) === "risk-low"
        ? h("span", { class: "risk-score" }, String(value))
        : h("span", { class: `risk-score risk-pill ${level(score)}` }, String(value));
      const open = h("button", { class: "stats-open", title: score.file }, score.file);
      const row = h(
        "tr",
        { class: "stats-row", "data-path": score.file },
        h("td", { class: "stats-cell-file" }, open),
        h("td", { class: "stats-cell-num" }, pill),
        h("td", { class: "stats-cell-num" }, score.maintainability === null ? "—" : String(Math.round(score.maintainability))),
        number(score.cyclomatic),
        number(score.lloc),
        number(score.afferent),
      );
      row.addEventListener("click", () => this.callbacks.onOpen(score.file));
      return row;
    });
    return h(
      "table",
      { class: "stats-table" },
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          h("th", { scope: "col" }, t.statsFile),
          column(t.statsScore, t.sortRiskTitle),
          column(t.statsMaintainability, t.statsMaintainabilityTitle),
          column(t.statsComplexity, t.statsComplexityTitle),
          column(t.statsLines, t.statsLinesTitle),
          column(t.statsDependents, t.statsDependentsTitle),
        ),
      ),
      h("tbody", {}, ...rows),
    );
  }
}
