/**
 * The branch bulletin: the Statistics table said as sentences — deterministic
 * silhouettes, one color per sentence, and the counted rest that licenses not
 * reading further. The beacon judges, the maintainability grains show.
 * Templates run in English here (the test locale).
 */
import { expect, it } from "vitest";
import { bandOf, branchBeacon, branchMaintainability, buildBulletin, phraseText } from "../src/bulletin";
import { contractAnalysis, contractChange, dependencyChange, maintainabilityDrop, review, riskScore } from "./fixtures";

const branch = [
  riskScore({ file: "app/Channels/DiscordWebhookChannel.php", score: 51, hotspot: 1, cyclomatic: 40, maxCyclomatic: 40, lloc: 60, maintainability: 53, afferent: 1, maxAfferent: 50 }),
  riskScore({ file: "app/Models/User.php", score: 46, hotspot: 0.5, cyclomatic: 22, maxCyclomatic: 40, lloc: 29, maintainability: 81, afferent: 50, maxAfferent: 50 }),
  riskScore({ file: "app/Models/Post.php", score: 29, hotspot: 0.4, cyclomatic: 16, maxCyclomatic: 40, lloc: 22, maintainability: 56, afferent: 32, maxAfferent: 50 }),
  riskScore({ file: "app/Enums/ReactionType.php", score: 16, hotspot: 0.3, cyclomatic: 12, maxCyclomatic: 40, lloc: 2, maintainability: 80, afferent: 4, maxAfferent: 50 }),
  riskScore({ file: "app/Http/Controllers/Blog/ToggleReactionController.php", score: 10, hotspot: 0.2, cyclomatic: 8, maxCyclomatic: 40, lloc: 20, maintainability: 55, afferent: 1, maxAfferent: 50 }),
  riskScore({ file: "app/Http/Controllers/Blog/PostCommentController.php", score: 9, hotspot: 0.2, cyclomatic: 7, maxCyclomatic: 40, lloc: 16, maintainability: 59, afferent: 1, maxAfferent: 50 }),
  riskScore({ file: "app/Http/Controllers/Forum/TopicController.php", score: 9, hotspot: 0.2, cyclomatic: 7, maxCyclomatic: 40, lloc: 15, maintainability: 61, afferent: 1, maxAfferent: 50 }),
  riskScore({ file: "app/Models/Topic.php", score: 12, hotspot: 0.25, cyclomatic: 8, maxCyclomatic: 40, lloc: 10, maintainability: 68, afferent: 11, maxAfferent: 50 }),
  riskScore({ file: "app/Console/Kernel.php", score: 3, hotspot: 0.1, cyclomatic: 2, maxCyclomatic: 40, lloc: 8, maintainability: 105, afferent: 1, maxAfferent: 50 }),
];


it("tells the real branch in four sentences, heaviest first", () => {
  const texts = buildBulletin(branch).map(phraseText);
  expect(texts).toEqual([
    "DiscordWebhookChannel.php concentrates the branch's risk: 40 execution paths in 60 logical lines, but a single file depends on it.",
    "User.php and Post.php are the project's pivots: 50 and 32 files depend on them, and whatever the branch changes there spreads.",
    "ReactionType.php is tiny, yet 4 files depend on it: a contract, not code.",
    // The fragile ones are no longer the bulletin's business: the grains show them.
    "Nothing more to say about the 5 other files.",
  ]);
});

it("colors one fact per sentence, and anchors each with its top risk", () => {
  const phrases = buildBulletin(branch);
  const hues = (index: number) =>
    phrases[index].spans.filter((span) => span.tone && span.tone !== "file").map((span) => span.tone);
  expect([0, 1, 2, 3].map(hues)).toEqual([["hot"], ["dep"], ["pact"], []]);
  expect(phrases.map((phrase) => [phrase.pill, phrase.pillLevel])).toEqual([
    ["51", "medium"],
    ["46", "medium"],
    ["16", "low"],
    ["≤12", "low"],
  ]);
});

it("the sentences carry their files, riskiest first, for the click and the unfolding", () => {
  const phrases = buildBulletin(branch);
  expect(phrases[1].files.map((score) => score.file)).toEqual(["app/Models/User.php", "app/Models/Post.php"]);
  expect(phrases[3].files).toHaveLength(5);
});

it("a lone pivot depends on it, not on them", () => {
  const texts = buildBulletin([branch[1]]).map(phraseText);
  expect(texts).toEqual([
    "User.php is the project's pivot: 50 files depend on it, and whatever the branch changes there spreads.",
  ]);
});

it("a branch with nothing remarkable is one sentence, in the singular when it must", () => {
  expect(buildBulletin(branch.slice(-2)).map(phraseText)).toEqual([
    "Nothing in particular about the branch's 2 files.",
  ]);
  expect(buildBulletin([branch[0], branch[branch.length - 1]]).map(phraseText)[1]).toBe(
    "Nothing more to say about the other file.",
  );
});

// ---------------------------------------------------------------- the beacon

