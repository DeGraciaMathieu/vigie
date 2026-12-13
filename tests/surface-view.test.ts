/**
 * The branch surface view, as the user reads it: the contracts the changed
 * files expose, then the manifests' dependency changes, each row opening its
 * file — at the declaration's line when there is one.
 */
import { beforeEach, expect, it } from "vitest";
import { ChangeIndex } from "../src/changes";
import type { BranchEvent } from "../src/signal";
import { SurfaceView, type SurfaceData } from "../src/surface";
import { contractAnalysis, contractChange, dependencyChange, fileChange, gitChanges, maintainabilityDrop, review, riskScore } from "./fixtures";

beforeEach(() => {
  document.body.innerHTML = "";
});

const loaded = (surface: Partial<SurfaceData>): SurfaceData => ({
  dependencies: [],
  contracts: contractAnalysis([]),
  scores: [],
  details: true,
  signal: { level: "none", reason: [{ text: "nothing the instruments see." }], events: [] },
  review: null,
  ...surface,
});

function renderView(surface: SurfaceData): {
  container: HTMLElement;
  opened: [string, number | undefined][];
  numbers: () => number;
} {
  const container = document.createElement("div");
  document.body.append(container);
  const opened: [string, number | undefined][] = [];
  let numbersClicks = 0;
  const view = new SurfaceView(container, {
    onOpen: (path, line) => opened.push([path, line]),
    onClose: () => {},
    onNumbers: () => numbersClicks++,
  });
  view.render(new ChangeIndex(gitChanges([fileChange("package.json")])), surface);
  return { container, opened, numbers: () => numbersClicks };
}

const rowNames = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>(".surface-row")].map((row) => row.dataset.name);

// ---------------------------------------------------------------- bulletin

it("opens with the bulletin, before the contracts; its button leads to the numbers", () => {
  const { container, opened, numbers } = renderView(
    loaded({
      scores: [riskScore({ file: "src/risky.ts", score: 80, onBranch: true, hotspot: 1, afferent: 1 })],
      contracts: contractAnalysis([contractChange()]),
    }),
  );
  // Signal, events, terrain — then, behind the setting, the contracts.
  const cards = [...container.querySelectorAll<HTMLElement>(".surface-card")];
  expect(cards[0].classList.contains("events-card")).toBe(true);
  expect(cards[1].classList.contains("terrain-card")).toBe(true);
  expect(cards[2].textContent).toContain("Contracts");
  const phrase = cards[1].querySelector<HTMLElement>(".bulletin-phrase")!;
  expect(phrase.textContent).toContain("concentrates the branch's risk");
  phrase.click();
  expect(opened).toEqual([["src/risky.ts", undefined]]);
  cards[1].querySelector<HTMLElement>(".stats-toggle")!.click();
  expect(numbers()).toBe(1);
});

it("a grouped sentence unfolds its files instead of opening one", () => {
  const { container, opened } = renderView(
    loaded({
      scores: [
        riskScore({ file: "src/a.ts", score: 20, onBranch: true, hotspot: 0.2, maintainability: 50, afferent: 1, maxAfferent: 40 }),
        riskScore({ file: "src/b.ts", score: 15, onBranch: true, hotspot: 0.2, maintainability: 60, afferent: 1, maxAfferent: 40 }),
      ],
    }),
  );
  const phrase = container.querySelector<HTMLElement>(".bulletin-phrase")!;
  phrase.click();
  expect(opened).toEqual([]);
  const chips = [...container.querySelectorAll<HTMLElement>(".bulletin-file")];
  expect(chips.map((chip) => chip.title)).toEqual(["src/a.ts", "src/b.ts"]);
  chips[1].click();
  expect(opened).toEqual([["src/b.ts", undefined]]);
});

it("says when the scores still compute, and when no branch file is scored", () => {
  const pending = renderView(loaded({ scores: null })).container;
  expect(pending.querySelector(".terrain-card")!.textContent).toContain("computing");
  const empty = renderView(loaded({ scores: [riskScore({ onBranch: false })] })).container;
  expect(empty.querySelector(".terrain-card")!.textContent).toContain("No branch file is scored");
});

// ---------------------------------------------------------------- contracts

