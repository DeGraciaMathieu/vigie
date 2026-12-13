/**
 * The signal: the synthesis of what the branch did (the events) and where the
 * danger is (the terrain). An event on dangerous ground weighs more than the
 * same event on calm ground; the sentence cites the strongest crossing.
 * Templates run in English here (the test locale).
 */
import { expect, it } from "vitest";
import { branchSignal } from "../src/signal";
import { contractAnalysis, contractChange, dependencyChange, maintainabilityDrop, review, riskScore } from "./fixtures";

// The terrain: a hotspot, a pivot (50 dependents), a calm file with one dependent, a calm leaf.
const hotspot = riskScore({ file: "app/Channels/DiscordWebhookChannel.php", score: 51, hotspot: 1, afferent: 1, maxAfferent: 50, maintainability: 53 });
const pivot = riskScore({ file: "app/Models/User.php", score: 46, hotspot: 0.5, afferent: 50, maxAfferent: 50, lloc: 29 });
const calm = riskScore({ file: "app/Http/PostCommentController.php", score: 9, hotspot: 0.2, afferent: 1, maxAfferent: 50, lloc: 16 });
const leaf = riskScore({ file: "app/Support/Leaf.php", score: 3, hotspot: 0.1, afferent: 0, maxAfferent: 50, lloc: 12 });
const terrain = [hotspot, pivot, calm, leaf];

const text = (spans: { text: string }[]) => spans.map((span) => span.text).join("");
const drop = (file: string, before: number, after: number) => ({ ...maintainabilityDrop(), file, before, after });

it("stays silent while an instrument still reads", () => {
  expect(branchSignal(null, contractAnalysis([]), [], null)).toBeNull();
  expect(branchSignal(terrain, null, [], null)).toBeNull();
  expect(branchSignal(terrain, contractAnalysis([]), null, null)).toBeNull();
});

it("your branch: a drop on the hotspot is strong, the same drop on calm ground only weak", () => {
  const signal = branchSignal(
    terrain,
    contractAnalysis([]),
    [],
    review([drop(calm.file, 65, 59), drop(hotspot.file, 96, 53)]),
  )!;
  expect(signal.level).toBe("strong");
  expect(text(signal.reason)).toBe(
    "DiscordWebhookChannel.php, the branch's hotspot, loses 43 points of maintainability. And one more change to look at.",
  );
  expect(signal.events.map((event) => [event.name, event.terrain, event.weight])).toEqual([
    ["DiscordWebhookChannel.php", "foyer", "strong"],
    ["PostCommentController.php", "calme", "weak"],
  ]);
});

it("events on calm ground only: the signal stays weak", () => {
  const signal = branchSignal([calm, leaf], contractAnalysis([]), [dependencyChange()], review([drop(calm.file, 65, 59)]))!;
  expect(signal.level).toBe("weak");
  expect(text(signal.reason)).toBe("PostCommentController.php, a file with no particular risk, loses 6 points of maintainability. And one more change to look at.");
});

it("a breaking contract weighs strong on a pivot, and on calm ground as soon as something depends on it", () => {
  const onPivot = branchSignal(terrain, contractAnalysis([contractChange({ name: "User::isStaff", file: pivot.file, cause: "type" })]), [], null)!;
  expect(onPivot.level).toBe("strong");
  expect(text(onPivot.reason)).toBe(
    "User::isStaff breaks its callers (type changed) in User.php, one of the project's most imported files. 50 files depend on it.",
  );
  const onCalm = branchSignal(terrain, contractAnalysis([contractChange({ name: "A::b", file: calm.file })]), [], null)!;
  expect(onCalm.level).toBe("strong");
  const onLeaf = branchSignal(terrain, contractAnalysis([contractChange({ name: "Leaf::b", file: leaf.file })]), [], null)!;
  expect(onLeaf.level).toBe("weak");
});

it("a changed default weighs strong on a pivot only: every caller changes behavior silently", () => {
  const onPivot = branchSignal(terrain, contractAnalysis([contractChange({ kind: "default", name: "User::locale", file: pivot.file, cause: "default" })]), [], null)!;
  expect(onPivot.level).toBe("strong");
  const onHotspot = branchSignal(terrain, contractAnalysis([contractChange({ kind: "default", name: "Channel::retries", file: hotspot.file, cause: "default" })]), [], null)!;
  expect(onHotspot.level).toBe("weak");
});

it("dependencies have no ground: weak, and dev or version-only moves are not events", () => {
  const moved = branchSignal([leaf], contractAnalysis([]), [dependencyChange()], null)!;
  expect(moved.level).toBe("weak");
  expect(text(moved.reason)).toBe("dompdf/dompdf joins the dependencies.");
  const quiet = branchSignal(
    [leaf],
    contractAnalysis([]),
    [dependencyChange({ dev: true }), dependencyChange({ kind: "updated", before: "^1", after: "^1.2" })],
    null,
  )!;
  expect(quiet.events).toEqual([]);
  expect(quiet.level).toBe("none");
});

it("no event but dangerous ground touched: weak, and said so", () => {
  const signal = branchSignal(terrain, contractAnalysis([]), [], null)!;
  expect(signal.level).toBe("weak");
  expect(text(signal.reason)).toBe(
    "The branch touches DiscordWebhookChannel.php, the branch's hotspot, without breaking anything: worth a careful read.",
  );
});

it("no event, no dangerous ground: no signal", () => {
  const signal = branchSignal([calm, leaf], contractAnalysis([]), [], null)!;
  expect(signal.level).toBe("none");
  expect(text(signal.reason)).toBe("Nothing broken, nothing risky across the branch's 2 files.");
});

// ---------------------------------------------------------------- the progressive audit

it("a reviewed file's events are acquitted: out of the count, still readable", () => {
  const signal = branchSignal(
    terrain,
    contractAnalysis([]),
    [],
    review([drop(calm.file, 65, 59), drop(hotspot.file, 96, 53)]),
    new Set([hotspot.file]),
  )!;
  // The hotspot's drop is reviewed: only the calm one is left, and the signal steps down.
  expect(signal.level).toBe("weak");
  expect(signal.events.map((event) => event.name)).toEqual(["PostCommentController.php"]);
  expect(signal.acquitted.map((event) => event.name)).toEqual(["DiscordWebhookChannel.php"]);
});

it("once everything is reviewed, the signal goes out and says so", () => {
  const signal = branchSignal(
    terrain,
    contractAnalysis([]),
    [],
    review([drop(hotspot.file, 96, 53)]),
    new Set(terrain.map((score) => score.file)),
  )!;
  expect(signal.level).toBe("none");
  expect(text(signal.reason)).toBe("Everything is reviewed: the branch's 4 files.");
  expect(signal.acquitted).toHaveLength(1);
});
