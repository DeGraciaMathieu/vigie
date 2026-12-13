/**
 * The Overview page, as the user reads it: the verdict, what the branch did,
 * and where the risk is — each row opening its file — and, one tab away, the
 * numbers behind it.
 */
import { beforeEach, expect, it } from "vitest";
import { ChangeIndex } from "../src/changes";
import type { BranchEvent } from "../src/signal";
import { SurfaceView, type SurfaceData } from "../src/surface";
import { fileChange, gitChanges, riskScore } from "./fixtures";

beforeEach(() => {
  document.body.innerHTML = "";
});

const loaded = (surface: Partial<SurfaceData>): SurfaceData => ({
  scores: [],
  signal: { level: "none", reason: [{ text: "nothing the instruments see." }], events: [], acquitted: [] },
  ...surface,
});

function renderView(surface: SurfaceData): {
  container: HTMLElement;
  opened: [string, number | undefined][];
} {
  const container = document.createElement("div");
  document.body.append(container);
  const opened: [string, number | undefined][] = [];
  const view = new SurfaceView(container, {
    onOpen: (path, line) => opened.push([path, line]),
    onClose: () => {},
  });
  view.render(new ChangeIndex(gitChanges([fileChange("src/risky.ts")])), surface);
  return { container, opened };
}

const pressedTab = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('.surface-tabs button[aria-pressed="true"]')!.dataset.tab;

// ---------------------------------------------------------------- bulletin

it("reads as the verdict, what the branch did and where the risk is; the risk block's button leads to the numbers", () => {
  const { container, opened } = renderView(
    loaded({ scores: [riskScore({ file: "src/risky.ts", score: 80, onBranch: true, hotspot: 1, afferent: 1 })] }),
  );
  const cards = [...container.querySelectorAll<HTMLElement>(".surface-card")];
  expect(cards.map((card) => card.className)).toEqual(["surface-card events-card", "surface-card terrain-card"]);
  const phrase = cards[1].querySelector<HTMLElement>(".bulletin-phrase")!;
  expect(phrase.textContent).toContain("is the branch's hotspot");
  phrase.click();
  expect(opened).toEqual([["src/risky.ts", undefined]]);
  expect(pressedTab(container)).toBe("reading");
  cards[1].querySelector<HTMLElement>(".stats-toggle")!.click();
  expect(pressedTab(container)).toBe("numbers");
  expect(container.querySelector(".stats-table")).not.toBeNull();
});

it("the numbers are one tab away, under the same title, and the reading one tab back", () => {
  const { container, opened } = renderView(
    loaded({ scores: [riskScore({ file: "src/risky.ts", score: 80, onBranch: true })] }),
  );
  expect(container.querySelector("h2")!.textContent).toBe("Overview");
  container.querySelector<HTMLElement>('.surface-tabs [data-tab="numbers"]')!.click();
  expect(container.querySelector("h2")!.textContent).toBe("Overview");
  expect(container.querySelector(".surface-beacon")).toBeNull();
  expect(container.querySelector(".stats-dot.branch")).not.toBeNull();
  container.querySelector<HTMLElement>('.stats-row[data-path="src/risky.ts"]')!.click();
  expect(opened).toEqual([["src/risky.ts", undefined]]);
  container.querySelector<HTMLElement>('.surface-tabs [data-tab="reading"]')!.click();
  expect(container.querySelector(".surface-beacon")).not.toBeNull();
  expect(container.querySelector(".stats-table")).toBeNull();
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
        acquitted: [],
      },
    }),
  ).container;
  const signal = strong.querySelector<HTMLElement>(".surface-beacon")!;
  expect(signal.className).toContain("beacon-strong");
  expect(signal.querySelector(".beacon-word")!.textContent).toBe("Check first");
  expect(signal.querySelector(".beacon-why")!.textContent).toBe(
    "DiscordWebhookChannel.php, already the branch's hotspot, loses 43 points of maintainability.",
  );

  const pending = renderView(loaded({ signal: null })).container;
  expect(pending.querySelector(".surface-beacon")!.className).toContain("beacon-pending");
  expect(pending.querySelector(".beacon-word")!.textContent).toBe("Analyzing…");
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
  const { container, opened } = renderView(loaded({ signal: { level: "strong", reason: [], events, acquitted: [] } }));
  const card = container.querySelector<HTMLElement>(".events-card")!;
  const rows = () => [...card.querySelectorAll<HTMLElement>(".event-row")];
  expect(rows()).toHaveLength(5);
  expect(rows()[0].textContent).toContain("maintainability drops");
  expect(rows()[0].querySelector(".terrain-tag.danger")!.textContent).toBe("hotspot");
  expect(rows()[0].querySelector(".beacon-culprit-reach")!.textContent).toBe("96 → 53");
  expect(rows()[1].className).toContain("event-weak");
  // Calm ground wears no tag: every tag left says danger.
  expect(rows()[1].querySelector(".terrain-tag")).toBeNull();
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
  const { container } = renderView(loaded({ signal: { level: "none", reason: [], events: [], acquitted: [] } }));
  expect(container.querySelector(".events-card")!.textContent).toContain("Nothing broken, nothing degraded.");
});

it("the terrain holds the bulletin; a sentence the branch acted on carries its event", () => {
  const { container } = renderView(
    loaded({
      scores: [
        riskScore({ file: "app/Channels/DiscordWebhookChannel.php", onBranch: true, hotspot: 1, maintainability: 53 }),
        riskScore({ file: "app/Console/Kernel.php", onBranch: true, maintainability: 105 }),
      ],
      signal: { level: "strong", reason: [], events: [event()], acquitted: [] },
    }),
  );
  const terrain = container.querySelector<HTMLElement>(".terrain-card")!;
  expect(terrain.querySelector(".mi-grain, .mi-landscape")).toBeNull();
  const phrase = terrain.querySelector<HTMLElement>(".bulletin-phrase")!;
  expect(phrase.textContent).toContain("DiscordWebhookChannel.php is the branch's hotspot");
  expect(phrase.querySelector(".event-tag")!.textContent).toBe("less maintainable");
});

it("the events of reviewed files wait, greyed, behind a fold", () => {
  const { container } = renderView(
    loaded({ signal: { level: "none", reason: [], events: [], acquitted: [event()] } }),
  );
  const card = container.querySelector<HTMLElement>(".events-card")!;
  expect(card.textContent).toContain("Nothing left to review here.");
  expect(card.querySelector(".event-row")).toBeNull();
  const fold = card.querySelector<HTMLElement>(".acquitted-fold")!;
  expect(fold.textContent).toBe("▸ Reviewed (1)");
  fold.click();
  const rows = [...container.querySelectorAll<HTMLElement>(".events-card .event-row")];
  expect(rows).toHaveLength(1);
  expect(rows[0].classList.contains("event-acquitted")).toBe(true);
});
