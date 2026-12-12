import type { FileChange } from "./api";
import { basename, chevron, h } from "./dom";
import { t } from "./i18n";

interface DirNode {
  path: string;
  name: string;
  dirs: Map<string, DirNode>;
  /** Full paths of the files directly in this folder. */
  files: string[];
  /** Files in the subtree, on disk or deleted by the branch. */
  total: number;
  /** Files in the subtree added by the branch: if all of them were added, it's a new folder. */
  added: number;
  uncommitted: boolean;
  /** Changes in the subtree kept by the filter. */
  shown: number;
}

/** Draws a changed-file row; `prefix` carries the folders collapsed into its name. */
export type ChangeRow = (change: FileChange, prefix: string, depth: number) => HTMLElement;

function dirNode(path: string): DirNode {
  return { path, name: basename(path), dirs: new Map(), files: [], total: 0, added: 0, uncommitted: false, shown: 0 };
}

function buildTree(paths: string[], changes: Map<string, FileChange>, isShown: (change: FileChange) => boolean): DirNode {
  const root = dirNode("");
  for (const path of new Set([...paths, ...changes.keys()])) {
    const change = changes.get(path);
    const parts = path.split("/");
    let node = root;
    const visit = (dir: DirNode) => {
      dir.total++;
      if (change?.status === "added") dir.added++;
      if (change?.uncommitted) dir.uncommitted = true;
      if (change && isShown(change)) dir.shown++;
    };
    visit(node);
    for (const part of parts.slice(0, -1)) {
      const childPath = node.path ? `${node.path}/${part}` : part;
      let child = node.dirs.get(part);
      if (!child) node.dirs.set(part, (child = dirNode(childPath)));
      node = child;
      visit(node);
    }
    node.files.push(path);
  }
  return root;
}

const byName = (a: DirNode, b: DirNode) => a.name.localeCompare(b.name);

/**
 * "Tree" view of the Changes panel: the project's real tree, reduced to the paths that lead to a change.
 * Each folder tells how many of its files moved.
 */
export class ChangeTree {
  /** Changed folders that were closed (open by default). */
  private readonly collapsed = new Set<string>();

  private root = dirNode("");
  private changes = new Map<string, FileChange>();
  private onlyUncommitted = false;
  /** Dot on folders holding uncommitted work: only when the list mixes both states. */
  private showUncommittedDot = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly changeRow: ChangeRow,
  ) {}

  render(paths: string[], changes: FileChange[], onlyUncommitted: boolean, showUncommittedDot = false): void {
    this.onlyUncommitted = onlyUncommitted;
    this.showUncommittedDot = showUncommittedDot;
    this.changes = new Map(changes.map((change) => [change.path, change]));
    this.root = buildTree(paths, this.changes, (change) => this.isShown(change));
    this.redraw();
  }

  private redraw(): void {
    const rows: HTMLElement[] = [];
    this.renderChildren(this.root, 0, rows);
    this.container.replaceChildren(...rows);
  }

  private shownFiles(node: DirNode): FileChange[] {
    return node.files
      .map((path) => this.changes.get(path))
      .filter((change): change is FileChange => change !== undefined && this.isShown(change));
  }

  private isShown(change: FileChange): boolean {
    return !this.onlyUncommitted || change.uncommitted;
  }

  private changedDirs(node: DirNode): DirNode[] {
    return [...node.dirs.values()].filter((dir) => dir.shown > 0).sort(byName);
  }

  private renderChildren(node: DirNode, depth: number, rows: HTMLElement[]): void {
    for (const dir of this.changedDirs(node)) this.renderChangedDir(dir, depth, rows);
    for (const change of this.shownFiles(node)) rows.push(this.changeRow(change, "", depth));
  }

  private renderChangedDir(start: DirNode, depth: number, rows: HTMLElement[]): void {
    // A folder that leads to a single child collapses into that child's name.
    const names = [start.name];
    let node = start;
    while (true) {
      const dirs = this.changedDirs(node);
      const files = this.shownFiles(node);
      if (dirs.length === 1 && files.length === 0) {
        node = dirs[0];
        names.push(node.name);
        continue;
      }
      if (dirs.length === 0 && files.length === 1) {
        rows.push(this.changeRow(files[0], `${names.join("/")}/`, depth));
        return;
      }
      break;
    }

    const open = !this.collapsed.has(node.path);
    const isNew = node.added === node.total;
    const ratio = Math.max(4, Math.round((node.shown / node.total) * 100));
    const row = h(
      "button",
      { class: "change-dir-row", style: `--depth: ${depth}`, title: node.path, "aria-expanded": String(open) },
      this.chevron(open),
      h("span", { class: "change-name" }, names.join("/")),
      this.showUncommittedDot && node.uncommitted ? h("span", { class: "uncommitted-dot", title: t.containsUncommitted }) : null,
      isNew ? h("span", { class: "new-dir-tag", title: t.newDirTitle }, t.newDir) : null,
      h(
        "span",
        { class: `dir-ratio${node.shown === node.total ? " full" : ""}`, title: t.dirRatio(node.shown, node.total) },
        `${node.shown}/${node.total}`,
        h("span", { class: "dir-ratio-bar" }, h("i", { style: `width: ${ratio}%` })),
      ),
    );
    row.addEventListener("click", () => {
      if (open) this.collapsed.add(node.path);
      else this.collapsed.delete(node.path);
      this.redraw();
    });
    rows.push(row);
    if (open) this.renderChildren(node, depth + 1, rows);
  }

  private chevron(open: boolean): HTMLElement {
    const icon = h("span", { class: "tree-chevron" });
    icon.innerHTML = chevron(open);
    return icon;
  }
}
