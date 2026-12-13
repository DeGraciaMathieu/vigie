/**
 * The branch surface view, as the user reads it: the contracts the changed
 * files expose, then the manifests' dependency changes, each row opening its
 * file — at the declaration's line when there is one.
 */
import { beforeEach, expect, it } from "vitest";
import { ChangeIndex } from "../src/changes";
import { SurfaceView, type SurfaceData } from "../src/surface";
import { contractAnalysis, contractChange, dependencyChange, fileChange, gitChanges } from "./fixtures";

beforeEach(() => {
  document.body.innerHTML = "";
});

const loaded = (surface: Partial<SurfaceData>): SurfaceData => ({
  dependencies: [],
  contracts: contractAnalysis([]),
  ...surface,
});

function renderView(surface: SurfaceData): { container: HTMLElement; opened: [string, number | undefined][] } {
  const container = document.createElement("div");
  document.body.append(container);
  const opened: [string, number | undefined][] = [];
  const view = new SurfaceView(container, { onOpen: (path, line) => opened.push([path, line]), onClose: () => {} });
  view.render(new ChangeIndex(gitChanges([fileChange("package.json")])), surface);
  return { container, opened };
}

const rowNames = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>(".surface-row")].map((row) => row.dataset.name);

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

it("a broken contract shows both signatures, the old one struck through", () => {
  const { container } = renderView(loaded({ contracts: contractAnalysis([contractChange()]) }));
  const row = container.querySelector<HTMLElement>(".surface-row")!;
  expect(row.querySelector(".surface-before")!.textContent).toBe("total(): float");
  expect(row.querySelector(".surface-versions")!.textContent).toBe("total(): float → total(): Money");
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

it("a protected member wears the inherited tag; a new class shows its member count", () => {
  const { container } = renderView(
    loaded({
      contracts: contractAnalysis([
        contractChange({ kind: "widened", name: "A::warm", inherited: true, before: null, after: "warm(): void" }),
        contractChange({ kind: "new", name: "RenderEngine", before: null, after: null, members: 4 }),
      ]),
    }),
  );
  const rows = [...container.querySelectorAll<HTMLElement>(".surface-row")];
  expect(rows[0].querySelector(".surface-dev")!.textContent).toBe("inherited");
  expect(rows[1].textContent).toContain("4 visible members");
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
  // Severity still wins (new stays last); within broken, the pivot comes first.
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
  const pending = renderView({ dependencies: null, contracts: null }).container;
  const messages = [...pending.querySelectorAll<HTMLElement>(".surface-message")].map((node) => node.textContent);
  expect(messages[0]).toContain("declarations");
  expect(messages[1]).toContain("manifest");

  const empty = renderView(loaded({})).container;
  expect(empty.textContent).toContain("No contract change");
  expect(empty.textContent).toContain("No dependency change");

  const failed = renderView({ dependencies: [], dependencyError: "boom", contracts: contractAnalysis([]), contractError: "crack" }).container;
  expect(failed.textContent).toContain("boom");
  expect(failed.textContent).toContain("crack");
});