it("shows the contracts first, as the analysis ordered them, with their verdict", () => {
  const { container } = renderView(
    loaded({
      contracts: contractAnalysis([
        contractChange(),
        contractChange({ kind: "widened", name: "Invoice::currency", before: null, after: "currency(): string" }),
      ]),
      dependencies: [dependencyChange()],
    }),
  );
  expect(rowNames(container)).toEqual(["Invoice::total", "Invoice::currency", "dompdf/dompdf"]);
  const chips = [...container.querySelectorAll<HTMLElement>(".surface-kind")].map((chip) => chip.className);
  expect(chips[0]).toContain("broken");
  expect(chips[1]).toContain("widened");
});

it("a breaking contract shows both signatures, stripped of the name the row already says", () => {
  const { container } = renderView(loaded({ contracts: contractAnalysis([contractChange()]) }));
  const row = container.querySelector<HTMLElement>(".surface-row")!;
  expect(row.querySelector(".surface-before")!.textContent).toBe("(): float");
  expect(row.querySelector(".surface-versions")!.textContent).toBe("(): float → (): Money");
});

it("says what happened when the signatures alone don't: removed, definition changed", () => {
  const { container } = renderView(
    loaded({
      contracts: contractAnalysis([
        contractChange({ name: "Invoice::gone", note: "removed", before: "gone(): void", after: null, line: null }),
        contractChange({ kind: "broken", name: "Options", note: "definition", before: null, after: null }),
      ]),
    }),
  );
  const details = [...container.querySelectorAll<HTMLElement>(".surface-versions")].map((node) => node.textContent);
  expect(details[0]).toContain("gone(): void");
  expect(details[0]).toContain("declaration removed");
  expect(details[1]).toBe("definition changed");
});

it("a protected widening waits behind the inheritance fold; a new class shows its member count", () => {
  const { container } = renderView(
    loaded({
      contracts: contractAnalysis([
        contractChange({ kind: "widened", name: "A::warm", container: "A", inherited: true, before: null, after: "warm(): void" }),
        contractChange({ kind: "new", name: "RenderEngine", container: null, before: null, after: null, members: 4 }),
      ]),
    }),
  );
  // Folded by default: the subclasses' surface doesn't crowd the callers'.
  expect(rowNames(container)).toEqual(["RenderEngine"]);
  expect(container.textContent).toContain("4 visible members");
  const toggle = [...container.querySelectorAll<HTMLElement>(".surface-chip")].find((chip) =>
    chip.textContent!.startsWith("inherited"),
  )!;
  expect(toggle.textContent).toBe("inherited 1 · folded");
  toggle.click();
  expect(rowNames(container)).toContain("A::warm");
  const shown = [...container.querySelectorAll<HTMLElement>(".surface-row")].find((row) => row.dataset.name === "A::warm")!;
  expect(shown.querySelector(".surface-dev")!.textContent).toBe("inherited");
});

it("once the coupling is known, breaks in pivots outrank breaks in leaves, and say their reach", () => {
  const dependents = new Map([
    ["app/Leaf.php", 0],
    ["app/Pivot.php", 9],
    ["app/New.php", 3],
  ]);
  const { container } = renderView(
    loaded({
      contracts: contractAnalysis([
        contractChange({ file: "app/Leaf.php", name: "Leaf::a" }),
        contractChange({ file: "app/Pivot.php", name: "Pivot::b" }),
        contractChange({ file: "app/New.php", kind: "new", name: "Fresh", before: null, after: null, members: 2 }),
      ]),
      dependents: (path) => dependents.get(path) ?? null,
    }),
  );
  // Severity still wins (new stays last); within breaking, the pivot comes first.
  expect(rowNames(container)).toEqual(["Pivot::b", "Leaf::a", "Fresh"]);
  const reach = [...container.querySelectorAll<HTMLElement>(".surface-deps")].map((node) => node.textContent);
  expect(reach).toEqual(["9 dependents · "]);
});

it("without the risk scores, rows keep the analysis order and claim no reach", () => {
  const { container } = renderView(
    loaded({
      contracts: contractAnalysis([
        contractChange({ file: "app/Leaf.php", name: "Leaf::a" }),
        contractChange({ file: "app/Pivot.php", name: "Pivot::b" }),
      ]),
    }),
  );
  expect(rowNames(container)).toEqual(["Leaf::a", "Pivot::b"]);
  expect(container.querySelectorAll(".surface-deps").length).toBe(0);
});

