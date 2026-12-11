import type { ReviewFinding } from "./api";
import { basename, h } from "./dom";
import { t } from "./i18n";

/** Below this maintainability index, ast-metrics considers a file hard to maintain. */
const HEALTHY_MAINTAINABILITY = 85;
/** At most this many dots on a row; the rest becomes a "+n". */
const MAX_DOTS = 3;

/** Worst first: regressions by severity, then improvements. */
function rank(finding: ReviewFinding): number {
  if (finding.kind === "improvement") return 3;
  return finding.severity === "high" ? 0 : finding.severity === "medium" ? 1 : 2;
}

function severityClass(finding: ReviewFinding): string {
  return finding.kind === "improvement" ? "improvement" : `severity-${finding.severity}`;
}

function severityLabel(finding: ReviewFinding): string {
  if (finding.kind === "improvement") return t.qualityImprovement;
  return finding.severity === "high" ? t.severityHigh : finding.severity === "medium" ? t.severityMedium : t.severityLow;
}

/** One colored dot per finding on the file's row; hovering them opens the popover. */
export function qualityDots(path: string, findings: ReviewFinding[]): HTMLElement {
  const sorted = [...findings].sort((a, b) => rank(a) - rank(b));
  const summary = [t.qualityBadge(sorted.length), ...sorted.map((finding) => finding.message)].join(". ");
  const dots = h(
    "span",
    { class: "quality-dots" },
    ...sorted.slice(0, MAX_DOTS).map((finding) => h("span", { class: `quality-dot ${severityClass(finding)}`, "aria-hidden": "true" })),
    sorted.length > MAX_DOTS ? h("span", { class: "quality-dots-more", "aria-hidden": "true" }, `+${sorted.length - MAX_DOTS}`) : null,
    h("span", { class: "sr-only" }, summary),
  );
  attach(dots, () => buildPopover(path, sorted));
  return dots;
}

// --- the popover (one at a time, shared by every row) ---

let popover: HTMLElement | null = null;
let showTimer: number | undefined;
let hideTimer: number | undefined;

export function hideQualityPopover(): void {
  window.clearTimeout(showTimer);
  window.clearTimeout(hideTimer);
  if (!popover) return;
  popover.remove();
  popover = null;
  document.removeEventListener("pointerdown", hideQualityPopover, true);
  document.removeEventListener("scroll", hideQualityPopover, true);
}

function scheduleHide(): void {
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(hideQualityPopover, 150);
}

function attach(anchor: HTMLElement, build: () => HTMLElement): void {
  // The row's native title (the file path) would pop over the popover.
  let suppressedTitle: { element: HTMLElement; title: string } | null = null;
  anchor.addEventListener("mouseenter", () => {
    const row = anchor.closest<HTMLElement>("[title]");
    if (row) {
      suppressedTitle = { element: row, title: row.getAttribute("title") ?? "" };
      row.removeAttribute("title");
    }
    window.clearTimeout(hideTimer);
    window.clearTimeout(showTimer);
    showTimer = window.setTimeout(() => show(anchor, build()), 150);
  });
  anchor.addEventListener("mouseleave", () => {
    if (suppressedTitle) {
      suppressedTitle.element.setAttribute("title", suppressedTitle.title);
      suppressedTitle = null;
    }
    window.clearTimeout(showTimer);
    scheduleHide();
  });
}

function show(anchor: HTMLElement, element: HTMLElement): void {
  hideQualityPopover();
  popover = element;
  popover.addEventListener("mouseenter", () => window.clearTimeout(hideTimer));
  popover.addEventListener("mouseleave", scheduleHide);
  document.body.append(popover);
  // Beside the row, flipped to the left when the window edge is too close.
  const rect = anchor.getBoundingClientRect();
  const { width, height } = popover.getBoundingClientRect();
  let left = rect.right + 10;
  if (left + width > window.innerWidth - 8) left = Math.max(8, rect.left - width - 10);
  const top = Math.min(Math.max(8, rect.top - 8), Math.max(8, window.innerHeight - height - 8));
  popover.style.left = `${left}px`;
  popover.style.top = `${top}px`;
  document.addEventListener("pointerdown", hideQualityPopover, true);
  document.addEventListener("scroll", hideQualityPopover, true);
}

