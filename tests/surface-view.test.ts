/**
 * The branch surface view, as the user reads it: dependency changes heaviest
 * first (added, updated, removed), each row opening its manifest.
 */
import { beforeEach, expect, it } from "vitest";
import type { DependencyChange } from "../src/api";
import { ChangeIndex } from "../src/changes";
import { SurfaceView } from "../src/surface";
import { dependencyChange, fileChange, gitChanges } from "./fixtures";

beforeEach(() => {
  document.body.innerHTML = "";
});

function renderView(
  dependencies: DependencyChange[] | null,
  error?: string,
): { container: HTMLElement; opened: string[] } {
  const container = document.createElement("div");
  document.body.append(container);
  const opened: string[] = [];
  const view = new SurfaceView(container, { onOpen: (path) => opened.push(path), onClose: () => {} });
  view.render(new ChangeIndex(gitChanges([fileChange("package.json")])), dependencies, error);
  return { container, opened };
}

it("sorts the heaviest changes first: added, then updated, then removed", () => {
  const { container } = renderView([
    dependencyChange({ name: "left/behind", kind: "removed", before: "^1.0", after: null }),
    dependencyChange({ name: "laravel/framework", kind: "updated", before: "^10.0", after: "^11.0" }),
    dependencyChange({ name: "dompdf/dompdf", kind: "added" }),
  ]);
  const rows = [...container.querySelectorAll<HTMLElement>(".surface-row")].map((row) => row.dataset.name);
  expect(rows).toEqual(["dompdf/dompdf", "laravel/framework", "left/behind"]);
});

it("an updated dependency shows both constraints, the old one struck through", () => {
  const { container } = renderView([
    dependencyChange({ name: "laravel/framework", kind: "updated", before: "^10.0", after: "^11.0" }),
  ]);
  const row = container.querySelector<HTMLElement>(".surface-row")!;
  expect(row.querySelector(".surface-before")!.textContent).toBe("^10.0");
  expect(row.querySelector(".surface-versions")!.textContent).toBe("^10.0 → ^11.0");
});

it("a dev dependency wears its tag; a runtime one does not", () => {
  const { container } = renderView([
    dependencyChange({ name: "phpunit/phpunit", kind: "added", after: "^11.0", dev: true }),
    dependencyChange({ name: "dompdf/dompdf", kind: "added" }),
  ]);
  const rows = [...container.querySelectorAll<HTMLElement>(".surface-row")];
  const withTag = rows.filter((row) => row.querySelector(".surface-dev") !== null).map((row) => row.dataset.name);
  expect(withTag).toEqual(["phpunit/phpunit"]);
  // Runtime dependencies come before dev ones within the same kind.
  expect(rows.map((row) => row.dataset.name)).toEqual(["dompdf/dompdf", "phpunit/phpunit"]);
});

it("a row opens its manifest", () => {
  const { container, opened } = renderView([dependencyChange({ manifest: "sub/app/composer.json" })]);
  container.querySelector<HTMLElement>(".surface-row")!.click();
  expect(opened).toEqual(["sub/app/composer.json"]);
});

it("says when it is still reading, when there is nothing, and when it failed", () => {
  expect(renderView(null).container.querySelector(".surface-message")!.textContent).toContain("manifest");
  expect(renderView([]).container.querySelector(".surface-message")!.textContent).toContain("No dependency");
  expect(renderView([], "boom").container.querySelector(".surface-message")!.textContent).toContain("boom");
  expect(renderView([]).container.querySelectorAll(".surface-row").length).toBe(0);
});