it("two widenings of one class speak as one expandable line", () => {
  const { container, opened } = renderView(
    loaded({
      contracts: contractAnalysis([
        contractChange({ kind: "widened", name: "Post.excerpt", container: "Post", file: "app/Post.php", before: null, after: "excerpt(length: number = 150): string", line: 61 }),
        contractChange({ kind: "widened", name: "Post.isDraft", container: "Post", file: "app/Post.php", before: null, after: "isDraft(): boolean", line: 74 }),
        contractChange({ kind: "widened", name: "User.isStaff", container: "User", file: "app/User.php", before: null, after: "isStaff(): boolean" }),
      ]),
    }),
  );
  // Post groups (2 members); User keeps its plain row (1 member).
  expect(rowNames(container)).toEqual(["Post", "User.isStaff"]);
  const group = container.querySelector<HTMLElement>(".surface-group")!;
  expect(group.textContent).toContain("2 methods : excerpt, isDraft");
  group.click();
  const members = [...container.querySelectorAll<HTMLElement>(".surface-member")];
  expect(members.map((member) => member.dataset.name)).toEqual(["Post.excerpt", "Post.isDraft"]);
  // A member row still opens its file at its line; the group row never opens anything.
  members[0].click();
  expect(opened).toEqual([["app/Post.php", 61]]);
});

it("the verdict chips filter the rows, and an empty verdict is disabled", () => {
  const { container } = renderView(
    loaded({
      contracts: contractAnalysis([
        contractChange(),
        contractChange({ kind: "widened", name: "User.isStaff", container: "User", before: null, after: "isStaff(): boolean" }),
      ]),
    }),
  );
  const chip = (label: string) =>
    [...container.querySelectorAll<HTMLButtonElement>(".surface-chip")].find((candidate) =>
      candidate.textContent!.startsWith(label),
    )!;
  expect(chip("renamed?").disabled).toBe(true);
  expect(chip("All").textContent).toBe("All 2");
  chip("breaking").click();
  expect(rowNames(container)).toEqual(["Invoice::total"]);
  chip("breaking").click(); // a second click comes back to everything
  expect(rowNames(container)).toEqual(["Invoice::total", "User.isStaff"]);
});

it("a contract row opens its file at the declaration's line", () => {
  const { container, opened } = renderView(loaded({ contracts: contractAnalysis([contractChange({ line: 42 })]) }));
  container.querySelector<HTMLElement>(".surface-row")!.click();
  expect(opened).toEqual([["app/Models/Invoice.php", 42]]);
});

it("sums up the analysis, unreadable files included", () => {
  const { container } = renderView(
    loaded({ contracts: contractAnalysis([], { analyzedFiles: 5, unreadableFiles: ["a.php"] }) }),
  );
  expect(container.querySelector(".surface-foot")!.textContent).toBe("5 files analyzed · 1 unreadable by the grammar");
});

// ---------------------------------------------------------------- dependencies

it("sorts the heaviest dependency changes first: added, then updated, then removed", () => {
  const { container } = renderView(
    loaded({
      dependencies: [
        dependencyChange({ name: "left/behind", kind: "removed", before: "^1.0", after: null }),
        dependencyChange({ name: "laravel/framework", kind: "updated", before: "^10.0", after: "^11.0" }),
        dependencyChange({ name: "dompdf/dompdf", kind: "added" }),
      ],
    }),
  );
  expect(rowNames(container)).toEqual(["dompdf/dompdf", "laravel/framework", "left/behind"]);
});

it("an updated dependency shows both constraints, the old one struck through", () => {
  const { container } = renderView(
    loaded({ dependencies: [dependencyChange({ name: "laravel/framework", kind: "updated", before: "^10.0", after: "^11.0" })] }),
  );
  const row = container.querySelector<HTMLElement>(".surface-row")!;
  expect(row.querySelector(".surface-before")!.textContent).toBe("^10.0");
  expect(row.querySelector(".surface-versions")!.textContent).toBe("^10.0 → ^11.0");
});

