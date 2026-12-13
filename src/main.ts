import "./styles.css";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, type DependencyChange, type RiskScore, type WorkspaceInfo } from "./api";
import { ChangeIndex, ChangesPanel, RiskIndex, STATUS_LABEL, lineStats, statusBadge } from "./changes";
import { append, basename, formatSize, h, isMod, modKey, toast } from "./dom";
import { analyzeContracts, surfaceMarks, type ContractAnalysis } from "./declarations";
import { StatsView } from "./stats";
import { SurfaceView } from "./surface";
import { FileTree } from "./tree";
import { CodeViewer, type Location, type Tab } from "./viewer";
import { QuickOpen } from "./quickopen";
import { SearchPanel } from "./search";
import { formatNumber, language, saveLanguage, t, type Language } from "./i18n";

const RECENT_KEY = "vigie.recent";
const SIDEBAR_KEY = "vigie.sidebarWidth";
const THEME_KEY = "vigie.theme";
const ORIGINAL_KEY = "vigie.showOriginal";
const SURFACE_DETAILS_KEY = "vigie.surfaceDetails";
const BASE_KEY = (root: string) => `vigie.base:${root}`;

// ---------------------------------------------------------------- layout

const icon = (path: string, size = 16) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;

const ICONS = {
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4-2v-4z"/>',
  up: '<path d="M18 15l-6-6-6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  diff: '<path d="M12 3v18"/><path d="M5 8h4M7 6v4"/><path d="M15 8h4"/><path d="M5 16h4"/><path d="M15 16h4M17 14v4"/>',
  branch: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7M18 10.5c0 4-6 3-11 6"/>',
  chart: '<path d="M3 3v18h18"/><path d="M8 17v-5"/><path d="M13 17v-9"/><path d="M18 17V5"/>',
};

function withIcon<T extends HTMLElement>(element: T, svg: string): T {
  element.insertAdjacentHTML("afterbegin", svg);
  return element;
}

const logo = withIcon(h("div", { class: "logo" }, "Vigie"), icon(ICONS.eye, 20));
const workspaceLabel = h("div", { class: "workspace-label" });
const openFolderButton = withIcon(
  h("button", { class: "button", title: `${t.openFolder} (${modKey}O)` }, t.openFolder),
  icon(ICONS.folder, 14),
);
const quickOpenButton = h("button", { class: "button ghost", title: `${t.goToFile} (${modKey}P)` }, `${t.goToFile}  ${modKey}P`);
const statsButton = withIcon(
  h("button", { class: "button ghost", title: t.statsTitle, "aria-pressed": "false" }, t.statsTab),
  icon(ICONS.chart, 14),
);
const readOnlyBadge = withIcon(h("div", { class: "badge" }, t.readOnly), icon(ICONS.lock, 12));
const settingsButton = withIcon(
  h("button", { class: "icon-button", title: t.settings, "aria-label": t.settings, "aria-haspopup": "menu", "aria-expanded": "false" }),
  icon(ICONS.settings, 16),
);
const themeButtons = {
  dark: h("button", { class: "settings-option", role: "menuitemradio" }, t.dark),
  light: h("button", { class: "settings-option", role: "menuitemradio" }, t.light),
};
// Each language is named in its own language, so it can be found whichever one is shown.
const languageButtons: Record<Language, HTMLButtonElement> = {
  en: h("button", { class: "settings-option", role: "menuitemradio", lang: "en" }, "English"),
  fr: h("button", { class: "settings-option", role: "menuitemradio", lang: "fr" }, "Français"),
};
const surfaceDetailsButton = h(
  "button",
  { class: "settings-option", role: "menuitemcheckbox" },
  t.surfaceDetailsOption,
);
const settingsMenu = h(
  "div",
  { class: "settings-menu", role: "menu", hidden: true },
  h("div", { class: "settings-label" }, t.theme),
  themeButtons.dark,
  themeButtons.light,
  h("div", { class: "settings-label" }, t.languageLabel),
  languageButtons.en,
  languageButtons.fr,
  h("div", { class: "settings-label" }, t.surfaceSection),
  surfaceDetailsButton,
);
const settings = h("div", { class: "settings" }, settingsButton, settingsMenu);

