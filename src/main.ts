import "./styles.css";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, type WorkspaceInfo } from "./api";
import { basename, formatSize, h, isMod, modKey, toast } from "./dom";
import { FileTree } from "./tree";
import { CodeViewer, type Location, type Tab } from "./viewer";
import { QuickOpen } from "./quickopen";
import { SearchPanel } from "./search";

const RECENT_KEY = "vigie.recent";
const SIDEBAR_KEY = "vigie.sidebarWidth";

// ---------------------------------------------------------------- mise en page

const icon = (path: string, size = 16) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;

const ICONS = {
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/>',
};

function withIcon<T extends HTMLElement>(element: T, svg: string): T {
  element.insertAdjacentHTML("afterbegin", svg);
  return element;
}

const logo = withIcon(h("div", { class: "logo" }, "Vigie"), icon(ICONS.eye, 20));
const workspaceLabel = h("div", { class: "workspace-label" });
const openFolderButton = withIcon(
  h("button", { class: "button", title: `Ouvrir un dossier (${modKey}O)` }, "Ouvrir un dossier"),
  icon(ICONS.folder, 14),
);
const quickOpenButton = h("button", { class: "button ghost", title: `Aller au fichier (${modKey}P)` }, `Aller au fichier  ${modKey}P`);
const readOnlyBadge = withIcon(h("div", { class: "badge" }, "Lecture seule"), icon(ICONS.lock, 12));

const filesTabButton = h("button", { class: "sidebar-tab active", "aria-pressed": "true" }, "Fichiers");
const searchTabButton = h("button", { class: "sidebar-tab", "aria-pressed": "false" }, "Recherche");
const refreshTreeButton = withIcon(
  h("button", { class: "icon-button", title: "Relire l'arborescence", "aria-label": "Relire l'arborescence" }),
  icon(ICONS.refresh, 14),
);
const treeContainer = h("div", { class: "tree" });
const filesPanel = h(
  "section",
  { class: "panel" },
  h("div", { class: "panel-header" }, h("span", {}, "Explorateur"), refreshTreeButton),
  treeContainer,
);
const searchContainer = h("section", { class: "panel search-panel", hidden: true });
const sidebar = h(
  "aside",
  { class: "sidebar" },
  h("nav", { class: "sidebar-tabs" }, filesTabButton, searchTabButton),
  filesPanel,
  searchContainer,
);
const resizer = h("div", { class: "resizer", role: "separator", "aria-orientation": "vertical", title: "Redimensionner" });

const tabBar = h("div", { class: "tabbar", role: "tablist" });
const breadcrumb = h("div", { class: "breadcrumb" });
const reloadFileButton = withIcon(
  h("button", { class: "icon-button", title: "Relire le fichier sur le disque", "aria-label": "Relire le fichier" }),
  icon(ICONS.refresh, 14),
);
const pathBar = h("div", { class: "pathbar", hidden: true }, breadcrumb, reloadFileButton);
const editorHost = h("div", { class: "editor-host", hidden: true });
const welcome = h("div", { class: "welcome" });
const statusLeft = h("div", { class: "status-left" });
const statusRight = h("div", { class: "status-right" });
const statusBar = h("footer", { class: "statusbar" }, statusLeft, statusRight);

const main = h("main", { class: "main" }, tabBar, pathBar, editorHost, welcome, statusBar);
const app = h(
  "div",
  { class: "app" },
  h("header", { class: "topbar" }, logo, workspaceLabel, openFolderButton, quickOpenButton, h("div", { class: "spacer" }), readOnlyBadge),
  h("div", { class: "body" }, sidebar, resizer, main),
);
document.querySelector("#app")!.append(app);

// ---------------------------------------------------------------- état

let workspace: WorkspaceInfo | null = null;
let filesPromise: Promise<string[]> | null = null;
let fileCount: number | null = null;

function getFiles(refresh = false): Promise<string[]> {
  if (!workspace) return Promise.resolve([]);
  if (!filesPromise || refresh) {
    filesPromise = api.listFiles(refresh).then(
      (files) => {
        fileCount = files.length;
        renderStatus(viewer.activePath ? currentTab : null);
        return files;
      },
      (error) => {
        filesPromise = null;
        toast(String(error));
        return [];
      },
    );
  }
  return filesPromise;
}

let currentTab: Tab | null = null;

const tree = new FileTree(treeContainer, (path) => openFile(path));
const viewer = new CodeViewer(tabBar, editorHost, {
  onActiveChange: (tab) => {
    currentTab = tab;
    renderActive(tab);
  },
  onSymbolClick: (word) => openSymbol(word),
});
const quickOpen = new QuickOpen(() => getFiles(), (path) => openFile(path));
const search = new SearchPanel(searchContainer, (path, location) => openFile(path, location));

// ---------------------------------------------------------------- actions

async function openFile(path: string, location?: Location): Promise<void> {
  try {
    await viewer.open(path, location);
  } catch (error) {
    toast(`Impossible d'ouvrir ${basename(path)} : ${error}`);
  }
}