it("a dev dependency wears its tag and comes after the runtime ones", () => {
  const { container } = renderView(
    loaded({
      dependencies: [
        dependencyChange({ name: "phpunit/phpunit", kind: "added", after: "^11.0", dev: true }),
        dependencyChange({ name: "dompdf/dompdf", kind: "added" }),
      ],
    }),
  );
  const rows = [...container.querySelectorAll<HTMLElement>(".surface-row")];
  expect(rows.map((row) => row.dataset.name)).toEqual(["dompdf/dompdf", "phpunit/phpunit"]);
  expect(rows[1].querySelector(".surface-dev")!.textContent).toBe("dev");
});

it("a dependency row opens its manifest, without a line", () => {
  const { container, opened } = renderView(loaded({ dependencies: [dependencyChange({ manifest: "sub/composer.json" })] }));
  container.querySelector<HTMLElement>(".surface-row")!.click();
  expect(opened).toEqual([["sub/composer.json", undefined]]);
});

// ---------------------------------------------------------------- states

it("each section says when it is still reading, empty, or failed", () => {
  const pending = renderView({ dependencies: null, contracts: null, scores: null, details: true, signal: null, review: null }).container;
  const messages = [...pending.querySelectorAll<HTMLElement>(".surface-message")].map((node) => node.textContent);
  expect(messages[0]).toContain("computing");
  expect(messages[1]).toContain("declarations");
  expect(messages[2]).toContain("manifest");

  const empty = renderView(loaded({})).container;
  expect(empty.textContent).toContain("No contract change");
  expect(empty.textContent).toContain("No dependency change");

  const failed = renderView({ dependencies: [], dependencyError: "boom", contracts: contractAnalysis([]), contractError: "crack", scores: [], details: true, signal: { level: "none", reason: [], events: [] }, review: null }).container;
  expect(failed.textContent).toContain("boom");
  expect(failed.textContent).toContain("crack");
});

it("without the details flag, the page is the signal, the events and the terrain alone", () => {
  const { container } = renderView(
    loaded({
      details: false,
      scores: [riskScore({ file: "src/risky.ts", score: 80, onBranch: true, hotspot: 1, afferent: 1 })],
      contracts: contractAnalysis([contractChange()]),
      dependencies: [dependencyChange()],
    }),
  );
  expect(container.querySelector(".bulletin-phrase")).not.toBeNull();
  expect([...container.querySelectorAll(".surface-card")].map((card) => card.className)).toEqual([
    "surface-card events-card",
    "surface-card terrain-card",
  ]);
  expect(container.textContent).not.toContain("Contracts");
  expect(container.querySelector(".surface-scope")).toBeNull();
});

// ---------------------------------------------------------------- signal, events, terrain

const event = (overrides: Partial<BranchEvent> = {}): BranchEvent => ({
  kind: "drop",
  name: "DiscordWebhookChannel.php",
  file: "app/Channels/DiscordWebhookChannel.php",
  line: null,
  cause: "mi-drop",
  terrain: "foyer",
  dependents: 1,
  values: { before: 96, after: 53 },
  detail: null,
  weight: "strong",
  ...overrides,
});

it("the signal opens the page: a color, a word, the crossing — and an honest pending state", () => {
  const strong = renderView(
    loaded({
      signal: {
        level: "strong",
        reason: [{ text: "DiscordWebhookChannel.php", tone: "file" }, { text: ", already the branch's hotspot, loses 43 points of maintainability." }],
        events: [event()],
      },
    }),
  ).container;
  const signal = strong.querySelector<HTMLElement>(".surface-beacon")!;
  expect(signal.className).toContain("beacon-strong");
  expect(signal.querySelector(".beacon-word")!.textContent).toBe("Strong signals");
  expect(signal.querySelector(".beacon-why")!.textContent).toBe(
    "DiscordWebhookChannel.php, already the branch's hotspot, loses 43 points of maintainability.",
  );

  const pending = renderView(loaded({ signal: null })).container;
  expect(pending.querySelector(".surface-beacon")!.className).toContain("beacon-pending");
  expect(pending.querySelector(".beacon-word")!.textContent).toBe("Still reading");
  expect(pending.querySelector(".events-card")).toBeNull();
});

