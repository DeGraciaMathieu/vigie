import type { DependencyChange } from "./api";
import type { ChangeIndex } from "./changes";
import type { ContractAnalysis, ContractChange } from "./declarations";
import { h } from "./dom";
import { t } from "./i18n";

/**
 * "Branch surface" view: what the branch changes for the rest of the project,
 * read before opening any file. Two sections: the contracts the changed files
 * expose (declarations compared as written) and the dependencies the manifests
 * declare. Each row opens its file, at the declaration when it has a line.
 */

interface Callbacks {
  onOpen: (path: string, line?: number) => void;
  onClose: () => void;
}

/** One side of the surface, still loading (null) or failed (error). */
export interface SurfaceData {
  dependencies: DependencyChange[] | null;
  dependencyError?: string;
  contracts: ContractAnalysis | null;
  contractError?: string;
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

const CONTRACT_LABEL: Record<ContractChange["kind"], () => string> = {
  broken: () => t.contractBroken,
  default: () => t.contractDefault,
  renamed: () => t.contractRenamed,
  widened: () => t.contractWidened,
  new: () => t.contractNew,
};

export class SurfaceView {
  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: Callbacks,
  ) {}

  render(changes: ChangeIndex, surface: SurfaceData): void {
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
          h("h3", {}, t.surfaceContracts),
          ...this.contractRows(surface.contracts, surface.contractError),
        ),
        h(
          "section",
          { class: "surface-card" },
          h("h3", {}, t.surfaceDependencies),
          ...this.dependencyRows(surface.dependencies, surface.dependencyError),
        ),
        h("p", { class: "surface-scope" }, t.surfaceScope),
      ),
    );
  }

  // ---------------------------------------------------------------- contracts

  private contractRows(analysis: ContractAnalysis | null, error?: string): HTMLElement[] {
    if (error) return [h("p", { class: "surface-message" }, t.contractsError(error))];
    if (analysis === null) return [h("p", { class: "surface-message" }, t.contractsPending)];
    const summary = h(
      "p",
      { class: "surface-foot" },
      t.contractsSummary(analysis.analyzedFiles, analysis.unreadableFiles.length),
    );
    if (analysis.contracts.length === 0) {
      return [h("p", { class: "surface-message" }, t.contractsEmpty), summary];
    }
    return [...analysis.contracts.map((contract) => this.contractRow(contract)), summary];
  }

  private contractRow(contract: ContractChange): HTMLElement {
    const detail = h("span", { class: "surface-versions" });
    if (contract.note === "removed") {
      detail.append(h("span", { class: "surface-before" }, contract.before ?? ""), " · ", t.noteRemoved);
    } else if (contract.note === "definition") {
      detail.append(t.noteDefinition);
    } else if (contract.kind === "renamed") {
      detail.append(h("span", { class: "surface-before" }, contract.before ?? ""), " → ", contract.after ?? "");
    } else if (contract.before !== null && contract.after !== null) {
      detail.append(h("span", { class: "surface-before" }, contract.before), " → ", contract.after);
    } else if (contract.after !== null) {
      detail.append(contract.after);
    } else if (contract.members !== null) {
      detail.append(t.membersCount(contract.members));
    }
    const row = h(
      "button",
      {
        class: "surface-row",
        title: t.surfaceOpenManifest(contract.file),
        "data-name": contract.name,
      },
      h("span", { class: `surface-kind ${contract.kind}` }, CONTRACT_LABEL[contract.kind]()),
      h("span", { class: "surface-name" }, contract.name),
      detail,
      contract.inherited ? h("span", { class: "surface-dev" }, t.inheritedTag) : null,
      h("span", { class: "surface-manifest" }, contract.file),
    );
    row.addEventListener("click", () => this.callbacks.onOpen(contract.file, contract.line ?? undefined));
    return row;
  }

  // ---------------------------------------------------------------- dependencies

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