const changesCount = h("span", { class: "tab-count", hidden: true });
const changesTabButton = h("button", { class: "sidebar-tab", "aria-pressed": "false" }, t.changesTab, changesCount);
const filesTabButton = h("button", { class: "sidebar-tab active", "aria-pressed": "true" }, t.filesTab);
const searchTabButton = h("button", { class: "sidebar-tab", "aria-pressed": "false" }, t.searchTab);
const onlyChangedButton = withIcon(
  h("button", {
    class: "icon-button toggle",
    title: t.onlyChangedTitle,
    "aria-label": t.onlyChangedLabel,
    "aria-pressed": "false",
  }),
  icon(ICONS.filter, 14),
);
const refreshTreeButton = withIcon(
  h("button", { class: "icon-button", title: t.reloadTree, "aria-label": t.reloadTree }),
  icon(ICONS.refresh, 14),
);
const treeContainer = h("div", { class: "tree" });
const filesPanel = h(
  "section",
  { class: "panel" },
  h("div", { class: "panel-header" }, h("span", {}, t.explorer), h("div", { class: "panel-actions" }, onlyChangedButton, refreshTreeButton)),
  treeContainer,
);
const changesContainer = h("section", { class: "panel changes-panel", hidden: true });
const searchContainer = h("section", { class: "panel search-panel", hidden: true });
const sidebar = h(
  "aside",
  { class: "sidebar" },
  h("nav", { class: "sidebar-tabs" }, changesTabButton, filesTabButton, searchTabButton),
  changesContainer,
  filesPanel,
  searchContainer,
);
const resizer = h("div", { class: "resizer", role: "separator", "aria-orientation": "vertical", title: t.resize });

const tabBar = h("div", { class: "tabbar", role: "tablist" });
// The branch tab lives beside the file tabs but outside the viewer's tab bar,
// which the viewer rebuilds as it pleases.
const branchTabLabel = h("span", { class: "branch-tab-label" });
const branchTabCount = h("span", { class: "tab-count", hidden: true });
const branchTabButton = withIcon(
  h(
    "button",
    { class: "branch-tab", hidden: true, title: t.surfaceTabTitle, "aria-pressed": "false" },
    branchTabLabel,
    branchTabCount,
  ),
  icon(ICONS.branch, 13),
);
const tabsRow = h("div", { class: "tabs-row" }, branchTabButton, tabBar);
const breadcrumb = h("div", { class: "breadcrumb" });
const reloadFileButton = withIcon(
  h("button", { class: "icon-button", title: t.reloadFileTitle, "aria-label": t.reloadFileLabel }),
  icon(ICONS.refresh, 14),
);
const changeInfo = h("div", { class: "change-info" });
const previousChangeButton = withIcon(
  h("button", { class: "icon-button", title: `${t.previousChange} (⌥↑)`, "aria-label": t.previousChange }),
  icon(ICONS.up, 14),
);
const nextChangeButton = withIcon(
  h("button", { class: "icon-button", title: `${t.nextChange} (⌥↓)`, "aria-label": t.nextChange }),
  icon(ICONS.down, 14),
);
const diffToggle = withIcon(
  h("button", { class: "diff-toggle", title: t.originalCodeTitle, "aria-pressed": "false", hidden: true }, t.originalCode),
  icon(ICONS.diff, 14),
);
const changePosition = h("span", { class: "change-position" });
const changeNav = h("div", { class: "change-nav", hidden: true }, changePosition, previousChangeButton, nextChangeButton);
const pathBar = h(
  "div",
  { class: "pathbar", hidden: true },
  breadcrumb,
  h("div", { class: "pathbar-right" }, changeInfo, diffToggle, changeNav, reloadFileButton),
);
const editorHost = h("div", { class: "editor-host", hidden: true });
const statsHost = h("div", { class: "stats-view", hidden: true });
const surfaceHost = h("div", { class: "surface-view", hidden: true });
const welcome = h("div", { class: "welcome" });
const statusLeft = h("div", { class: "status-left" });
const statusRight = h("div", { class: "status-right" });
const statusBar = h("footer", { class: "statusbar" }, statusLeft, statusRight);

