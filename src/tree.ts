import { api, type Entry } from "./api";
import { ChangeIndex, RiskIndex, STATUS_LABEL, STATUS_LETTER } from "./changes";
import { chevron, h } from "./dom";
import { t } from "./i18n";

interface TreeNode {
  entry: Entry;
  row: HTMLButtonElement;
  depth: number;
  children?: HTMLElement;
  expanded: boolean;
  loading?: Promise<void>;
}

/**
 * File tree loaded as you go: a folder is only read when it's opened.
 * Files changed on the branch carry their status, folders containing some get a dot,
 * and a filter can show only what changed.
 */
export class FileTree {
  private nodes = new Map<string, TreeNode>();
  private activePath: string | null = null;
  private changes = new ChangeIndex(null);
  private risk = new RiskIndex();
  private onlyChanged = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly onOpenFile: (path: string) => void,
  ) {}

  async load(): Promise<void> {
    this.nodes.clear();
    this.container.replaceChildren();
    const list = h("div", { role: "tree", "aria-label": t.filesTab });
    this.container.append(list);
    await this.fill(list, "", 0);
    if (this.onlyChanged) {
      if (this.changes.size === 0) {
        list.append(h("div", { class: "tree-empty", style: "padding-left:12px" }, t.noChangedFile));
      }
      // When filtered, we expand everything: the tree only contains the changes anyway.
      await this.expandAll([...this.changes.dirs]);
    }
    if (this.activePath) this.setActive(this.activePath);
  }

  /** Reloads the tree while keeping folders open (after the agent has run, for example). */
  async refresh(): Promise<void> {
    const open = [...this.nodes.values()].filter((node) => node.expanded).map((node) => node.entry.path);
    await this.load();
    await this.expandAll(open);
  }

  setChanges(changes: ChangeIndex): void {
    this.changes = changes;
    if (this.onlyChanged) {
      void this.refresh();
    } else {
      for (const node of this.nodes.values()) this.decorate(node);
    }
  }

  /** Risk of every file (churn × complexity): a score on each file of the tree. */
  setRisk(risk: RiskIndex): void {
    this.risk = risk;
    for (const node of this.nodes.values()) this.decorate(node);
  }

  async setOnlyChanged(value: boolean): Promise<void> {
    this.onlyChanged = value;
    await this.refresh();
  }

  /** Expands a file's parent folders, then highlights it. */
  async reveal(path: string): Promise<void> {
    const segments = path.split("/");
    for (let depth = 1; depth < segments.length; depth++) {
      const node = this.nodes.get(segments.slice(0, depth).join("/"));
      if (!node) break;
      await this.expand(node);
    }
    this.setActive(path);
    this.nodes.get(path)?.row.scrollIntoView({ block: "nearest" });
  }

  setActive(path: string | null): void {
    if (this.activePath) this.nodes.get(this.activePath)?.row.classList.remove("active");
    this.activePath = path;
    if (path) this.nodes.get(path)?.row.classList.add("active");
  }

  private async expandAll(paths: string[]): Promise<void> {
    for (const path of [...paths].sort((a, b) => a.split("/").length - b.split("/").length)) {
      const node = this.nodes.get(path);
      if (node) await this.expand(node);
    }
  }

  private async fill(container: HTMLElement, path: string, depth: number): Promise<void> {
    let entries: Entry[];
    try {
      entries = await api.listDir(path);
    } catch (error) {
      container.append(h("div", { class: "tree-error" }, String(error)));
      return;
    }
    if (this.onlyChanged) {
      entries = entries.filter((entry) =>
        entry.isDir ? this.changes.dirs.has(entry.path) : this.changes.byPath.has(entry.path),
      );
    }
    if (entries.length === 0 && depth > 0) {
      container.append(h("div", { class: "tree-empty", style: `padding-left:${12 + depth * 14}px` }, t.empty));
    }
    for (const entry of entries) {
      container.append(this.createNode(entry, depth));
    }
  }

  private createNode(entry: Entry, depth: number): HTMLElement {
    const row = h("button", {
      class: `tree-row ${entry.isDir ? "dir" : "file"}`,
      role: "treeitem",
      title: entry.path,
      style: `padding-left:${8 + depth * 14}px`,
    });
    const icon = h("span", { class: "tree-chevron" });
    icon.innerHTML = entry.isDir ? chevron(false) : "";
    row.append(icon, h("span", { class: "tree-name" }, entry.name));
    if (entry.isDir) row.setAttribute("aria-expanded", "false");

    const node: TreeNode = { entry, row, depth, expanded: false };
    this.nodes.set(entry.path, node);
    this.decorate(node);

    const wrapper = h("div", { class: "tree-node" }, row);
    if (entry.isDir) {
      node.children = h("div", { class: "tree-children", role: "group", hidden: true });
      wrapper.append(node.children);
      row.addEventListener("click", () => (node.expanded ? this.collapse(node) : this.expand(node)));
    } else {
      row.addEventListener("click", () => this.onOpenFile(entry.path));
    }
    if (entry.path === this.activePath) row.classList.add("active");
    return wrapper;
  }

  /** Git status and risk score on a file, a dot on a folder that contains changes. */
  private decorate(node: TreeNode): void {
    for (const mark of node.row.querySelectorAll(".tree-mark")) mark.remove();
    node.row.classList.remove("changed", "changed-added", "changed-modified", "changed-deleted", "changed-renamed");
    const { entry } = node;
    if (entry.isDir) {
      if (this.changes.dirs.has(entry.path)) {
        node.row.append(h("span", { class: "tree-mark tree-dot", title: t.containsChanged }));
      }
      return;
    }
    const change = this.changes.get(entry.path);
    if (change) {
      node.row.classList.add("changed", `changed-${change.status}`);
      node.row.append(
        h(
          "span",
          { class: `tree-mark status-text status-${change.status}`, title: STATUS_LABEL[change.status] },
          STATUS_LETTER[change.status],
        ),
      );
    }
    // A weak score on every file would drown the explorer: only ≥ 33 speaks.
    const risk = this.risk.percent(entry.path);
    const level = this.risk.level(risk);
    if (risk !== null && level) {
      node.row.append(
        h("span", { class: `tree-mark tree-risk risk-pill risk-${level}`, title: t.riskTitle(risk) }, String(risk)),
      );
    }
  }

  private async expand(node: TreeNode): Promise<void> {
    if (!node.children) return;
    if (!node.loading) {
      node.loading = this.fill(node.children, node.entry.path, node.depth + 1);
    }
    await node.loading;
    node.expanded = true;
    node.children.hidden = false;
    node.row.setAttribute("aria-expanded", "true");
    node.row.querySelector(".tree-chevron")!.innerHTML = chevron(true);
  }

  private collapse(node: TreeNode): void {
    if (!node.children) return;
    node.expanded = false;
    node.children.hidden = true;
    node.row.setAttribute("aria-expanded", "false");
    node.row.querySelector(".tree-chevron")!.innerHTML = chevron(false);
  }
}