function buildPopover(path: string, findings: ReviewFinding[]): HTMLElement {
  return h(
    "div",
    { class: "quality-popover", role: "tooltip" },
    h(
      "div",
      { class: "quality-popover-header" },
      h("span", { class: "quality-popover-file" }, basename(path)),
      h("span", { class: "quality-popover-count" }, t.qualityCount(findings.length)),
    ),
    ...findings.map((finding) => findingBlock(finding)),
  );
}

function findingBlock(finding: ReviewFinding): HTMLElement {
  const cls = severityClass(finding);
  const sub = [finding.subject, finding.line !== null ? t.qualityLine(finding.line) : null].filter(Boolean).join(" · ");
  const maintainability = finding.rule.includes("maintainab");
  return h(
    "div",
    { class: "quality-finding" },
    h(
      "div",
      { class: "quality-finding-title" },
      h("span", { class: `quality-finding-icon ${cls}`, "aria-hidden": "true" }, finding.kind === "improvement" ? "✓" : "▲"),
      h("span", { class: "quality-finding-message" }, finding.message),
      h("span", { class: `quality-pill ${cls}` }, severityLabel(finding)),
    ),
    sub ? h("div", { class: "quality-finding-sub" }, sub) : null,
    bar(finding, maintainability),
    maintainability && finding.after !== null
      ? h("div", { class: "quality-bar-legend" }, h("span", { class: "quality-bar-legend-dot", "aria-hidden": "true" }), t.qualityHealthyZone)
      : null,
    finding.suggestion ? h("div", { class: "quality-finding-suggestion" }, finding.suggestion) : null,
  );
}

/**
 * Before → after on a track. The maintainability index has a natural 0–100
 * scale (with the healthy zone drawn); other metrics are scaled to their own
 * values, so a lone number without a `before` has nothing to be drawn against.
 */
function bar(finding: ReviewFinding, maintainability: boolean): HTMLElement | null {
  const { before, after } = finding;
  if (after === null) return null;
  if (!maintainability && before === null) return null;
  const scale = maintainability ? 100 : Math.max(before ?? 0, after) * 1.15;
  if (scale <= 0) return null;
  const position = (value: number) => Math.min(100, Math.max(0, (value / scale) * 100));
  const labelPosition = (value: number) => Math.min(94, Math.max(5, position(value)));
  const afterX = position(after);
  const beforeX = before === null ? null : position(before);
  const cls = severityClass(finding);
  return h(
    "div",
    { class: "quality-bar-group", "aria-hidden": "true" },
    h(
      "div",
      { class: "quality-bar" },
      maintainability ? h("span", { class: "quality-bar-zone", style: `left: ${HEALTHY_MAINTAINABILITY}%` }) : null,
      beforeX !== null
        ? h("span", {
            class: `quality-bar-link ${cls}`,
            style: `left: ${Math.min(beforeX, afterX)}%; width: ${Math.abs(afterX - beforeX)}%`,
          })
        : null,
      beforeX !== null ? h("span", { class: "quality-bar-marker before", style: `left: ${beforeX}%` }) : null,
      h("span", { class: `quality-bar-marker after ${cls}`, style: `left: ${afterX}%` }),
    ),
    h(
      "div",
      { class: "quality-bar-labels" },
      h("span", { class: `quality-bar-label ${cls}`, style: `left: ${labelPosition(after)}%` }, formatValue(after)),
      beforeX !== null && Math.abs(beforeX - afterX) >= 9
        ? h("span", { class: "quality-bar-label before", style: `left: ${labelPosition(before as number)}%` }, formatValue(before as number))
        : null,
    ),
  );
}

function formatValue(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}