const main = h("main", { class: "main" }, tabsRow, pathBar, editorHost, statsHost, surfaceHost, welcome, statusBar);
const app = h(
  "div",
  { class: "app" },
  h("header", { class: "topbar" }, logo, workspaceLabel, openFolderButton, quickOpenButton, statsButton, h("div", { class: "spacer" }), readOnlyBadge, settings),
  h("div", { class: "body" }, sidebar, resizer, main),
);
document.querySelector("#app")!.append(app);

// ---------------------------------------------------------------- state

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
let changes = new ChangeIndex(null);
/** Raw scores for the Statistics view; RiskIndex serves the lists and the tree. */
let riskScores: RiskScore[] = [];
let statsOpen = false;
let surfaceOpen = false;
/** null while the manifests are being read. */
let surfaceDependencies: DependencyChange[] | null = null;
let surfaceError: string | undefined;
/** null while the changed files' declarations are being read. */
let surfaceContracts: ContractAnalysis | null = null;
let surfaceContractsError: string | undefined;
/** Incoming coupling per file, once the risk scores arrived. */
let surfaceDependents: Map<string, number> | null = null;
/** The scores behind the surface's bulletin; null while they compute. */
let surfaceScores: RiskScore[] | null = null;
/** The settings flag: contracts and dependencies under the bulletin (off by default). */
let surfaceDetails = ((): boolean => {
  try {
    return localStorage.getItem(SURFACE_DETAILS_KEY) === "true";
  } catch {
    return false;
  }
})();

const tree = new FileTree(treeContainer, (path) => openFile(path));
const viewer = new CodeViewer(tabBar, editorHost, {
  onActiveChange: (tab) => {
    currentTab = tab;
    renderActive(tab);
  },
  getChange: (path) => changes.get(path),
  onCursorMove: () => renderChangeNav(),
  onSymbolClick: (word) => openSymbol(word),
});
const quickOpen = new QuickOpen(() => getFiles(), (path) => changes.get(path), (path) => openFile(path));
const search = new SearchPanel(
  searchContainer,
  (path, location) => openFile(path, location),
  () => (changes.data?.isRepo ? changes.existingPaths() : null),
);
const statsView = new StatsView(statsHost, {
  onOpen: (path) => void openFile(path),
  onClose: () => closeStats(),
});
const surfaceView = new SurfaceView(surfaceHost, {
  onOpen: (path, line) => void openFile(path, line === undefined ? undefined : { line }),
  onClose: () => closeSurface(),
  onNumbers: () => openStats(),
});
const changesPanel = new ChangesPanel(changesContainer, {
  onOpen: (path) => openFile(path),
  onBaseChange: (base) => {
    if (workspace) localStorage.setItem(BASE_KEY(workspace.root), base);
    void refreshChanges(base);
  },
  onRefresh: () => void refreshChanges(),
  getFiles: () => getFiles(),
});

// ---------------------------------------------------------------- actions

