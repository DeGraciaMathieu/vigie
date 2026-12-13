/**
 * The Changes panel, as the user reads it: risky files wear their score,
 * flagged files keep a marker, and the List view sorts by risk.
 */
import { beforeEach, expect, it } from "vitest";
import { ChangeIndex, ChangesPanel, RiskIndex } from "../src/changes";
import { surfaceMarks } from "../src/declarations";
import { contractChange } from "./fixtures";
import type { Review, RiskScore } from "../src/api";
import { fileChange, gitChanges, maintainabilityDrop, riskScore } from "./fixtures";

beforeEach(() => {
  document.body.innerHTML = "";
});

/** Renders the panel in List view, the way a user would see it. */
function renderPanel(paths: string[], scores: RiskScore[], review: Review | null = null): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  const panel = new ChangesPanel(container, {
    onOpen: () => {},
    onBaseChange: () => {},
    onRefresh: () => {},
    getFiles: async () => paths,
  });
  panel.render(new ChangeIndex(gitChanges(paths.map((path) => fileChange(path)))));
  if (review) panel.setReview(review);
  panel.setRisk(new RiskIndex(scores));
  clickButton(container, "List");
  return container;
}

function clickButton(root: HTMLElement, label: string): void {
  const button = [...root.querySelectorAll("button")].find((candidate) => candidate.textContent?.startsWith(label));
  if (!button) throw new Error(`no "${label}" button`);
  button.click();
}

function row(container: HTMLElement, path: string): HTMLElement {
  const found = container.querySelector<HTMLElement>(`.change-row[data-path="${path}"]`);
  if (!found) throw new Error(`no row for ${path}`);
  return found;
}

/** What a sighted user reads on the element, without the screen-reader text. */
function visibleText(element: Element | null): string {
  if (!element) return "";
  const clone = element.cloneNode(true) as Element;
  for (const hidden of clone.querySelectorAll(".sr-only")) hidden.remove();
  return clone.textContent ?? "";
}

it("a risky file wears its rounded score, a calm file stays bare", () => {
  const container = renderPanel(
    ["src/risky.ts", "src/warm.ts", "src/calm.ts"],
    [
      riskScore({ file: "src/risky.ts", score: 80.4 }),
      riskScore({ file: "src/warm.ts", score: 45 }),
      riskScore({ file: "src/calm.ts", score: 12 }),
    ],
  );
  const risky = row(container, "src/risky.ts").querySelector(".risk-score");
  expect(visibleText(risky)).toBe("80");
  expect(risky?.classList.contains("risk-high")).toBe(true);
  const warm = row(container, "src/warm.ts").querySelector(".risk-score");
  expect(visibleText(warm)).toBe("45");
  expect(warm?.classList.contains("risk-medium")).toBe(true);
  expect(row(container, "src/calm.ts").querySelector(".risk-score")).toBeNull();
});

it("a flagged file with a weak score keeps its ▲ marker", () => {
  const finding = { ...maintainabilityDrop(), file: "src/flagged.ts" };
  const container = renderPanel(
    ["src/flagged.ts"],
    [riskScore({ file: "src/flagged.ts", score: 5 })],
    {
      methodologyVersion: "1.1",
      baseRef: "origin/main",
      summary: { filesChanged: 1, filesAdded: 0, filesDeleted: 0, high: 1, medium: 0, low: 0, improvements: 0 },
      regressions: [finding],
      improvements: [],
    },
  );
  expect(row(container, "src/flagged.ts").querySelector(".risk-score")?.textContent).toContain("▲");
});

it("the List view sorts by descending risk", () => {
  const container = renderPanel(
    ["src/a.ts", "src/b.ts", "src/c.ts"],
    [
      riskScore({ file: "src/a.ts", score: 12 }),
      riskScore({ file: "src/b.ts", score: 80 }),
      riskScore({ file: "src/c.ts", score: 45 }),
    ],
  );
  clickButton(container, "Risk");
  const order = [...container.querySelectorAll<HTMLElement>(".change-row")].map((element) => element.dataset.path);
  expect(order).toEqual(["src/b.ts", "src/c.ts", "src/a.ts"]);
});

it("a file whose contract the branch touches wears its dot, red over amber", () => {
  const container = document.createElement("div");
  document.body.append(container);
  const panel = new ChangesPanel(container, {
    onOpen: () => {},
    onBaseChange: () => {},
    onRefresh: () => {},
    getFiles: async () => [],
  });
  panel.render(
    new ChangeIndex(gitChanges([fileChange("app/Invoice.php"), fileChange("app/Money.php"), fileChange("app/Calm.php")])),
  );
  clickButton(container, "List");
  panel.setSurface(
    surfaceMarks([
      contractChange({ file: "app/Invoice.php", kind: "default" }),
      contractChange({ file: "app/Invoice.php", kind: "broken" }),
      contractChange({ file: "app/Money.php", kind: "default" }),
    ]),
  );
  expect(row(container, "app/Invoice.php").querySelector(".surface-dot-broken")).not.toBeNull();
  expect(row(container, "app/Money.php").querySelector(".surface-dot-default")).not.toBeNull();
  expect(row(container, "app/Calm.php").querySelector(".surface-dot")).toBeNull();
});