async function openWorkspace(path: string): Promise<boolean> {
  try {
    workspace = await api.openWorkspace(path);
  } catch (error) {
    toast(String(error));
    return false;
  }
  rememberRecent(workspace);
  filesPromise = null;
  fileCount = null;
  workspaceLabel.replaceChildren(
    h("span", { class: "workspace-name" }, workspace.name),
    h("span", { class: "workspace-root" }, workspace.root),
  );
  document.title = `${workspace.name} — Vigie`;
  viewer.closeAll();
  search.clear();
  await tree.load();
  void getFiles(); // indexe en arrière-plan pour ⌘P
  return true;
}

async function chooseFolder(): Promise<void> {
  const selected = await openDialog({ directory: true, multiple: false, title: "Choisir le dossier à observer" });
  if (typeof selected === "string") await openWorkspace(selected);
}

/** ⌘+clic sur un mot : on cherche un fichier du même nom, en départageant avec le namespace. */
async function openSymbol(word: string): Promise<void> {
  if (word.startsWith("$")) {
    toast(`${word} est une variable : rien à ouvrir.`);
    return;
  }
  const segments = word.split("\\").filter(Boolean);
  const name = segments[segments.length - 1];
  const files = await getFiles();
  const candidates = files.filter((file) => {
    const fileName = basename(file);
    const dot = fileName.indexOf(".");
    return (dot === -1 ? fileName : fileName.slice(0, dot)) === name;
  });
  if (candidates.length === 0) {
    toast(`Aucun fichier nommé « ${name} ».`);
    return;
  }
  const namespace = segments.slice(0, -1).map((segment) => segment.toLowerCase());
  const ranked = candidates
    .map((path) => {
      const parts = path.toLowerCase().split("/");
      const score = namespace.filter((segment) => parts.includes(segment)).length + (path.endsWith(".php") ? 0.5 : 0);
      return { path, score };
    })
    .sort((a, b) => b.score - a.score);

  if (ranked.length === 1 || ranked[0].score > ranked[1].score) {
    await openFile(ranked[0].path);
  } else {
    await quickOpen.open(name);
  }
}

function showPanel(panel: "files" | "search"): void {
  const isSearch = panel === "search";
  filesPanel.hidden = isSearch;
  searchContainer.hidden = !isSearch;
  filesTabButton.classList.toggle("active", !isSearch);
  searchTabButton.classList.toggle("active", isSearch);
  filesTabButton.setAttribute("aria-pressed", String(!isSearch));
  searchTabButton.setAttribute("aria-pressed", String(isSearch));
}

// ---------------------------------------------------------------- rendu

function renderActive(tab: Tab | null): void {
  const hasTab = tab !== null;
  editorHost.hidden = !hasTab;
  pathBar.hidden = !hasTab;
  welcome.hidden = hasTab;
  if (tab) {
    const parts = tab.path.split("/");
    breadcrumb.replaceChildren(
      ...parts.flatMap((part, index) => [
        index > 0 ? h("span", { class: "breadcrumb-separator" }, "›") : null,
        h("span", { class: index === parts.length - 1 ? "breadcrumb-current" : "" }, part),
      ]).filter((node): node is HTMLSpanElement => node !== null),
    );
    void tree.reveal(tab.path);
  } else {
    tree.setActive(null);
    renderWelcome();
  }
  renderStatus(tab);
}

function renderStatus(tab: Tab | null): void {
  statusLeft.replaceChildren(
    ...(tab
      ? [
          h("span", {}, tab.language),
          tab.state ? h("span", {}, `${tab.state.doc.lines} lignes`) : null,
          h("span", {}, formatSize(tab.size)),
        ].filter((node): node is HTMLSpanElement => node !== null)
      : []),
  );
  statusRight.replaceChildren(
    ...(fileCount !== null ? [h("span", {}, `${fileCount.toLocaleString("fr-FR")} fichiers`)] : []),
    h("span", { class: "status-readonly" }, "Lecture seule : les changements passent par l'agent"),
  );
}

