/**
 * The quality popover, as the user meets it: hovering a file's score
 * explains where the note comes from and lists what the branch made worse.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hideQualityPopover, qualityPopover } from "../src/qualitypopover";
import type { ReviewFinding, RiskScore } from "../src/api";
import { maintainabilityDrop, newComplexFunction, riskScore } from "./fixtures";

let anchor: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "";
  anchor = document.createElement("span");
  document.body.append(anchor);
});

afterEach(() => {
  hideQualityPopover();
  vi.useRealTimers();
});

/** Hovers the score and returns the popover once it is open. */
function hover(findings: ReviewFinding[], risk: RiskScore | null): HTMLElement {
  qualityPopover(anchor, "app/Channels/DiscordWebhookChannel.php", findings, risk);
  anchor.dispatchEvent(new Event("mouseenter"));
  vi.advanceTimersByTime(200);
  const popover = document.querySelector<HTMLElement>(".quality-popover");
  if (!popover) throw new Error("le popover ne s'est pas ouvert");
  return popover;
}

it("explique la note au survol : hotspot × poids du couplage = risque, avec les valeurs brutes", () => {
  const popover = hover([], riskScore());
  const text = popover.textContent ?? "";
  expect(text).toContain("1.00");
  expect(text).toContain("0.51");
  expect(text).toContain("hotspot");
  expect(text).toContain("coupling weight");
  expect(text).toContain("risk / 100");
  // The raw numbers behind each factor are spelled out.
  expect(text).toContain("fully active (on the branch), cyclomatic 40 of 40");
  expect(text).toContain("1 file of 73 depends on this one");
  // No findings: no findings counter either.
  expect(popover.querySelector(".quality-popover-count")).toBeNull();
});

it("adapte les explications : hors branche, sans historique Git, sans couplage", () => {
  let text = hover([], riskScore({ onBranch: false })).textContent ?? "";
  expect(text).toContain("4 commits of 11 over the last year");
  hideQualityPopover();

  text = hover([], riskScore({ onBranch: false, commits: 0, maxCommits: 0 })).textContent ?? "";
  expect(text).toContain("no Git history");
  hideQualityPopover();

  text = hover([], riskScore({ afferent: 0, maxAfferent: 0, weight: 1 })).textContent ?? "";
  expect(text).toContain("no measured coupling");
});

it("montre les signalements du pire au meilleur, sans équation quand la note manque", () => {
  const popover = hover([newComplexFunction("embedColor", 12, 53), maintainabilityDrop()], null);
  expect(popover.querySelector(".quality-eq")).toBeNull();
  expect(popover.querySelector(".quality-popover-count")?.textContent).toBe("2 findings");
  const first = popover.querySelector(".quality-finding");
  expect(first?.textContent).toContain("Maintainability index: 96 → 53");
});

it("regroupe les fonctions nouvelles trop complexes en une seule ligne", () => {
  const popover = hover(
    [
      maintainabilityDrop(),
      newComplexFunction("embedColor", 12, 53),
      newComplexFunction("retryDelay", 13, 125),
      newComplexFunction("sanitizeContent", 12, 80),
    ],
    riskScore(),
  );
  const blocks = popover.querySelectorAll(".quality-finding");
  expect(blocks).toHaveLength(2);
  const group = blocks[1];
  expect(group.textContent).toContain("3 new functions passed the cyclomatic complexity threshold (10)");
  expect(group.textContent).toContain("embedColor 12 · retryDelay 13 · sanitizeContent 12");
  expect(group.textContent).toContain("Extract smaller, well-named functions");
});

it("laisse un signalement isolé tel quel, sans le regrouper", () => {
  const popover = hover([maintainabilityDrop(), newComplexFunction("embedColor", 12, 53)], riskScore());
  const blocks = popover.querySelectorAll(".quality-finding");
  expect(blocks).toHaveLength(2);
  expect(blocks[1].textContent).toContain("New function with cyclomatic complexity 12 (threshold: 10)");
});

it("dessine la chute de maintenabilité : remplissage jusqu'à la valeur actuelle, l'ancienne en repère", () => {
  const popover = hover([maintainabilityDrop()], null);
  const text = popover.textContent ?? "";
  expect(text).toContain("52.9");
  expect(text).toContain("96.0");
  expect(text).toContain("healthy zone: 85 and up");
  expect(popover.querySelector(".quality-bar-fill")).not.toBeNull();
  expect(popover.querySelector(".quality-bar-marker.before")).not.toBeNull();
});

it("se referme quand le pointeur quitte la capsule", () => {
  hover([], riskScore());
  anchor.dispatchEvent(new Event("mouseleave"));
  vi.advanceTimersByTime(400);
  expect(document.querySelector(".quality-popover")).toBeNull();
});