it("stays silent while an instrument still reads, then answers in a quarter second", () => {
  expect(branchBeacon(null, contractAnalysis([]), [], null)).toBeNull();
  expect(branchBeacon([], null, [], null)).toBeNull();
  const ok = branchBeacon(branch.slice(-2), contractAnalysis([]), [], null)!;
  expect(ok.state).toBe("ok");
  expect(ok.reason).toBe("2 files analyzed — nothing the instruments see.");
});

it("breaks on a broken contract, and says its reach through the coupling", () => {
  const beacon = branchBeacon(
    branch,
    contractAnalysis([contractChange(), contractChange({ name: "Invoice::tax" })]),
    [],
    null,
    (path) => (path === "app/Models/Invoice.php" ? 9 : 0),
  )!;
  expect(beacon.state).toBe("break");
  expect(beacon.reason).toBe("2 breaking contracts — 9 dependent files to check.");
});

it("watches when nothing breaks but the instruments saw something", () => {
  const beacon = branchBeacon(
    branch,
    contractAnalysis([contractChange({ kind: "default" })]),
    [dependencyChange()],
    null,
  )!;
  expect(beacon.state).toBe("watch");
  // One changed default, one hotspot (DiscordWebhookChannel), one dependency move.
  expect(beacon.reason).toBe("1 changed default, 1 hotspot and 1 dependency move — nothing breaking.");
});

it("a dev or version-only dependency move does not light the beacon", () => {
  const calm = branch.slice(-1);
  const beacon = branchBeacon(
    calm,
    contractAnalysis([]),
    [dependencyChange({ dev: true }), dependencyChange({ kind: "updated", before: "^1", after: "^1.2" })],
    null,
  )!;
  expect(beacon.state).toBe("ok");
});

it("the beacon carries its culprits, widest reach first", () => {
  const beacon = branchBeacon(
    branch,
    contractAnalysis([
      contractChange({ name: "Leaf::a", file: "app/Leaf.php", cause: "removed" }),
      contractChange({ name: "Invoice::total", file: "app/Models/Invoice.php", cause: "type" }),
    ]),
    [],
    null,
    (path) => (path === "app/Models/Invoice.php" ? 9 : 0),
  )!;
  expect(beacon.culprits.map((culprit) => [culprit.name, culprit.cause, culprit.dependents])).toEqual([
    ["Invoice::total", "type", 9],
    ["Leaf::a", "removed", 0],
  ]);
});

it("an amber beacon names the changed defaults only; a green one names nobody", () => {
  const watch = branchBeacon(
    branch,
    contractAnalysis([contractChange({ kind: "default", name: "Money::format", cause: "default" })]),
    [],
    null,
  )!;
  expect(watch.culprits.map((culprit) => culprit.name)).toEqual(["Money::format"]);
  const ok = branchBeacon(branch.slice(-1), contractAnalysis([]), [], null)!;
  expect(ok.culprits).toEqual([]);
});

it("a sharp maintainability drop lights the beacon and is named with its values", () => {
  const sharp = { ...maintainabilityDrop(), file: "app/Repo.php", before: 91, after: 72 };
  const beacon = branchBeacon(branch, contractAnalysis([]), [], review([sharp, maintainabilityDrop()]))!;
  expect(beacon.state).toBe("break");
  expect(beacon.reason).toBe("2 sharp maintainability drops.");
  // Widest drop first.
  expect(beacon.culprits.map((culprit) => [culprit.name, culprit.cause, culprit.values])).toEqual([
    ["DiscordWebhookChannel.php", "mi-drop", { before: 96, after: 53 }],
    ["Repo.php", "mi-drop", { before: 91, after: 72 }],
  ]);
});

// ---------------------------------------------------------------- maintainability

it("names the four bands at the popover's thresholds", () => {
  expect([20, 39.9, 40, 64.9, 65, 84.9, 85, 110].map(bandOf)).toEqual([
    "critique", "critique", "fragile", "fragile", "correct", "correct", "sain", "sain",
  ]);
});

it("lays the real branch out as grains, worst first, with the counts per band", () => {
  const landscape = branchMaintainability(branch, null)!;
  expect(landscape.counts).toEqual({ critique: 0, fragile: 5, correct: 3, sain: 1 });
  expect(landscape.grains.map((grain) => grain.band)).toEqual([
    "fragile", "fragile", "fragile", "fragile", "fragile", "correct", "correct", "correct", "sain",
  ]);
  // Lowest value first within a band.
  expect(landscape.grains[0].file).toBe("app/Channels/DiscordWebhookChannel.php");
});

it("marks the grains the branch made worse with their value before it", () => {
  const landscape = branchMaintainability(
    [
      riskScore({ file: "app/Channels/DiscordWebhookChannel.php", onBranch: true, maintainability: 52.85 }),
      riskScore({ file: "app/C.php", onBranch: true, maintainability: 90 }),
    ],
    review([maintainabilityDrop()]),
  )!;
  expect(landscape.grains.map((grain) => [grain.file, grain.before])).toEqual([
    ["app/Channels/DiscordWebhookChannel.php", 95.965],
    ["app/C.php", null],
  ]);
});