function renderWelcome(): void {
  if (!workspace) {
    const recent = loadRecent();
    const openButton = withIcon(h("button", { class: "button primary" }, "Ouvrir un dossier"), icon(ICONS.folder, 16));
    openButton.addEventListener("click", () => void chooseFolder());
    welcome.replaceChildren(
      h(
        "div",
        { class: "welcome-inner" },
        withIcon(h("div", { class: "welcome-logo" }), icon(ICONS.eye, 44)),
        h("h1", {}, "Vigie"),
        h("p", { class: "welcome-tagline" }, "Observer le code, pas l'éditer."),
        openButton,
        recent.length > 0
          ? h(
              "div",
              { class: "recent" },
              h("h2", {}, "Récents"),
              ...recent.map((item) => {
                const button = h(
                  "button",
                  { class: "recent-item", title: item.root },
                  h("span", { class: "recent-name" }, item.name),
                  h("span", { class: "recent-root" }, item.root),
                );
                button.addEventListener("click", () => void openWorkspace(item.root));
                return button;
              }),
            )
          : null,
      ),
    );
    return;
  }
  const shortcut = (keys: string, label: string) =>
    h("div", { class: "shortcut" }, h("kbd", {}, keys), h("span", {}, label));
  welcome.replaceChildren(
    h(
      "div",
      { class: "welcome-inner" },
      h("h1", {}, workspace.name),
      h("p", { class: "welcome-tagline" }, "Choisissez un fichier à gauche, ou :"),
      h(
        "div",
        { class: "shortcuts" },
        shortcut(`${modKey}P`, "Aller au fichier"),
        shortcut(`${modKey}⇧F`, "Rechercher dans tout le code"),
        shortcut(`${modKey}F`, "Chercher dans le fichier ouvert"),
        shortcut(`${modKey}clic`, "Ouvrir la classe sous le curseur"),
        shortcut(`${modKey}⌥G`, "Aller à une ligne"),
      ),
    ),
  );
}

// ---------------------------------------------------------------- récents

interface Recent {
  name: string;
  root: string;
}

function loadRecent(): Recent[] {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(value) ? value.slice(0, 6) : [];
  } catch {
    return [];
  }
}

function rememberRecent(info: WorkspaceInfo): void {
  const recent = [info, ...loadRecent().filter((item) => item.root !== info.root)].slice(0, 6);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent.map(({ name, root }) => ({ name, root }))));
  } catch {
    // stockage indisponible : pas grave, on perd juste la liste des récents
  }
}

// ---------------------------------------------------------------- événements

openFolderButton.addEventListener("click", () => void chooseFolder());
quickOpenButton.addEventListener("click", () => void (workspace && quickOpen.open()));
filesTabButton.addEventListener("click", () => showPanel("files"));
searchTabButton.addEventListener("click", () => {
  showPanel("search");
  search.focus();
});
refreshTreeButton.addEventListener("click", () => {
  void tree.refresh();
  void getFiles(true);
});
reloadFileButton.addEventListener("click", () => void viewer.reload());

window.addEventListener("keydown", (event) => {
  if (event.key === "Meta" || event.key === "Control") document.body.classList.add("mod-held");
  if (!isMod(event)) return;
  const key = event.key.toLowerCase();
  // Un autre raccourci ferme la palette ⌘P si elle est ouverte.
  if (quickOpen.isOpen && key !== "p" && ["f", "o", "b"].includes(key)) quickOpen.close();
  if (key === "p" && !event.shiftKey) {
    event.preventDefault();
    if (workspace) void quickOpen.open();
  } else if (key === "f" && event.shiftKey) {
    event.preventDefault();
    if (!workspace) return;
    showPanel("search");
    search.focus(window.getSelection()?.toString().split("\n")[0] || undefined);
  } else if (key === "o" && !event.shiftKey) {
    event.preventDefault();
    void chooseFolder();
  } else if (key === "b" && !event.shiftKey) {
    event.preventDefault();
    sidebar.hidden = !sidebar.hidden;
    resizer.hidden = sidebar.hidden;
  }
});
window.addEventListener("keyup", (event) => {
  if (event.key === "Meta" || event.key === "Control") document.body.classList.remove("mod-held");
});
window.addEventListener("blur", () => document.body.classList.remove("mod-held"));

// Largeur de la barre latérale, glissable et mémorisée.
const savedWidth = Number(localStorage.getItem(SIDEBAR_KEY));
if (savedWidth) app.style.setProperty("--sidebar-width", `${savedWidth}px`);
resizer.addEventListener("pointerdown", (event) => {
  resizer.setPointerCapture(event.pointerId);
  document.body.classList.add("resizing");
  const move = (moveEvent: PointerEvent) => {
    const width = Math.max(180, Math.min(600, moveEvent.clientX));
    app.style.setProperty("--sidebar-width", `${width}px`);
  };
  const up = () => {
    document.body.classList.remove("resizing");
    resizer.removeEventListener("pointermove", move);
    resizer.removeEventListener("pointerup", up);
    localStorage.setItem(SIDEBAR_KEY, String(parseInt(app.style.getPropertyValue("--sidebar-width")) || 280));
  };
  resizer.addEventListener("pointermove", move);
  resizer.addEventListener("pointerup", up);
});

// ---------------------------------------------------------------- démarrage

renderActive(null);
void (async () => {
  // Priorité au dossier passé en ligne de commande (`vigie .`), sinon le dernier ouvert.
  const launch = await api.launchArgs().catch(() => ({ workspace: null, file: null }));
  const target = launch.workspace ?? loadRecent()[0]?.root;
  if (!target) return;
  const opened = await openWorkspace(target);
  if (!opened) {
    renderWelcome();
  } else if (launch.workspace && launch.file) {
    await openFile(launch.file);
  }
})();
