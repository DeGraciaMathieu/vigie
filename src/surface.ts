import type { DependencyChange } from "./api";
import type { ChangeIndex } from "./changes";
import { h } from "./dom";
import { t } from "./i18n";

/**
 * "Branch surface" view: what the branch changes for the rest of the project,
 * read before opening any file. For now, one section: the dependencies the
 * manifests declare. Each row opens its manifest.
 */

interface Callbacks {
  onOpen: (path: string) => void;
  onClose: () => void;
}

/** Heaviest first: a new dependency weighs more than a constraint that moved. */
const KIND_ORDER: Record<DependencyChange["kind"], number> = { added: 0, updated: 1, removed: 2 };

export function sortDependencies(dependencies: DependencyChange[]): DependencyChange[] {
  return [...dependencies].sort(
    (a, b) =>
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      Number(a.dev) - Number(b.dev) ||
      a.manifest.localeCompare(b.manifest) ||
      a.name.localeCompare(b.name),
  );
}

export class SurfaceView {
  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: Callbacks,
  ) {}

  /** `dependencies` is null while the manifests are still being read. */
  render(changes: ChangeIndex, dependencies: DependencyChange[] | null, error?: string): void {
    const closeButton = h("button", { class: "icon-button", title: t.surfaceClose, "aria-label": t.surfaceClose }, "✕");
    closeButton.addEventListener("click", () => this.callbacks.onClose());

    this.container.replaceChildren(
      h(
        "div",
        { class: "surface-inner" },
        h("div", { class: "surface-header" }, h("h2", {}, t.surfaceTitle), closeButton),
        h("p", { class: "surface-summary" }, t.surfaceSummary(changes.data?.base ?? null)),
        h(
          "section",
          { class: "surface-card" },
          h("h3", {}, t.surfaceDependencies),
          ...this.dependencyRows(dependencies, error),
        ),
        h("p", { class: "surface-scope" }, t.surfaceScope),
      ),
    );
  }

  private dependencyRows(dependencies: DependencyChange[] | null, error?: string): HTMLElement[] {
    if (error) return [h("p", { class: "surface-message" }, t.surfaceError(error))];
    if (dependencies === null) return [h("p", { class: "surface-message" }, t.surfacePending)];
    if (dependencies.length === 0) return [h("p", { class: "surface-message" }, t.surfaceEmpty)];
    return sortDependencies(dependencies).map((dependency) => this.row(dependency));
  }

  private row(dependency: DependencyChange): HTMLElement {
    const kindLabel = { added: t.depAdded, removed: t.depRemoved, updated: t.depUpdated }[dependency.kind];
    const row = h(
      "button",
      {
        class: "surface-row",
        title: t.surfaceOpenManifest(dependency.manifest),
        "data-name": dependency.name,
      },
      h("span", { class: `surface-kind ${dependency.kind}` }, kindLabel),
      h("span", { class: "surface-name" }, dependency.name),
      this.versions(dependency),
      dependency.dev ? h("span", { class: "surface-dev" }, t.depDev) : null,
      h("span", { class: "surface-manifest" }, dependency.manifest),
    );
    row.addEventListener("click", () => this.callbacks.onOpen(dependency.manifest));
    return row;
  }

  private versions(dependency: DependencyChange): HTMLElement {
    const span = h("span", { class: "surface-versions" });
    if (dependency.kind === "updated") {
      span.append(h("span", { class: "surface-before" }, dependency.before ?? ""), " → ", dependency.after ?? "");
    } else if (dependency.kind === "removed") {
      span.append(h("span", { class: "surface-before" }, dependency.before ?? ""));
    } else {
      span.append(dependency.after ?? "");
    }
    return span;
  }
}
