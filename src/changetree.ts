import type { FileChange } from "./api";
import { basename, chevron, h } from "./dom";

interface DirNode {
  path: string;
  name: string;
  dirs: Map<string, DirNode>;
  /** Chemins complets des fichiers directement dans ce dossier. */
  files: string[];
  /** Fichiers du sous-arbre, sur le disque ou supprimés par la branche. */
  total: number;
  /** Fichiers du sous-arbre ajoutés par la branche : tous ajoutés, c'est un dossier nouveau. */
  added: number;
  uncommitted: boolean;
  /** Changements du sous-arbre retenus par le filtre. */
  shown: number;
}

/** Dessine une ligne de fichier modifié ; `prefix` porte les dossiers repliés dans son nom. */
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
 * Vue « Arbo » du panneau Changements : l'arbre réel du projet réduit aux chemins qui mènent à un changement.
 * Chaque dossier dit combien de ses fichiers ont bougé, et les fichiers intacts restent repliés à côté.
 */
export class ChangeTree {
  /** Dossiers modifiés refermés (ouverts par défaut). */
  private readonly collapsed = new Set<string>();
  /** Dossiers dont on a déplié les voisins intacts. */
  private readonly openNeighbours = new Set<string>();
  /** Dossiers intacts ouverts parmi les voisins. */
  private readonly openIntact = new Set<string>();

  private root = dirNode("");
  private changes = new Map<string, FileChange>();
  private onlyUncommitted = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly changeRow: ChangeRow,
    private readonly onOpen: (path: string) => void,
  ) {}

  render(paths: string[], changes: FileChange[], onlyUncommitted: boolean): void {
    this.onlyUncommitted = onlyUncommitted;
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

  private intactDirs(node: DirNode): DirNode[] {
    return [...node.dirs.values()].filter((dir) => dir.shown === 0).sort(byName);
  }

  private intactFiles(node: DirNode): string[] {
    return node.files.filter((path) => !this.changes.has(path));
  }

  /** Avec le filtre « Non commité », on ne regarde que le travail en cours : pas de voisins. */
  private hasNeighbours(node: DirNode): boolean {
    return !this.onlyUncommitted && (this.intactDirs(node).length > 0 || this.intactFiles(node).length > 0);
  }

  private renderChildren(node: DirNode, depth: number, rows: HTMLElement[]): void {
    for (const dir of this.changedDirs(node)) this.renderChangedDir(dir, depth, rows);
    for (const change of this.shownFiles(node)) rows.push(this.changeRow(change, "", depth));
    if (this.hasNeighbours(node)) this.renderNeighbours(node, depth, rows);
  }

  private renderChangedDir(start: DirNode, depth: number, rows: HTMLElement[]): void {
    // Un dossier qui ne mène qu'à un seul enfant se replie dans le nom de cet enfant.
    const names = [start.name];
    let node = start;
    while (!this.hasNeighbours(node)) {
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
      node.uncommitted ? h("span", { class: "uncommitted-dot", title: "Contient du travail pas encore commité" }) : null,
      isNew ? h("span", { class: "new-dir-tag", title: "Dossier créé par la branche" }, "nouveau") : null,
      h(
        "span",
        { class: `dir-ratio${node.shown === node.total ? " full" : ""}`, title: `${node.shown} fichier(s) modifié(s) sur ${node.total}` },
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

  private renderNeighbours(node: DirNode, depth: number, rows: HTMLElement[]): void {
    const dirs = this.intactDirs(node);
    const files = this.intactFiles(node);
    if (!this.openNeighbours.has(node.path)) {
      const row = h("button", { class: "neighbours-row", style: `--depth: ${depth}` }, `+ ${neighboursLabel(dirs.length, files.length)}`);
      row.addEventListener("click", () => {
        this.openNeighbours.add(node.path);
        this.redraw();
      });
      rows.push(row);
      return;
    }
    for (const dir of dirs) this.renderIntactDir(dir, depth, rows);
    for (const path of files) rows.push(this.intactFileRow(path, depth));
  }

  private renderIntactDir(node: DirNode, depth: number, rows: HTMLElement[]): void {
    const open = this.openIntact.has(node.path);
    const row = h(
      "button",
      { class: "change-dir-row is-intact", style: `--depth: ${depth}`, title: node.path, "aria-expanded": String(open) },
      this.chevron(open),
      h("span", { class: "change-name" }, node.name),
      h("span", { class: "dir-ratio" }, String(node.total)),
    );
    row.addEventListener("click", () => {
      if (open) this.openIntact.delete(node.path);
      else this.openIntact.add(node.path);
      this.redraw();
    });
    rows.push(row);
    if (!open) return;
    for (const dir of [...node.dirs.values()].sort(byName)) this.renderIntactDir(dir, depth + 1, rows);
    for (const path of node.files) rows.push(this.intactFileRow(path, depth + 1));
  }

  private intactFileRow(path: string, depth: number): HTMLElement {
    const row = h(
      "button",
      { class: "change-row is-intact", style: `--depth: ${depth}`, title: path },
      h("span", { class: "change-name" }, basename(path)),
    );
    row.dataset.path = path;
    row.addEventListener("click", () => this.onOpen(path));
    return row;
  }

  private chevron(open: boolean): HTMLElement {
    const icon = h("span", { class: "tree-chevron" });
    icon.innerHTML = chevron(open);
    return icon;
  }
}

function neighboursLabel(dirs: number, files: number): string {
  const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? "s" : ""}`;
  const parts = [dirs ? plural(dirs, "dossier") : "", files ? plural(files, "fichier") : ""].filter(Boolean);
  return `${parts.join(" et ")} ${dirs + files > 1 ? "inchangés" : "inchangé"}`;
}
