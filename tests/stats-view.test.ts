/**
 * The Statistics view, as the user reads it: the branch's files listed by
 * descending risk, the rest of the project kept as gray context on the plot.
 */
import { beforeEach, expect, it } from "vitest";
import type { RiskScore } from "../src/api";
import { ChangeIndex } from "../src/changes";
import { StatsView } from "../src/stats";
import { fileChange, gitChanges, riskScore } from "./fixtures";

beforeEach(() => {
  document.body.innerHTML = "";
});

function renderView(paths: string[], scores: RiskScore[]): { container: HTMLElement; opened: string[] } {
  const container = document.createElement("div");
  document.body.append(container);
  const opened: string[] = [];
  const view = new StatsView(container, { onOpen: (path) => opened.push(path), onClose: () => {} });
  view.render(new ChangeIndex(gitChanges(paths.map((path) => fileChange(path)))), scores);
  return { container, opened };
}

function showNumbers(container: HTMLElement): void {
  const toggle = [...container.querySelectorAll("button")].find((button) => button.textContent === "see the numbers");
  if (!toggle) throw new Error("no numbers toggle");
  toggle.click();
}

it("lists only the branch's files, riskiest first; the rest stays as context dots", () => {
  const { container } = renderView(
    ["src/calm.ts", "src/risky.ts"],
    [
      riskScore({ file: "src/calm.ts", score: 20, onBranch: true }),
      riskScore({ file: "src/risky.ts", score: 80, onBranch: true }),
      riskScore({ file: "src/context.ts", score: 90, onBranch: false }),
    ],
  );
  showNumbers(container);
  const rows = [...container.querySelectorAll<HTMLElement>(".stats-row")].map((row) => row.dataset.path);
  expect(rows).toEqual(["src/risky.ts", "src/calm.ts"]);
  expect(container.querySelectorAll(".stats-dot").length).toBe(3);
  expect(container.querySelectorAll(".stats-dot.context").length).toBe(1);
  expect(container.querySelectorAll(".stats-dot.branch").length).toBe(2);
});

it("a context file with no measured complexity stays off the plot; a branch file keeps its dot", () => {
  const { container } = renderView(
    ["src/empty.ts"],
    [
      riskScore({ file: "src/empty.ts", score: 0, onBranch: true, cyclomatic: 0 }),
      riskScore({ file: "src/kernel.ts", score: 0, onBranch: false, cyclomatic: 0 }),
      riskScore({ file: "src/context.ts", score: 10, onBranch: false, cyclomatic: 12 }),
    ],
  );
  expect(container.querySelectorAll(".stats-dot.context").length).toBe(1);
  expect(container.querySelectorAll(".stats-dot.branch").length).toBe(1);
});

it("a row and its dot both open the file", () => {
  const { container, opened } = renderView(
    ["src/risky.ts"],
    [riskScore({ file: "src/risky.ts", score: 80, onBranch: true })],
  );
  showNumbers(container);
  container.querySelector<HTMLElement>('.stats-row[data-path="src/risky.ts"]')!.click();
  container.querySelector<SVGCircleElement>(".stats-dot.branch")!.dispatchEvent(new MouseEvent("click"));
  expect(opened).toEqual(["src/risky.ts", "src/risky.ts"]);
});

it("each file carries the numbers behind its score", () => {
  const { container } = renderView(
    ["src/risky.ts"],
    [riskScore({ file: "src/risky.ts", score: 80, onBranch: true, maintainability: 41.6, cyclomatic: 106, lloc: 130, afferent: 3 })],
  );
  showNumbers(container);
  const cells = [...container.querySelectorAll(".stats-row td")].map((cell) => cell.textContent?.trim());
  expect(cells).toEqual(["src/risky.ts", "80", "42", "106", "130", "3"]);
});

it("the maintainability bar counts the branch's files per band, worst first", () => {
  const { container } = renderView(
    ["src/bad.ts", "src/worse.ts", "src/fine.ts", "src/great.ts"],
    [
      riskScore({ file: "src/bad.ts", score: 50, onBranch: true, maintainability: 35 }),
      riskScore({ file: "src/worse.ts", score: 60, onBranch: true, maintainability: 21 }),
      riskScore({ file: "src/fine.ts", score: 10, onBranch: true, maintainability: 70 }),
      riskScore({ file: "src/great.ts", score: 5, onBranch: true, maintainability: 90 }),
      riskScore({ file: "src/context.ts", score: 0, onBranch: false, maintainability: 10 }),
    ],
  );
  const blocks = [...container.querySelectorAll(".stats-mi-block")].map((block) => block.textContent);
  expect(blocks).toEqual(["2", "1", "1"]);
  const note = container.querySelector(".stats-mi-note")?.textContent;
  expect(note).toContain("worse.ts (21)");
  expect(note).toContain("bad.ts (35)");
});

it("without scores yet, the view says they are still computing", () => {
  const { container } = renderView(["src/risky.ts"], []);
  expect(container.textContent).toContain("Scores still computing…");
  expect(container.querySelector(".stats-table")).toBeNull();
});

it("without changes on the branch, the view says so instead of an empty table", () => {
  const { container } = renderView([], [riskScore({ file: "src/context.ts", onBranch: false })]);
  expect(container.textContent).toContain("No changes on this branch.");
  expect(container.querySelector(".stats-table")).toBeNull();
});

it("opens on the bulletin: a sentence opens its file, the toggle swaps to the table and back", () => {
  const { container, opened } = renderView(
    ["src/risky.ts"],
    [riskScore({ file: "src/risky.ts", score: 80, onBranch: true, hotspot: 1, afferent: 1 })],
  );
  const phrase = container.querySelector<HTMLElement>(".bulletin-phrase")!;
  expect(phrase.textContent).toContain("concentrates the branch's risk");
  phrase.click();
  expect(opened).toEqual(["src/risky.ts"]);
  showNumbers(container);
  expect(container.querySelector(".bulletin-phrase")).toBeNull();
  expect(container.querySelectorAll(".stats-row").length).toBe(1);
  const back = [...container.querySelectorAll("button")].find((button) => button.textContent === "see the bulletin")!;
  back.click();
  expect(container.querySelector(".bulletin-phrase")).not.toBeNull();
});

it("a grouped sentence unfolds its files instead of opening one", () => {
  const { container, opened } = renderView(
    ["src/a.ts", "src/b.ts"],
    [
      riskScore({ file: "src/a.ts", score: 20, onBranch: true, hotspot: 0.2, maintainability: 50, afferent: 1, maxAfferent: 40 }),
      riskScore({ file: "src/b.ts", score: 15, onBranch: true, hotspot: 0.2, maintainability: 60, afferent: 1, maxAfferent: 40 }),
    ],
  );
  const phrase = container.querySelector<HTMLElement>(".bulletin-phrase")!;
  phrase.click();
  expect(opened).toEqual([]);
  const chips = [...container.querySelectorAll<HTMLElement>(".bulletin-file")];
  expect(chips.map((chip) => chip.title)).toEqual(["src/a.ts", "src/b.ts"]);
  chips[1].click();
  expect(opened).toEqual(["src/b.ts"]);
});
