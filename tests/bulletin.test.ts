/**
 * The branch bulletin: the Statistics table said as sentences — deterministic
 * silhouettes, one color per sentence, and the counted rest that licenses not
 * reading further.
 * Templates run in English here (the test locale).
 */
import { expect, it } from "vitest";
import { buildBulletin, phraseText } from "../src/bulletin";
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


it("tells the real branch's dangers in three sentences, heaviest first", () => {
  const texts = buildBulletin(branch).map(phraseText);
  expect(texts).toEqual([
    "DiscordWebhookChannel.php is the branch's hotspot: 40 execution paths in 60 logical lines, but a single file depends on it.",
    "User.php and Post.php are among the project's most imported files: 50 and 32 files depend on them, and whatever the branch changes there spreads.",
    "ReactionType.php is tiny, yet 4 files depend on it: a contract, not code.",
  ]);
});

it("colors one fact per sentence, and anchors each with its top risk", () => {
  const phrases = buildBulletin(branch);
  const hues = (index: number) =>
    phrases[index].spans.filter((span) => span.tone && span.tone !== "file").map((span) => span.tone);
  expect([0, 1, 2].map(hues)).toEqual([["hot"], ["dep"], ["pact"]]);
  expect(phrases.map((phrase) => [phrase.pill, phrase.pillLevel])).toEqual([
    ["51", "medium"],
    ["46", "medium"],
    ["16", "low"],
  ]);
});

it("the sentences carry their files, riskiest first, for the click and the unfolding", () => {
  const phrases = buildBulletin(branch);
  expect(phrases[1].files.map((score) => score.file)).toEqual(["app/Models/User.php", "app/Models/Post.php"]);
  // The unremarkable files are left out of the terrain altogether.
  expect(phrases.flatMap((phrase) => phrase.files)).toHaveLength(4);
});

it("a lone pivot depends on it, not on them", () => {
  const texts = buildBulletin([branch[1]]).map(phraseText);
  expect(texts).toEqual([
    "User.php is among the project's most imported files: 50 files depend on it, and whatever the branch changes there spreads.",
  ]);
});

it("a branch with nothing remarkable is one sentence, rather than an empty terrain", () => {
  expect(buildBulletin(branch.slice(-2)).map(phraseText)).toEqual([
    "Nothing in particular about the branch's 2 files.",
  ]);
  expect(buildBulletin(branch.slice(-1)).map(phraseText)).toEqual([
    "Nothing in particular about the branch's only file.",
  ]);
  // As soon as something is remarkable, the rest is simply not mentioned.
  expect(buildBulletin([branch[0], branch[branch.length - 1]]).map(phraseText)).toHaveLength(1);
});