async function openFile(path: string, location?: Location): Promise<void> {
  try {
    await viewer.open(path, location);
  } catch (error) {
    toast(t.cannotOpen(basename(path), error));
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
  if (surfaceOpen) closeSurface();
  search.clear();
  changes = new ChangeIndex(null);
  changesPanel.render(changes);
  await tree.load();
  void getFiles(); // indexes in the background for ⌘P
  await loadChanges();
  // In a repository with changes, we start with them: that's what we came to watch.
  showPanel(changes.size > 0 ? "changes" : "files");
  if (!currentTab) renderWelcome();
  return true;
}

/** Reads the branch's Git changes and updates everything that shows them. */
async function loadChanges(base?: string): Promise<void> {
  if (!workspace) return;
  const root = workspace.root;
  const requested = base ?? localStorage.getItem(BASE_KEY(root));
  try {
    const data = await api.gitChanges(requested);
    if (workspace?.root !== root) return; // another folder was opened in the meantime
    changes = new ChangeIndex(data);
  } catch (error) {
    changes = new ChangeIndex(null);
    toast(t.gitError(error));
  }
  changesPanel.render(changes);
  changesPanel.setActive(currentTab?.path ?? null);
  tree.setChanges(changes);
  changesCount.hidden = changes.size === 0;
  changesCount.textContent = String(changes.size);
  renderBranch();
  renderStatus(currentTab);
  void loadReview();
  void loadRisk();
  void loadSurface();
}

/** Discards a review that finishes after a newer one started (or another folder opened). */
let reviewToken = 0;

/** Asks ast-metrics what the branch did to the code's quality, in the background. */
async function loadReview(): Promise<void> {
  const token = ++reviewToken;
  changesPanel.setReview(null);
  const data = changes.data;
  if (!workspace || !data?.isRepo || !data.mergeBase || changes.size === 0) return;
  try {
    const review = await api.codeReview();
    if (token === reviewToken) changesPanel.setReview(review);
  } catch (error) {
    if (token === reviewToken) changesPanel.setReview(null, String(error));
  }
}

let surfaceToken = 0;

const EMPTY_CONTRACTS: ContractAnalysis = { contracts: [], analyzedFiles: 0, unreadableFiles: [], skippedFiles: 0 };

/** What the branch changes for the rest of the project: contracts and dependencies. */
async function loadSurface(): Promise<void> {
  const token = ++surfaceToken;
  surfaceDependencies = null;
  surfaceError = undefined;
  surfaceContracts = null;
  surfaceContractsError = undefined;
  changesPanel.setSurface(new Map());
  const data = changes.data;
  const visible = Boolean(data?.isRepo && data.branch);
  branchTabButton.hidden = !visible;
  branchTabLabel.textContent = data?.branch ?? "";
  branchTabCount.hidden = true;
  if (!visible && surfaceOpen) closeSurface();
  if (surfaceOpen) renderSurface();
  if (!visible || !data?.mergeBase) {
    surfaceDependencies = [];
    surfaceContracts = EMPTY_CONTRACTS;
    if (surfaceOpen) renderSurface();
    return;
  }
  // The two sides load on their own; the view and the badge follow each arrival.
  const refresh = () => {
    const count = (surfaceDependencies?.length ?? 0) + (surfaceContracts?.contracts.length ?? 0);
    branchTabCount.hidden = count === 0;
    branchTabCount.textContent = String(count);
    if (surfaceOpen) renderSurface();
  };
  void api.dependencySurface().then(
    (dependencies) => {
      if (token !== surfaceToken) return;
      surfaceDependencies = dependencies;
      refresh();
    },
    (error) => {
      if (token !== surfaceToken) return;
      surfaceDependencies = [];
      surfaceError = String(error);
      refresh();
    },
  );
  const content = (file: Promise<{ content: string; binary: boolean; tooLarge: boolean }>) =>
    file.then((read) => (read.binary || read.tooLarge ? null : read.content)).catch(() => null);
  void analyzeContracts(data.changes, {
    current: (path) => content(api.readFile(path)),
    base: (path) => content(api.baseFile(path)),
  }).then(
    (analysis) => {
      if (token !== surfaceToken) return;
      surfaceContracts = analysis;
      changesPanel.setSurface(surfaceMarks(analysis.contracts));
      refresh();
    },
    (error) => {
      if (token !== surfaceToken) return;
      surfaceContracts = EMPTY_CONTRACTS;
      surfaceContractsError = String(error);
      refresh();
    },
  );
}

let riskToken = 0;

/** Risk of every file (churn × complexity): hotspots in the changes, the tree and the statistics. */
async function loadRisk(): Promise<void> {
  const token = ++riskToken;
  riskScores = [];
  surfaceDependents = null;
  surfaceScores = null;
  changesPanel.setRisk(new RiskIndex());
  tree.setRisk(new RiskIndex());
  if (statsOpen) renderStats();
  if (surfaceOpen) renderSurface();
  if (!workspace) return;
  try {
    const scores = await api.riskScores();
    if (token === riskToken) {
      riskScores = scores;
      const risk = new RiskIndex(scores);
      changesPanel.setRisk(risk);
      tree.setRisk(risk);
      if (statsOpen) renderStats();
      // The surface weighs its contracts by coupling, and its bulletin by everything.
      surfaceDependents = new Map(scores.map((score) => [score.file, score.afferent]));
      surfaceScores = scores;
      if (surfaceOpen) renderSurface();
    }
  } catch {
    // Risk is a bonus: the lists stay in folder order, the bulletin says so.
    if (token === riskToken) {
      surfaceScores = [];
      if (surfaceOpen) renderSurface();
    }
  }
}

/** Rereads Git, the file list and the displayed file: after the agent has run. */
async function refreshChanges(base?: string): Promise<void> {
  // Started before Git, so the Tree view counts the files created by the agent.
  void getFiles(true);
  await loadChanges(base);
  if (currentTab) await viewer.reload();
  if (!currentTab) renderWelcome();
}

async function chooseFolder(): Promise<void> {
  const selected = await openDialog({ directory: true, multiple: false, title: t.chooseFolder });
  if (typeof selected === "string") await openWorkspace(selected);
}

/** ⌘+click on a word: we look for a file with the same name, using the namespace to break ties. */
async function openSymbol(word: string): Promise<void> {
  if (word.startsWith("$")) {
    toast(t.isVariable(word));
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
    toast(t.noFileNamed(name));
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

// ---------------------------------------------------------------- statistics

function renderStats(): void {
  statsView.render(changes, riskScores);
}

/** The Statistics view takes the whole main area, like the welcome screen. */
function openStats(): void {
  hideSurface();
  statsOpen = true;
  statsButton.setAttribute("aria-pressed", "true");
  renderStats();
  statsHost.hidden = false;
  editorHost.hidden = true;
  pathBar.hidden = true;
  welcome.hidden = true;
}

function closeStats(): void {
  statsOpen = false;
  statsButton.setAttribute("aria-pressed", "false");
  statsHost.hidden = true;
  renderActive(currentTab);
}

// ---------------------------------------------------------------- surface

function renderSurface(): void {
  surfaceView.render(changes, {
    dependencies: surfaceDependencies,
    dependencyError: surfaceError,
    contracts: surfaceContracts,
    contractError: surfaceContractsError,
    dependents: surfaceDependents === null ? undefined : (path) => surfaceDependents?.get(path) ?? null,
    scores: surfaceScores,
    details: surfaceDetails,
  });
}

/** The branch surface takes the whole main area, like the statistics. */
function openSurface(): void {
  statsOpen = false;
  statsButton.setAttribute("aria-pressed", "false");
  statsHost.hidden = true;
  surfaceOpen = true;
  branchTabButton.classList.add("active");
  branchTabButton.setAttribute("aria-pressed", "true");
  renderSurface();
  surfaceHost.hidden = false;
  editorHost.hidden = true;
  pathBar.hidden = true;
  welcome.hidden = true;
}

function hideSurface(): void {
  surfaceOpen = false;
  branchTabButton.classList.remove("active");
  branchTabButton.setAttribute("aria-pressed", "false");
  surfaceHost.hidden = true;
}

function closeSurface(): void {
  hideSurface();
  renderActive(currentTab);
}

type Panel = "changes" | "files" | "search";

function showPanel(panel: Panel): void {
  const panels: [Panel, HTMLElement, HTMLButtonElement][] = [
    ["changes", changesContainer, changesTabButton],
    ["files", filesPanel, filesTabButton],
    ["search", searchContainer, searchTabButton],
  ];
  for (const [name, container, button] of panels) {
    container.hidden = name !== panel;
    button.classList.toggle("active", name === panel);
    button.setAttribute("aria-pressed", String(name === panel));
  }
}

// ---------------------------------------------------------------- rendering

function renderActive(tab: Tab | null): void {
  // Opening a file leaves the statistics or the surface; without one they keep the main area.
  if (statsOpen && tab) {
    statsOpen = false;
    statsButton.setAttribute("aria-pressed", "false");
    statsHost.hidden = true;
  }
  if (surfaceOpen && tab) hideSurface();
  if (statsOpen || surfaceOpen) return;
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
  changesPanel.setActive(tab?.path ?? null);
  renderChangeInfo(tab);
  diffToggle.hidden = !tab || !viewer.canShowOriginal(tab);
  renderChangeNav();
  renderStatus(tab);
}

/** Git status of the displayed file, to the right of the breadcrumb. */
function renderChangeInfo(tab: Tab | null): void {
  changeInfo.replaceChildren();
  const change = tab?.change;
  if (!change) return;
  append(
    changeInfo,
    statusBadge(change),
    h(
      "span",
      { class: "change-label" },
      change.status === "deleted"
        ? t.deletedOnBranch(changes.data?.base ?? null)
        : change.oldPath
          ? t.renamedFrom(change.oldPath)
          : STATUS_LABEL[change.status],
    ),
    change.uncommitted ? h("span", { class: "uncommitted-chip" }, t.uncommittedChip) : null,
    change.status === "deleted" ? null : lineStats(change),
  );
}

function renderChangeNav(): void {
  const position = viewer.changePosition();
  changeNav.hidden = position === null;
  if (position) {
    changePosition.textContent =
      position.index === 0
        ? t.changeCount(position.total)
        : t.changePosition(position.index, position.total);
  }
}

function renderBranch(): void {
  workspaceLabel.querySelector(".workspace-branch")?.remove();
  const data = changes.data;
  if (!data?.isRepo || !data.branch) return;
  workspaceLabel.append(
    withIcon(h("span", { class: "workspace-branch", title: `Branche ${data.branch}` }, data.branch), icon(ICONS.branch, 13)),
  );
}

function renderStatus(tab: Tab | null): void {
  statusLeft.replaceChildren(
    ...(tab
      ? [
          h("span", {}, tab.language),
          tab.state ? h("span", {}, t.lines(tab.state.doc.lines)) : null,
          h("span", {}, formatSize(tab.size)),
        ].filter((node): node is HTMLSpanElement => node !== null)
      : []),
  );
  const data = changes.data;
  statusRight.replaceChildren(
    ...(data?.isRepo && data.base
      ? [h("span", {}, t.changedSince(changes.size, data.base))]
      : []),
    ...(fileCount !== null ? [h("span", {}, t.fileCount(formatNumber(fileCount)))] : []),
  );
}

function renderWelcome(): void {
  if (!workspace) {
    const recent = loadRecent();
    const openButton = withIcon(h("button", { class: "button primary" }, t.openFolder), icon(ICONS.folder, 16));
    openButton.addEventListener("click", () => void chooseFolder());
    welcome.replaceChildren(
      h(
        "div",
        { class: "welcome-inner" },
        withIcon(h("div", { class: "welcome-logo" }), icon(ICONS.eye, 44)),
        h("h1", {}, "Vigie"),
        h("p", { class: "welcome-tagline" }, t.tagline),
        openButton,
        recent.length > 0
          ? h(
              "div",
              { class: "recent" },
              h("h2", {}, t.recent),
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
  const firstChange = changes.data?.changes.find((change) => change.status !== "deleted");
  let start: HTMLButtonElement | null = null;
  if (firstChange) {
    start = h("button", { class: "button primary" }, t.startWithFirstChange);
    start.addEventListener("click", () => {
      showPanel("changes");
      void openFile(firstChange.path);
    });
  }
  const data = changes.data;
  welcome.replaceChildren(
    h(
      "div",
      { class: "welcome-inner" },
      h("h1", {}, workspace.name),
      data?.isRepo && data.branch
        ? h(
            "p",
            { class: "welcome-tagline" },
            changes.size > 0
              ? t.changedOnBranch(changes.size, data.branch, data.base ?? null)
              : t.noChangeOnBranch(data.branch),
          )
        : null,
      start,
      h("p", { class: "welcome-hint" }, t.welcomeHint),
      h(
        "div",
        { class: "shortcuts" },
        shortcut("⌥↓  ⌥↑", t.shortcutChanges),
        shortcut(`${modKey}P`, t.goToFile),
        shortcut(`${modKey}⇧F`, t.shortcutSearch),
        shortcut(`${modKey}F`, t.shortcutFind),
        shortcut(`${modKey}${t.shortcutClick}`, t.shortcutSymbol),
        shortcut(`${modKey}⌥G`, t.shortcutLine),
      ),
    ),
  );
}

// ---------------------------------------------------------------- recent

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
    // storage unavailable: no big deal, we just lose the recent list
  }
}

// ---------------------------------------------------------------- theme

type Theme = keyof typeof themeButtons;

function loadTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  for (const [name, button] of Object.entries(themeButtons)) button.setAttribute("aria-checked", String(name === theme));
}

function chooseTheme(theme: Theme): void {
  applyTheme(theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // storage unavailable: the theme will go back to dark on next launch
  }
}

// ---------------------------------------------------------------- language

/** The whole interface is built on load: changing the language reloads the window. */
function chooseLanguage(value: Language): void {
  if (value === language) return;
  saveLanguage(value);
  location.reload();
}

function toggleSettings(open = settingsMenu.hidden): void {
  settingsMenu.hidden = !open;
  settingsButton.setAttribute("aria-expanded", String(open));
}

// ---------------------------------------------------------------- old code

function setShowOriginal(value: boolean): void {
  diffToggle.setAttribute("aria-pressed", String(value));
  viewer.setShowOriginal(value);
}

// ---------------------------------------------------------------- events

openFolderButton.addEventListener("click", () => void chooseFolder());
quickOpenButton.addEventListener("click", () => void (workspace && quickOpen.open()));
statsButton.addEventListener("click", () => {
  if (!workspace) return;
  if (statsOpen) closeStats();
  else openStats();
});
branchTabButton.addEventListener("click", () => {
  if (surfaceOpen) closeSurface();
  else openSurface();
});
filesTabButton.addEventListener("click", () => showPanel("files"));
changesTabButton.addEventListener("click", () => showPanel("changes"));
onlyChangedButton.addEventListener("click", () => {
  const value = onlyChangedButton.getAttribute("aria-pressed") !== "true";
  onlyChangedButton.setAttribute("aria-pressed", String(value));
  void tree.setOnlyChanged(value);
});
previousChangeButton.addEventListener("click", () => viewer.goToChange(-1));
nextChangeButton.addEventListener("click", () => viewer.goToChange(1));
searchTabButton.addEventListener("click", () => {
  showPanel("search");
  search.focus();
});
refreshTreeButton.addEventListener("click", () => {
  void tree.refresh();
  void getFiles(true);
  void loadChanges();
});
reloadFileButton.addEventListener("click", () => void refreshChanges());
diffToggle.addEventListener("click", () => {
  const value = diffToggle.getAttribute("aria-pressed") !== "true";
  setShowOriginal(value);
  try {
    localStorage.setItem(ORIGINAL_KEY, String(value));
  } catch {
    // storage unavailable: the choice only lasts for this session
  }
});
settingsButton.addEventListener("click", () => toggleSettings());
themeButtons.dark.addEventListener("click", () => chooseTheme("dark"));
themeButtons.light.addEventListener("click", () => chooseTheme("light"));
languageButtons.en.addEventListener("click", () => chooseLanguage("en"));
languageButtons.fr.addEventListener("click", () => chooseLanguage("fr"));
surfaceDetailsButton.addEventListener("click", () => {
  surfaceDetails = !surfaceDetails;
  surfaceDetailsButton.setAttribute("aria-checked", String(surfaceDetails));
  try {
    localStorage.setItem(SURFACE_DETAILS_KEY, String(surfaceDetails));
  } catch {
    // storage unavailable: the choice only lasts for this session
  }
  if (surfaceOpen) renderSurface();
});
// Coming back to Vigie rereads Git and the displayed file: the agent may have run in the meantime.
let refreshing = false;
void getCurrentWindow().onFocusChanged(({ payload: focused }) => {
  if (!focused || !workspace || refreshing) return;
  refreshing = true;
  void refreshChanges().finally(() => (refreshing = false));
});
document.addEventListener("pointerdown", (event) => {
  if (!settings.contains(event.target as Node)) toggleSettings(false);
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") toggleSettings(false);
  if (event.key === "Meta" || event.key === "Control") document.body.classList.add("mod-held");
  if (!isMod(event)) return;
  const key = event.key.toLowerCase();
  // Any other shortcut closes the ⌘P palette if it's open.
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

// Sidebar width, draggable and remembered.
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

// ---------------------------------------------------------------- startup

applyTheme(loadTheme());
document.documentElement.lang = language;
for (const [name, button] of Object.entries(languageButtons)) button.setAttribute("aria-checked", String(name === language));
surfaceDetailsButton.setAttribute("aria-checked", String(surfaceDetails));
try {
  setShowOriginal(localStorage.getItem(ORIGINAL_KEY) === "true");
} catch {
  // storage unavailable: the old code stays hidden
}
renderActive(null);
void (async () => {
  // The backend answers in the interface's language (error messages, Git warnings).
  await api.setLanguage(language).catch(() => undefined);
  // The folder passed on the command line (`vigie .`) comes first, otherwise the last one opened.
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
