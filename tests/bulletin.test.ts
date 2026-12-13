/**
 * The branch bulletin: the Statistics table said as sentences — deterministic
 * silhouettes, grouped lookalikes, and the counted calm that licenses not
 * reading the rest. Templates run in English here (the test locale).
 */
import { expect, it } from "vitest";
import { bandOf, branchBeacon, branchMaintainability, buildBulletin, commonPlace, gatheringPlace, phraseText } from "../src/bulletin";
import { contractAnalysis, contractChange, dependencyChange, maintainabilityDrop, review } from "./fixtures";
import { riskScore } from "./fixtures";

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

it("tells the real branch in five sentences, heaviest first", () => {
  const phrases = buildBulletin(branch);
  const texts = phrases.map(phraseText);
  expect(texts[0]).toBe(
    "DiscordWebhookChannel.php concentrates the branch's risk: 40 execution paths in 60 logical lines, hard to maintain (MI 53) — but a single file depends on it, the damage would stay local.",
  );
  expect(texts[1]).toBe(
    "User.php and Post.php are the project's pivots: 50 and 32 files depend on them. Complexity stays contained — but whatever the branch changes there spreads.",
  );
  expect(texts[2]).toBe("ReactionType.php is tiny (2 logical lines) yet 4 files depend on it: it is a contract, not code.");
  expect(texts[3]).toBe("The 3 files in Controllers look alike: hard to maintain (MI 55 to 61) — but one dependent each, at most.");
  // Topic (coupled but under every threshold) and Kernel count as calm.
  expect(texts[4]).toBe("The 2 other files are calm: nothing crosses the thresholds.");
  expect(phrases).toHaveLength(5);
});

it("anchors each sentence with its top risk, and tones its salient facts", () => {
  const phrases = buildBulletin(branch);
  expect(phrases.map((phrase) => [phrase.pill, phrase.pillLevel])).toEqual([
    ["51", "medium"],
    ["46", "medium"],
    ["16", "low"],
    ["10", "low"],
    ["≤12", "low"],
  ]);
  const tones = (index: number) => phrases[index].spans.filter((span) => span.tone).map((span) => span.tone);
  expect(tones(0)).toEqual(["file", "hot", "hot", "num", "mi", "calm"]);
  expect(tones(1)).toContain("dep");
  expect(tones(2)).toContain("pact");
});

it("the sentences carry their files, riskiest first, for the click and the unfolding", () => {
  const phrases = buildBulletin(branch);
  expect(phrases[1].files.map((score) => score.file)).toEqual(["app/Models/User.php", "app/Models/Post.php"]);
  expect(phrases[3].files).toHaveLength(3);
  expect(phrases[4].files.map((score) => score.file)).toEqual(["app/Models/Topic.php", "app/Console/Kernel.php"]);
});

it("an entirely calm branch is one sentence, and that is information", () => {
  const calm = branch.slice(-1).map((score) => ({ ...score, file: "src/quiet.ts" }));
  const phrases = buildBulletin(calm);
  expect(phrases.map(phraseText)).toEqual(["The branch's only file is calm: nothing crosses the thresholds."]);
});

it("a lone fragile file speaks alone, with the spread nuance when it is coupled", () => {
  const phrases = buildBulletin([
    riskScore({ file: "src/legacy.ts", score: 20, hotspot: 0.3, maintainability: 48, afferent: 5, maxAfferent: 40, lloc: 90 }),
  ]);
  expect(phrases.map(phraseText)).toEqual([
    "legacy.ts is hard to maintain (MI 48), whatever its size — and 5 files depend on it.",
  ]);
});

it("names a group by the deepest folder its files share", () => {
  expect(commonPlace(["app/Http/Controllers/Blog/A.php", "app/Http/Controllers/Forum/B.php"])).toBe("Controllers");
  expect(commonPlace(["app/A.php", "app/B.php"])).toBe("app");
  expect(commonPlace(["A.php", "B.php"])).toBe(null);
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

it("a lone calm file is said in the singular", () => {
  const phrases = buildBulletin([branch[0], branch[branch.length - 1]]);
  expect(phraseText(phrases[phrases.length - 1])).toBe("The other file is calm: nothing crosses the thresholds.");
});

// ---------------------------------------------------------------- maintainability

const text = (spans: { text: string }[] | null) => (spans ?? []).map((span) => span.text).join("");

it("names the four bands at the popover's thresholds", () => {
  expect([20, 39.9, 40, 64.9, 65, 84.9, 85, 110].map(bandOf)).toEqual([
    "critique", "critique", "fragile", "fragile", "correct", "correct", "sain", "sain",
  ]);
});

it("says the real branch's state, and where its fragile files gather", () => {
  const card = branchMaintainability(branch, null)!;
  // Five fragile files (MI under 65) out of nine, three of them in Http/Controllers.
  expect(text(card.state)).toBe(
    "1 healthy file, 3 fair and 5 fragile — none critical. The fragile ones gather in Controllers.",
  );
  expect(card.drops).toBeNull();
  expect(card.grains.map((grain) => grain.band)).toEqual([
    "fragile", "fragile", "fragile", "fragile", "fragile", "correct", "correct", "correct", "sain",
  ]);
  // Worst band first, lowest value first within it.
  expect(card.grains[0].file).toBe("app/Channels/DiscordWebhookChannel.php");
});

it("names the critical files, and the drops against the base, widest drop first", () => {
  const card = branchMaintainability(
    [
      riskScore({ file: "app/A.php", onBranch: true, maintainability: 30 }),
      riskScore({ file: "app/Channels/DiscordWebhookChannel.php", onBranch: true, maintainability: 52.85 }),
      riskScore({ file: "app/C.php", onBranch: true, maintainability: 90 }),
    ],
    review([maintainabilityDrop(), { ...maintainabilityDrop(), file: "app/A.php", before: 45, after: 30 }]),
  )!;
  expect(text(card.state)).toBe("1 healthy file and 1 fragile — including 1 critical: A.php.");
  expect(text(card.drops)).toBe(
    "The branch makes 2 of them harder to maintain: DiscordWebhookChannel.php (96 → 53) and A.php (45 → 30).",
  );
});

it("a branch without fragile or critical files says so in one sentence", () => {
  const card = branchMaintainability([riskScore({ onBranch: true, maintainability: 90 })], null)!;
  expect(text(card.state)).toBe("The file is healthy or fair — nothing to watch.");
});

it("finds where the fragile files gather, only when at least half of them do", () => {
  expect(
    gatheringPlace([
      "app/Http/Controllers/Blog/A.php",
      "app/Http/Controllers/Forum/B.php",
      "app/Http/Controllers/C.php",
      "app/Models/D.php",
    ]),
  ).toBe("Controllers");
  expect(gatheringPlace(["app/A/x.php", "app/B/y.php", "app/C/z.php"])).toBeNull();
  expect(gatheringPlace(["app/A/x.php", "app/A/y.php"])).toBeNull();
});
