import type { ReviewFinding, RiskScore } from "./api";
import { basename, h } from "./dom";
import { t } from "./i18n";

/** Below this maintainability index, ast-metrics considers a file hard to maintain. */
const HEALTHY_MAINTAINABILITY = 85;

/** ast-metrics' rule for a new function over the complexity threshold: its
 * findings repeat the same sentence, so two or more collapse into one block. */
const NEW_COMPLEX_RULE = "new-complex-function";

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

/** Opens the findings popover when `anchor` (the row's score or marker) is hovered. */
export function qualityPopover(anchor: HTMLElement, path: string, findings: ReviewFinding[], risk: RiskScore | null = null): void {
  const sorted = [...findings].sort((a, b) => rank(a) - rank(b));
  attach(anchor, () => buildPopover(path, sorted, risk));
}

// --- the popover (one at a time, shared by every row) ---

let popover: HTMLElement | null = null;
let backdrop: HTMLElement | null = null;
let showTimer: number | undefined;
let hideTimer: number | undefined;

export function hideQualityPopover(): void {
  window.clearTimeout(showTimer);
  window.clearTimeout(hideTimer);
  if (!popover) return;
  popover.remove();
  popover = null;
  backdrop?.remove();
  backdrop = null;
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
  // A light veil under the popover, so it stands out; it must not catch the
  // pointer, or hovering the rows underneath would close the popover.
  backdrop = h("div", { class: "quality-popover-backdrop", "aria-hidden": "true" });
  document.body.append(backdrop, popover);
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

function buildPopover(path: string, findings: ReviewFinding[], risk: RiskScore | null): HTMLElement {
  return h(
    "div",
    { class: "quality-popover", role: "tooltip" },
    h(
      "div",
      { class: "quality-popover-header" },
      h("span", { class: "quality-popover-file" }, basename(path)),
      findings.length ? h("span", { class: "quality-popover-count" }, t.qualityCount(findings.length)) : null,
    ),
    risk ? riskSection(risk, findings.length > 0) : null,
    ...findingBlocks(findings),
  );
}

/** The findings in order, with the repetitive new-complex-function ones collapsed. */
function findingBlocks(findings: ReviewFinding[]): HTMLElement[] {
  const repeated = findings.filter((finding) => finding.kind === "regression" && finding.rule === NEW_COMPLEX_RULE);
  if (repeated.length < 2) return findings.map((finding) => findingBlock(finding));
  const blocks: HTMLElement[] = [];
  let groupPlaced = false;
  for (const finding of findings) {
    if (repeated.includes(finding)) {
      if (!groupPlaced) {
        blocks.push(groupBlock(repeated));
        groupPlaced = true;
      }
    } else {
      blocks.push(findingBlock(finding));
    }
  }
  return blocks;
}

/** One block for N identical new-complex-function findings: "embedColor 12 · retryDelay 13 · …". */
function groupBlock(findings: ReviewFinding[]): HTMLElement {
  const cls = severityClass(findings[0]);
  const threshold = findings[0].message.match(/threshold:\s*(\d+)/)?.[1] ?? null;
  const members = findings
    .map((finding) => {
      const name = finding.subject?.split("::").pop();
      const value = finding.after !== null ? formatValue(finding.after) : null;
      return [name, value].filter(Boolean).join(" ");
    })
    .filter(Boolean)
    .join(" · ");
  return h(
    "div",
    { class: "quality-finding" },
    h(
      "div",
      { class: "quality-finding-title" },
      h("span", { class: `quality-finding-icon ${cls}`, "aria-hidden": "true" }, "▲"),
      h("span", { class: "quality-finding-message" }, t.qualityNewComplexGroup(findings.length, threshold)),
      h("span", { class: `quality-pill ${cls}` }, severityLabel(findings[0])),
    ),
    members ? h("div", { class: "quality-finding-sub" }, members) : null,
    findings[0].suggestion ? h("div", { class: "quality-finding-suggestion" }, findings[0].suggestion) : null,
  );
}

/**
 * The computation chain behind the score: hotspot × coupling weight = risk,
 * each card carrying its value, with the raw numbers spelled out below.
 */
function riskSection(risk: RiskScore, hasFindings: boolean): HTMLElement {
  const score = Math.round(Math.min(100, Math.max(0, risk.score)));
  const level = score >= 66 ? "risk-high" : score >= 33 ? "risk-medium" : "risk-low";
  const card = (value: string, label: string, extra = "") =>
    h(
      "span",
      { class: `quality-eq-card${extra}` },
      h("b", {}, value),
      h("span", { class: "quality-eq-card-label" }, label),
    );
  return h(
    "div",
    { class: `quality-popover-risk${hasFindings ? " with-findings" : ""}` },
    h(
      "div",
      { class: "quality-eq", "aria-hidden": "true" },
      card(risk.hotspot.toFixed(2), t.riskHotspot),
      h("span", { class: "quality-eq-op" }, "×"),
      card(risk.weight.toFixed(2), t.riskWeight),
      h("span", { class: "quality-eq-op" }, "="),
      card(String(score), t.riskOutOf, ` result ${level}`),
    ),
    h("span", { class: "sr-only" }, t.riskTitle(score)),
    h("div", { class: "quality-eq-note" }, h("b", {}, t.riskHotspotName), ` — ${t.riskHotspotNote(risk)}`),
    h("div", { class: "quality-eq-note" }, h("b", {}, t.riskWeightName), ` — ${t.riskWeightNote(risk)}`),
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
      h("span", { class: "quality-finding-message" }, finding.message.replace(" -> ", " → ")),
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
      // Filled up to the current value: it ends on the marker, so it never
      // runs through the healthy zone the way a before→after line would.
      h("span", { class: `quality-bar-fill ${cls}`, style: `width: ${afterX}%` }),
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
