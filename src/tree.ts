import { api, type Entry } from "./api";
import { h } from "./dom";

interface TreeNode {
  entry: Entry;
  row: HTMLButtonElement;
  children?: HTMLElement;
  expanded: boolean;
  loading?: Promise<void>;
}

const chevron = (open: boolean) =>
  `<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="${open ? "M6 9l6 6 6-6" : "M9 6l6 6-6 6"}"/></svg>`;

/** Arborescence chargée au fil de l'eau : un dossier n'est lu que quand on l'ouvre. */
export class FileTree {
  private nodes = new Map<string, TreeNode>();
  private activePath: string | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly onOpenFile: (path: string) => void,
  ) {}

  async load(): Promise<void> {
    this.nodes.clear();
    this.activePath = null;
    this.container.replaceChildren();
    const list = h("div", { role: "tree", "aria-label": "Fichiers" });
    this.container.append(list);
    await this.fill(list, "", 0);
  }

  /** Recharge l'arbre en gardant les dossiers ouverts (après un passage de l'agent, par exemple). */
  async refresh(): Promise<void> {
    const open = [...this.nodes.values()].filter((node) => node.expanded).map((node) => node.entry.path);
    const active = this.activePath;
    await this.load();
    for (const path of open.sort((a, b) => a.split("/").length - b.split("/").length)) {
      const node = this.nodes.get(path);
      if (node) await this.expand(node);
    }
    if (active) this.setActive(active);
  }

  /** Déplie les dossiers parents d'un fichier puis le met en évidence. */
  async reveal(path: string): Promise<void> {
    const segments = path.split("/");
    for (let depth = 1; depth < segments.length; depth++) {
      const node = this.nodes.get(segments.slice(0, depth).join("/"));
      if (!node) return;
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

  private async fill(container: HTMLElement, path: string, depth: number): Promise<void> {
    let entries: Entry[];
    try {
      entries = await api.listDir(path);
    } catch (error) {
      container.append(h("div", { class: "tree-error" }, String(error)));
      return;
    }
    if (entries.length === 0 && depth > 0) {
      container.append(h("div", { class: "tree-empty", style: `padding-left:${12 + depth * 14}px` }, "Vide"));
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

    const node: TreeNode = { entry, row, expanded: false };
    this.nodes.set(entry.path, node);

    const wrapper = h("div", { class: "tree-node" }, row);
    if (entry.isDir) {
      node.children = h("div", { class: "tree-children", role: "group", hidden: true });
      wrapper.append(node.children);
      row.addEventListener("click", () => (node.expanded ? this.collapse(node) : this.expand(node)));
    } else {
      row.addEventListener("click", () => this.onOpenFile(entry.path));
    }
    if (entry.path === this.activePath) row.classList.add("active");
    // stocke la profondeur pour les enfants
    row.dataset.depth = String(depth);
    return wrapper;
  }

  private async expand(node: TreeNode): Promise<void> {
    if (!node.children) return;
    if (!node.loading) {
      node.loading = this.fill(node.children, node.entry.path, Number(node.row.dataset.depth) + 1);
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