it("the events say what the branch did, each on its ground, five before unfolding", () => {
  const events = [
    event(),
    event({ name: "PostCommentController.php", file: "app/Http/PostCommentController.php", terrain: "calme", values: { before: 65, after: 59 }, weight: "weak" }),
    event({ kind: "broken", name: "Invoice::total", file: "app/Models/Invoice.php", line: 48, cause: "type", terrain: "calme", dependents: 9, values: null }),
    event({ kind: "default", name: "Money::format", file: "app/Models/Money.php", cause: "default", terrain: "calme", dependents: 0, values: null, weight: "weak" }),
    event({ kind: "regression", name: "Topic.php", file: "app/Models/Topic.php", cause: "quality", terrain: "calme", values: null, weight: "weak" }),
    event({ kind: "dependency", name: "dompdf/dompdf", file: "composer.json", cause: "dep-added", terrain: null, dependents: null, values: null, detail: "^2.0", weight: "weak" }),
  ];
  const { container, opened } = renderView(loaded({ signal: { level: "strong", reason: [], events } }));
  const card = container.querySelector<HTMLElement>(".events-card")!;
  const rows = () => [...card.querySelectorAll<HTMLElement>(".event-row")];
  expect(rows()).toHaveLength(5);
  expect(rows()[0].textContent).toContain("maintainability drops");
  expect(rows()[0].querySelector(".terrain-tag.danger")!.textContent).toBe("hotspot");
  expect(rows()[0].querySelector(".beacon-culprit-reach")!.textContent).toBe("96 → 53");
  expect(rows()[1].className).toContain("event-weak");
  expect(rows()[1].querySelector(".terrain-tag")!.textContent).toBe("calm");
  expect(rows()[2].querySelector(".beacon-culprit-reach")!.textContent).toBe("9 dependents");

  rows()[2].click();
  expect(opened).toEqual([["app/Models/Invoice.php", 48]]);

  card.querySelector<HTMLElement>(".beacon-more")!.click();
  const all = [...container.querySelectorAll<HTMLElement>(".events-card .event-row")];
  expect(all).toHaveLength(6);
  // A dependency has no ground: its constraint stands where a value would.
  expect(all[5].querySelector(".terrain-tag")).toBeNull();
  expect(all[5].querySelector(".beacon-culprit-reach")!.textContent).toBe("^2.0");
});

it("no event, said plainly", () => {
  const { container } = renderView(loaded({ signal: { level: "none", reason: [], events: [] } }));
  expect(container.querySelector(".events-card")!.textContent).toContain("No event.");
});

it("the terrain holds the grains and the bulletin; a sentence the branch acted on carries its event", () => {
  const { container, opened } = renderView(
    loaded({
      scores: [
        riskScore({ file: "app/Channels/DiscordWebhookChannel.php", onBranch: true, hotspot: 1, maintainability: 53 }),
        riskScore({ file: "app/Models/User.php", onBranch: true, maintainability: 81 }),
        riskScore({ file: "app/Console/Kernel.php", onBranch: true, maintainability: 105 }),
        riskScore({ file: "app/Context.php", onBranch: false, maintainability: 20 }),
      ],
      review: review([maintainabilityDrop()]),
      signal: { level: "strong", reason: [], events: [event()] },
    }),
  );
  const terrain = container.querySelector<HTMLElement>(".terrain-card")!;
  const landscape = terrain.querySelector<HTMLElement>(".mi-landscape")!;
  expect(landscape.querySelector(".mi-legend")!.textContent).toBe("1 healthy · 1 fair · 1 fragile");
  const grains = [...landscape.querySelectorAll<HTMLElement>(".mi-grain")];
  expect(grains.map((grain) => grain.className)).toEqual([
    "mi-grain mi-fragile dropped",
    "mi-grain mi-correct",
    "mi-grain mi-sain",
  ]);
  expect(grains[0].title).toContain("96 before the branch");
  grains[0].click();
  expect(opened).toEqual([["app/Channels/DiscordWebhookChannel.php", undefined]]);

  const phrase = terrain.querySelector<HTMLElement>(".bulletin-phrase")!;
  expect(phrase.textContent).toContain("DiscordWebhookChannel.php concentrates the branch's risk");
  expect(phrase.querySelector(".event-tag")!.textContent).toBe("drop");
});

it("no maintainability landscape while the scores compute, or when nothing is scored", () => {
  expect(renderView(loaded({ scores: null })).container.querySelector(".mi-landscape")).toBeNull();
  const unscored = renderView(loaded({ scores: [riskScore({ onBranch: true, maintainability: null })] })).container;
  expect(unscored.querySelector(".mi-landscape")).toBeNull();
});
