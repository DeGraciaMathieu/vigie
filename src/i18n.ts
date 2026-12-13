/** Interface language, chosen in the Settings; changing it reloads the window. */
export type Language = "en" | "fr";

const LANGUAGE_KEY = "vigie.language";

function loadLanguage(): Language {
  try {
    return localStorage.getItem(LANGUAGE_KEY) === "fr" ? "fr" : "en";
  } catch {
    return "en";
  }
}

export const language: Language = loadLanguage();

export function saveLanguage(value: Language): void {
  try {
    localStorage.setItem(LANGUAGE_KEY, value);
  } catch {
    // storage unavailable: the language will go back to English on next launch
  }
}

const s = (count: number, word: string, plural = `${word}s`) => `${count} ${count > 1 ? plural : word}`;

/** A sentence segment of the branch bulletin, with its semantic tone. */
export interface BulletinSpan {
  text: string;
  /** file names, numbers, and one tone per salient fact — the app's own hues. */
  tone?: "file" | "num" | "hot" | "dep" | "mi" | "pact" | "calm" | "soft";
}

/** "50 et 32" / "50, 32 et 11" — the last separator differs. */
const enumerate = (parts: string[], and: string) =>
  parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} ${and} ${parts[parts.length - 1]}`;

/** Whole numbers stay whole; the rest keeps one decimal. */
const n = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

/** The values behind a file's risk score, as the backend sends them. */
interface RiskParts {
  onBranch: boolean;
  commits: number;
  maxCommits: number;
  cyclomatic: number;
  maxCyclomatic: number;
  afferent: number;
  maxAfferent: number;
}

const fr = {
  // top bar and settings
  openFolder: "Ouvrir un dossier",
  goToFile: "Aller au fichier",
  settings: "Réglages",
  theme: "Thème",
  dark: "Sombre",
  light: "Clair",
  languageLabel: "Langue",
  chooseFolder: "Choisir le dossier à observer",
  // sidebar
  changesTab: "Changements",
  filesTab: "Fichiers",
  searchTab: "Recherche",
  explorer: "Explorateur",
  onlyChangedTitle: "Montrer seulement les fichiers modifiés sur la branche",
  onlyChangedLabel: "Montrer seulement les fichiers modifiés",
  reloadTree: "Relire l'arborescence",
  resize: "Redimensionner",
  // file bar
  reloadFileTitle: "Relire le fichier sur le disque",
  reloadFileLabel: "Relire le fichier",
  previousChange: "Changement précédent",
  nextChange: "Changement suivant",
  originalCodeTitle: "Montrer l'ancien code au-dessus des lignes qui l'ont remplacé",
  originalCode: "Ancien code",
  deletedOnBranch: (base: string | null) => `Supprimé sur la branche : version de ${base ?? "la base"}`,
  renamedFrom: (oldPath: string) => `Renommé depuis ${oldPath}`,
  changeCount: (total: number) => s(total, "changement"),
  changePosition: (index: number, total: number) => `Changement ${index} / ${total}`,
  // status bar
  lines: (count: number) => s(count, "ligne"),
  changedSince: (count: number, base: string) => `${count} ${count > 1 ? "modifiés" : "modifié"} depuis ${base}`,
  fileCount: (count: string) => `${count} fichiers`,
  // welcome
  tagline: "Ne lisez plus le code, observez-le.",
  recent: "Récents",
  startWithFirstChange: "Commencer par le premier changement",
  changedOnBranch: (count: number, branch: string, base: string | null) =>
    `${s(count, "fichier")} ${count > 1 ? "modifiés" : "modifié"} sur ${branch} depuis ${base ?? "la base"}.`,
  noChangeOnBranch: (branch: string) => `Aucun changement sur ${branch}.`,
  welcomeHint: "Ou choisissez un fichier à gauche, ou :",
  shortcutChanges: "Changement suivant, précédent",
  shortcutSearch: "Rechercher dans tout le code",
  shortcutFind: "Chercher dans le fichier ouvert",
  shortcutClick: "clic",
  shortcutSymbol: "Ouvrir la classe sous le curseur",
  shortcutLine: "Aller à une ligne",
  // messages
  cannotOpen: (name: string, error: unknown) => `Impossible d'ouvrir ${name} : ${error}`,
  gitError: (error: unknown) => `Git : ${error}`,
  isVariable: (word: string) => `${word} est une variable : rien à ouvrir.`,
  noFileNamed: (name: string) => `Aucun fichier nommé « ${name} ».`,
  cannotReadOriginal: (error: unknown) => `Impossible de lire l'ancien code : ${error}`,
  // Changes panel
  statusAdded: "Ajouté",
  statusModified: "Modifié",
  statusDeleted: "Supprimé",
  statusRenamed: "Renommé",
  binary: "binaire",
  readingGit: "Lecture de Git…",
  noGitRepo: "Pas de dépôt Git.",
  compareBranch: "Branche de comparaison",
  reloadChanges: "Relire les changements",
  comparedTo: "comparé à",
  summaryFiles: (count: number) => `${s(count, "fichier")} · `,
  summaryCommits: (count: number) => ` · ${s(count, "commit")}`,
  filterChanges: "Filtrer les changements",
  filterAll: "Tout",
  filterUncommitted: "Non commité",
  changesView: "Affichage des changements",
  viewList: "Liste",
  viewTree: "Arbo",
  allCommitted: "Tout est commité.",
  noChangeHere: "Aucun changement sur cette branche.",
  root: "racine",
  rootOfFolder: "racine du dossier",
  notCommitted: "Pas encore commité",
  // quality (ast-metrics)
  qualityError: (error: unknown) => `Métriques indisponibles : ${error}`,
  qualityBadge: (count: number) => `${s(count, "signalement")} qualité sur ce fichier`,
  qualityCount: (count: number) => s(count, "signalement"),
  qualityLine: (line: number) => `ligne ${line}`,
  qualityHealthyZone: "zone saine : 85 et plus",
  qualityImprovement: "amélioration",
  severityHigh: "critique",
  severityMedium: "moyen",
  severityLow: "faible",
  sortRisk: "Risque",
  sortRiskTitle: "Trier par risque (activité × complexité, pondéré par le couplage)",
  riskTitle: (percent: number) =>
    `Risque ${percent}/100 — activité (commits, branche) × complexité, pondéré par le couplage entrant`,
  riskHotspot: "hotspot",
  riskWeight: "poids du couplage",
  riskOutOf: "risque / 100",
  riskHotspotName: "Hotspot",
  riskWeightName: "Poids du couplage",
  riskHotspotNote: (risk: RiskParts) => {
    const activity = risk.onBranch
      ? "pleinement actif (sur la branche)"
      : risk.maxCommits > 0
        ? `${s(risk.commits, "commit")} sur ${risk.maxCommits} dans l'année`
        : "pas d'historique Git";
    return `distance au coin le plus actif et le plus complexe du projet : ${activity}, cyclomatique ${n(risk.cyclomatic)} sur ${n(risk.maxCyclomatic)}.`;
  },
  riskWeightNote: (risk: RiskParts) =>
    risk.maxAfferent > 0
      ? `${s(risk.afferent, "fichier")} sur ${n(risk.maxAfferent)} ${risk.afferent > 1 ? "dépendent" : "dépend"} de celui-ci ; un fichier que rien n'importe garde la moitié de sa note.`
      : "aucun couplage mesuré dans le projet, rien n'est pondéré.",
  qualityNewComplexGroup: (count: number, threshold: string | null) =>
    `${s(count, "nouvelle fonction dépasse", "nouvelles fonctions dépassent")} le seuil de complexité cyclomatique${threshold ? ` (${threshold})` : ""}`,
  // branch surface
  surfaceTabTitle: "Surface de la branche : ce qu'elle change pour le reste du projet",
  surfaceTitle: "Surface de la branche",
  surfaceClose: "Fermer la surface",
  surfaceSummary: (base: string | null) =>
    `Ce que la branche change pour le reste du projet, comparé à ${base ?? "la base"}.`,
  surfaceDependencies: "Dépendances",
  surfacePending: "Lecture des manifestes…",
  surfaceEmpty: "Aucun changement de dépendance sur cette branche.",
  surfaceError: (error: unknown) => `Surface indisponible : ${error}`,
  surfaceScope:
    "Contrats : les déclarations publiques des fichiers PHP, TypeScript/JavaScript, Python, Rust et Go modifiés, comparées telles qu'écrites, jamais résolues. Dépendances : composer.json, package.json, Cargo.toml, go.mod et pyproject.toml.",
  surfaceOpenManifest: (path: string) => `Ouvrir ${path}`,
  surfaceSection: "Vue de branche",
  surfaceDetailsOption: "Contrats et dépendances",
  depAdded: "nouvelle",
  depRemoved: "retirée",
  depUpdated: "version",
  depDev: "dev",
  surfaceContracts: "Contrats",
  contractBroken: "cassant",
  contractDefault: "défaut",
  contractWidened: "élargi",
  contractNew: "nouveau",
  contractRenamed: "renommé ?",
  noteRemoved: "déclaration disparue",
  noteDefinition: "définition modifiée",
  inheritedTag: "héritage",
  membersCount: (count: number) => s(count, "membre visible", "membres visibles"),
  contractsPending: "Lecture des déclarations…",
  contractsEmpty: "Aucun changement de contrat détecté.",
  contractsError: (error: unknown) => `Contrats indisponibles : ${error}`,
  contractsSummary: (analyzed: number, unreadable: number) =>
    `${s(analyzed, "fichier analysé", "fichiers analysés")}${unreadable > 0 ? ` · ${s(unreadable, "illisible")} par la grammaire` : ""}`,
  dependentsCount: (count: number) => s(count, "dépendant"),
  chipBroken: "cassants",
  chipDefault: "défauts",
  chipRenamed: "renommés ?",
  chipWidened: "élargis",
  chipNew: "nouveaux",
  inheritChip: (count: number, shown: boolean) => `héritage ${count} · ${shown ? "visible" : "replié"}`,
  groupCount: (count: number, kind: string) =>
    kind === "method"
      ? s(count, "méthode")
      : kind === "property"
        ? s(count, "propriété")
        : kind === "case"
          ? `${count} cas`
          : kind === "const"
            ? s(count, "constante")
            : s(count, "membre"),
  noteExhaustive: "les match exhaustifs sont concernés",
  // branch bulletin (statistics view)
  bulletinTitle: "Le bulletin",
  bulletinToggleNumbers: "voir les chiffres",
  bulletinEmpty: "Aucun fichier de la branche n'est noté.",
  bulletinFocus: (file: string, cc: number, lloc: number, dependents: number): BulletinSpan[] => [
    { text: file, tone: "file" },
    { text: " " },
    { text: "concentre le risque de la branche", tone: "hot" },
    {
      text: ` : ${cc} chemins d'exécution en ${s(lloc, "ligne utile", "lignes utiles")}, ${
        dependents === 0
          ? "mais rien n'en dépend"
          : dependents === 1
            ? "mais un seul fichier en dépend"
            : `et ${dependents} fichiers en dépendent`
      }.`,
    },
  ],
  bulletinPivots: (files: string[], dependents: number[]): BulletinSpan[] => [
    ...files.flatMap((file, index): BulletinSpan[] => [
      ...(index > 0 ? [{ text: index === files.length - 1 ? " et " : ", " }] : []),
      { text: file, tone: "file" },
    ]),
    { text: files.length > 1 ? " sont les pivots du projet : " : " est le pivot du projet : " },
    { text: `${enumerate(dependents.map(String), "et")} fichiers en dépendent`, tone: "dep" },
    { text: ", et tout ce que la branche y change se propage." },
  ],
  bulletinContract: (file: string, dependents: number): BulletinSpan[] => [
    { text: file, tone: "file" },
    { text: ` est minuscule, mais ${dependents} fichiers en dépendent : ` },
    { text: "un contrat, pas du code", tone: "pact" },
    { text: "." },
  ],
  bulletinNothing: (count: number): BulletinSpan[] => [
    { text: count > 1 ? "Rien de particulier sur les " : "Rien de particulier sur le " },
    { text: count > 1 ? `${count} fichiers de la branche` : "fichier de la branche", tone: "file" },
    { text: "." },
  ],
  // the branch beacon
  bulletinButton: "Bulletin",
  beaconOkWord: "Aucun signal",
  beaconWatchWord: "Signaux faibles",
  beaconBreakWord: "Signaux forts",
  beaconPendingWord: "Lecture en cours",
  beaconPending: "Les instruments lisent encore…",
  beaconMore: (count: number) => `et ${count} ${count > 1 ? "autres" : "autre"}`,
  beaconFold: "replier",
  beaconOpen: (file: string, line: number | null) => `Ouvrir ${file}${line ? `, ligne ${line}` : ""}`,
  cause: {
    removed: "disparaît",
    type: "change de type",
    "param-required": "paramètre requis ajouté",
    "param-removed": "paramètre retiré",
    visibility: "devient protégé",
    static: "change de statique",
    modifiers: "change de modificateurs",
    definition: "définition modifiée",
    default: "valeur par défaut changée",
    value: "valeur changée",
    "mi-drop": "maintenabilité en chute",
    "cc-rise": "complexité en hausse",
    quality: "régression qualité",
    "dep-added": "nouvelle dépendance",
    "dep-removed": "dépendance retirée",
  } as Record<string, string>,
  // the signal, the events, the terrain
  eventsTitle: "Événements",
  eventsSubtitle: "ce que la branche a fait",
  eventsEmpty: "Aucun événement.",
  terrainTitle: "Terrain",
  terrainSubtitle: "où est le danger",
  terrainTag: {
    foyer: "foyer",
    pivot: "pivot",
    contrat: "contrat",
    calme: "calme",
  } as Record<string, string>,
  eventTag: {
    broken: "cassant",
    default: "défaut",
    drop: "chute",
    regression: "régression",
  } as Record<string, string>,
  terrainPhrase: {
    foyer: "déjà le foyer de la branche",
    pivot: "le pivot du projet",
    contrat: "un contrat du projet",
    calme: "un fichier calme",
  } as Record<string, string>,
  signalBroken: (name: string, cause: string, file: string, terrain: string, reach: number): BulletinSpan[] => [
    { text: name, tone: "file" },
    { text: ` devient cassant (${cause}) sur ` },
    { text: file, tone: "file" },
    { text: `, ${fr.terrainPhrase[terrain]}${reach > 0 ? ` — ${s(reach, "fichier dépendant à vérifier", "fichiers dépendants à vérifier")}` : ""}.` },
  ],
  signalDefault: (name: string, file: string, terrain: string, reach: number): BulletinSpan[] => [
    { text: name, tone: "file" },
    { text: " change de valeur par défaut sur " },
    { text: file, tone: "file" },
    { text: `, ${fr.terrainPhrase[terrain]}${reach > 0 ? ` — ${s(reach, "fichier en dépend", "fichiers en dépendent")}` : ""}.` },
  ],
  signalDrop: (file: string, terrain: string, points: number): BulletinSpan[] => [
    { text: file, tone: "file" },
    { text: `, ${fr.terrainPhrase[terrain]}, perd ${s(points, "point", "points")} de maintenabilité.` },
  ],
  signalRegression: (name: string, cause: string, file: string, terrain: string): BulletinSpan[] => [
    { text: name, tone: "file" },
    { text: ` (${cause}) sur ` },
    { text: file, tone: "file" },
    { text: `, ${fr.terrainPhrase[terrain]}.` },
  ],
  signalDependency: (name: string, added: boolean): BulletinSpan[] => [
    { text: name, tone: "file" },
    { text: added ? " entre dans les dépendances." : " sort des dépendances." },
  ],
  signalOthers: (count: number): BulletinSpan[] => [
    { text: ` ${count} ${count > 1 ? "autres événements" : "autre événement"}.` },
  ],
  signalTouched: (file: string, terrain: string): BulletinSpan[] => [
    { text: file, tone: "file" },
    { text: `, ${fr.terrainPhrase[terrain]}, est touché par la branche — sans événement.` },
  ],
  signalNone: (count: number): BulletinSpan[] => [
    { text: `Aucun événement, aucun terrain dangereux : rien que les instruments voient sur ${s(count, "fichier", "fichiers")}.` },
  ],
  // the progressive audit
  signalAllReviewed: (count: number): BulletinSpan[] => [
    { text: count > 1 ? `Tout est relu : les ${count} fichiers de la branche.` : "Tout est relu : le fichier de la branche." },
  ],
  auditMark: "Marquer relu",
  auditReviewed: "Relu",
  auditMarkTitle: (shortcut: string) => `Marquer ce fichier relu et passer au suivant (${shortcut})`,
  auditUndoTitle: "Annuler la relecture de ce fichier",
  auditProgress: (done: number, total: number) => `${done} / ${total} relus`,
  filterTodo: "À relire",
  allReviewed: "Tout est relu.",
  noneReviewed: "Aucun fichier relu pour l'instant.",
  filterReviewed: "Relus",
  retouchedTag: "retouché",
  retouchedTitle: "Retouché depuis ta relecture : la marque est tombée",
  reviewedTitle: "Relu",
  acquittedFold: (count: number) => `Relus (${count})`,
  eventsAllReviewed: "Plus aucun événement à relire.",
  // statistics view
  statsTab: "Statistiques",
  statsTitle: "Statistiques de la branche",
  statsClose: "Fermer les statistiques",
  statsSummary: (count: number, base: string | null) =>
    `${s(count, "fichier")} de la branche ${count > 1 ? "notés" : "noté"} par ast-metrics, comparé à ${base ?? "la base"}. Le reste du projet sert de contexte.`,
  statsPending: "Scores en cours de calcul…",
  statsAxisActivity: "activité (commits sur 1 an, branche = 1) →",
  statsAxisComplexity: "complexité (cyclomatique) →",
  statsRiskCorner: "risque 100",
  statsScatterLabel: "Nuage de points : activité en abscisse, complexité en ordonnée, un point par fichier ; les fichiers de la branche sont colorés, le coin haut droit porte le risque 100.",
  statsScatterHint: "⌀ du point : fichiers dépendants · gris : le reste du projet · clic : ouvre le fichier",
  statsDotTitle: (path: string, score: number) => `${path} — risque ${score}`,
  statsFile: "Fichier",
  statsScore: "Risque",
  statsMaintainability: "MI",
  statsMaintainabilityTitle: "Indice de maintenabilité (sous 85, dur à maintenir)",
  statsComplexity: "CC",
  statsComplexityTitle: "Complexité cyclomatique",
  statsLines: "Lignes log.",
  statsLinesTitle: "Lignes logiques (hors commentaires et ponctuation)",
  statsDependents: "Dépendants",
  statsDependentsTitle: "Fichiers qui dépendent de celui-ci",
  newDirTitle: "Dossier créé par la branche",
  newDir: "nouveau",
  dirRatio: (shown: number, total: number) => `${shown} fichier(s) modifié(s) sur ${total}`,
  // file tree
  noChangedFile: "Aucun fichier modifié sur la branche.",
  empty: "Vide",
  containsChanged: "Contient des fichiers modifiés",
  // go to file
  quickOpenPlaceholder: "Nom de fichier ou chemin…",
  indexing: "Indexation des fichiers…",
  noFileMatches: "Aucun fichier ne correspond.",
  // search
  searchPlaceholder: "Rechercher dans le code",
  matchCase: "Respecter la casse",
  onlyChangedSearchTitle: "Chercher seulement dans les fichiers modifiés sur la branche",
  onlyChangedSearch: "Modifiés seulement",
  typeMore: "Tapez au moins 2 caractères.",
  searching: "Recherche…",
  noResult: "Aucun résultat.",
  results: (count: number, truncated: boolean, files: number) =>
    `${count}${truncated ? "+" : ""} ${count > 1 ? "résultats" : "résultat"} dans ${s(files, "fichier")}`,
  // change margin
  linesAdded: (count: number) => `${s(count, "ligne")} ${count > 1 ? "ajoutées" : "ajoutée"}`,
  linesModified: (count: number, removed: number) => `${s(count, "ligne")} ${count > 1 ? "modifiées" : "modifiée"} (${removed} avant)`,
  linesDeleted: (count: number) => `${s(count, "ligne")} ${count > 1 ? "supprimées" : "supprimée"} ici`,
  fileDeleted: "Fichier supprimé sur la branche",
  // editor and tabs
  codeReadOnly: "Code (lecture seule)",
  close: "Fermer",
  closeTab: (name: string) => `Fermer ${name}`,
  closeOthers: "Fermer les autres",
  closeRight: "Fermer à droite",
  closeLeft: "Fermer à gauche",
  closeAll: "Tout fermer",
  binaryFile: (name: string) => `${name} est un fichier binaire : il n'est pas affiché.`,
  tooLarge: (name: string, size: string) => `${name} pèse ${size} : trop lourd pour l'aperçu.`,
  // sizes
  bytes: "o",
  kilobytes: "Ko",
  megabytes: "Mo",
};

const en: typeof fr = {
  openFolder: "Open folder",
  goToFile: "Go to file",
  settings: "Settings",
  theme: "Theme",
  dark: "Dark",
  light: "Light",
  languageLabel: "Language",
  chooseFolder: "Choose the folder to watch",
  changesTab: "Changes",
  filesTab: "Files",
  searchTab: "Search",
  explorer: "Explorer",
  onlyChangedTitle: "Show only files changed on the branch",
  onlyChangedLabel: "Show only changed files",
  reloadTree: "Reload the file tree",
  resize: "Resize",
  reloadFileTitle: "Reload the file from disk",
  reloadFileLabel: "Reload the file",
  previousChange: "Previous change",
  nextChange: "Next change",
  originalCodeTitle: "Show the old code above the lines that replaced it",
  originalCode: "Old code",
  deletedOnBranch: (base) => `Deleted on the branch: version from ${base ?? "the base"}`,
  renamedFrom: (oldPath) => `Renamed from ${oldPath}`,
  changeCount: (total) => s(total, "change"),
  changePosition: (index, total) => `Change ${index} / ${total}`,
  lines: (count) => s(count, "line"),
  changedSince: (count, base) => `${count} changed since ${base}`,
  fileCount: (count) => `${count} files`,
  tagline: "Stop reading code. Watch it.",
  recent: "Recent",
  startWithFirstChange: "Start with the first change",
  changedOnBranch: (count, branch, base) => `${s(count, "file")} changed on ${branch} since ${base ?? "the base"}.`,
  noChangeOnBranch: (branch) => `No changes on ${branch}.`,
  welcomeHint: "Or pick a file on the left, or:",
  shortcutChanges: "Next, previous change",
  shortcutSearch: "Search all the code",
  shortcutFind: "Find in the open file",
  shortcutClick: "click",
  shortcutSymbol: "Open the class under the cursor",
  shortcutLine: "Go to line",
  cannotOpen: (name, error) => `Can't open ${name}: ${error}`,
  gitError: (error) => `Git: ${error}`,
  isVariable: (word) => `${word} is a variable: nothing to open.`,
  noFileNamed: (name) => `No file named “${name}”.`,
  cannotReadOriginal: (error) => `Can't read the old code: ${error}`,
  statusAdded: "Added",
  statusModified: "Modified",
  statusDeleted: "Deleted",
  statusRenamed: "Renamed",
  binary: "binary",
  readingGit: "Reading Git…",
  noGitRepo: "No Git repository.",
  compareBranch: "Branch to compare with",
  reloadChanges: "Reload changes",
  comparedTo: "compared to",
  summaryFiles: (count) => `${s(count, "file")} · `,
  summaryCommits: (count) => ` · ${s(count, "commit")}`,
  filterChanges: "Filter changes",
  filterAll: "All",
  filterUncommitted: "Uncommitted",
  changesView: "Changes layout",
  viewList: "List",
  viewTree: "Tree",
  allCommitted: "Everything is committed.",
  noChangeHere: "No changes on this branch.",
  root: "root",
  rootOfFolder: "folder root",
  notCommitted: "Not committed yet",
  qualityError: (error) => `Metrics unavailable: ${error}`,
  qualityBadge: (count) => `${s(count, "quality finding")} on this file`,
  qualityCount: (count) => s(count, "finding"),
  qualityLine: (line) => `line ${line}`,
  qualityHealthyZone: "healthy zone: 85 and up",
  qualityImprovement: "improvement",
  severityHigh: "critical",
  severityMedium: "medium",
  severityLow: "low",
  sortRisk: "Risk",
  sortRiskTitle: "Sort by risk (activity × complexity, weighted by coupling)",
  riskTitle: (percent) => `Risk ${percent}/100 — activity (commits, branch) × complexity, weighted by incoming coupling`,
  riskHotspot: "hotspot",
  riskWeight: "coupling weight",
  riskOutOf: "risk / 100",
  riskHotspotName: "Hotspot",
  riskWeightName: "Coupling weight",
  riskHotspotNote: (risk) => {
    const activity = risk.onBranch
      ? "fully active (on the branch)"
      : risk.maxCommits > 0
        ? `${s(risk.commits, "commit")} of ${risk.maxCommits} over the last year`
        : "no Git history";
    return `distance to the busiest, most complex corner of the project: ${activity}, cyclomatic ${n(risk.cyclomatic)} of ${n(risk.maxCyclomatic)}.`;
  },
  riskWeightNote: (risk) =>
    risk.maxAfferent > 0
      ? `${s(risk.afferent, "file")} of ${n(risk.maxAfferent)} ${risk.afferent > 1 ? "depend" : "depends"} on this one; a file nothing imports keeps half its score.`
      : "no measured coupling in this project, so nothing is discounted.",
  qualityNewComplexGroup: (count, threshold) =>
    `${s(count, "new function", "new functions")} passed the cyclomatic complexity threshold${threshold ? ` (${threshold})` : ""}`,
  surfaceTabTitle: "Branch surface: what it changes for the rest of the project",
  surfaceTitle: "Branch surface",
  surfaceClose: "Close the surface",
  surfaceSummary: (base) => `What the branch changes for the rest of the project, compared to ${base ?? "the base"}.`,
  surfaceDependencies: "Dependencies",
  surfacePending: "Reading the manifests…",
  surfaceEmpty: "No dependency changes on this branch.",
  surfaceError: (error) => `Surface unavailable: ${error}`,
  surfaceScope:
    "Contracts: the public declarations of the changed PHP, TypeScript/JavaScript, Python, Rust and Go files, compared as written, never resolved. Dependencies: composer.json, package.json, Cargo.toml, go.mod and pyproject.toml.",
  surfaceOpenManifest: (path) => `Open ${path}`,
  surfaceSection: "Branch view",
  surfaceDetailsOption: "Contracts and dependencies",
  depAdded: "new",
  depRemoved: "removed",
  depUpdated: "version",
  depDev: "dev",
  surfaceContracts: "Contracts",
  contractBroken: "breaking",
  contractDefault: "default",
  contractWidened: "widened",
  contractNew: "new",
  contractRenamed: "renamed?",
  noteRemoved: "declaration removed",
  noteDefinition: "definition changed",
  inheritedTag: "inherited",
  membersCount: (count) => s(count, "visible member"),
  contractsPending: "Reading the declarations…",
  contractsEmpty: "No contract change detected.",
  contractsError: (error) => `Contracts unavailable: ${error}`,
  contractsSummary: (analyzed, unreadable) =>
    `${s(analyzed, "file analyzed", "files analyzed")}${unreadable > 0 ? ` · ${s(unreadable, "unreadable")} by the grammar` : ""}`,
  dependentsCount: (count) => s(count, "dependent"),
  chipBroken: "breaking",
  chipDefault: "default",
  chipRenamed: "renamed?",
  chipWidened: "widened",
  chipNew: "new",
  inheritChip: (count, shown) => `inherited ${count} · ${shown ? "shown" : "folded"}`,
  groupCount: (count, kind) =>
    kind === "method"
      ? s(count, "method")
      : kind === "property"
        ? s(count, "property", "properties")
        : kind === "case"
          ? s(count, "case")
          : kind === "const"
            ? s(count, "constant")
            : s(count, "member"),
  noteExhaustive: "exhaustive matches are affected",
  bulletinTitle: "The bulletin",
  bulletinToggleNumbers: "see the numbers",
  bulletinEmpty: "No branch file is scored.",
  bulletinFocus: (file, cc, lloc, dependents) => [
    { text: file, tone: "file" },
    { text: " " },
    { text: "concentrates the branch's risk", tone: "hot" },
    {
      text: `: ${cc} execution paths in ${s(lloc, "logical line")}, ${
        dependents === 0
          ? "but nothing depends on it"
          : dependents === 1
            ? "but a single file depends on it"
            : `and ${dependents} files depend on it`
      }.`,
    },
  ],
  bulletinPivots: (files, dependents) => [
    ...files.flatMap((file, index): BulletinSpan[] => [
      ...(index > 0 ? [{ text: index === files.length - 1 ? " and " : ", " }] : []),
      { text: file, tone: "file" },
    ]),
    { text: files.length > 1 ? " are the project's pivots: " : " is the project's pivot: " },
    {
      text: `${enumerate(dependents.map(String), "and")} files depend on ${files.length > 1 ? "them" : "it"}`,
      tone: "dep",
    },
    { text: ", and whatever the branch changes there spreads." },
  ],
  bulletinContract: (file, dependents) => [
    { text: file, tone: "file" },
    { text: ` is tiny, yet ${dependents} files depend on it: ` },
    { text: "a contract, not code", tone: "pact" },
    { text: "." },
  ],
  bulletinNothing: (count) => [
    { text: count > 1 ? "Nothing in particular about the branch's " : "Nothing in particular about the branch's only " },
    { text: count > 1 ? `${count} files` : "file", tone: "file" },
    { text: "." },
  ],
  bulletinButton: "Bulletin",
  beaconOkWord: "No signal",
  beaconWatchWord: "Weak signals",
  beaconBreakWord: "Strong signals",
  beaconPendingWord: "Still reading",
  beaconPending: "The instruments are still reading…",
  beaconMore: (count) => `and ${count} more`,
  beaconFold: "fold",
  beaconOpen: (file, line) => `Open ${file}${line ? `, line ${line}` : ""}`,
  cause: {
    removed: "removed",
    type: "type changed",
    "param-required": "required parameter added",
    "param-removed": "parameter removed",
    visibility: "now protected",
    static: "static changed",
    modifiers: "modifiers changed",
    definition: "definition changed",
    default: "default value changed",
    value: "value changed",
    "mi-drop": "maintainability drops",
    "cc-rise": "complexity rises",
    quality: "quality regression",
    "dep-added": "new dependency",
    "dep-removed": "dependency removed",
  },
  eventsTitle: "Events",
  eventsSubtitle: "what the branch did",
  eventsEmpty: "No event.",
  terrainTitle: "Terrain",
  terrainSubtitle: "where the danger is",
  terrainTag: { foyer: "hotspot", pivot: "pivot", contrat: "contract", calme: "calm" },
  eventTag: { broken: "breaking", default: "default", drop: "drop", regression: "regression" },
  terrainPhrase: {
    foyer: "already the branch's hotspot",
    pivot: "the project's pivot",
    contrat: "one of the project's contracts",
    calme: "a calm file",
  },
  signalBroken: (name, cause, file, terrain, reach) => [
    { text: name, tone: "file" },
    { text: ` becomes breaking (${cause}) on ` },
    { text: file, tone: "file" },
    { text: `, ${en.terrainPhrase[terrain]}${reach > 0 ? ` — ${s(reach, "dependent file")} to check` : ""}.` },
  ],
  signalDefault: (name, file, terrain, reach) => [
    { text: name, tone: "file" },
    { text: " changes its default value on " },
    { text: file, tone: "file" },
    { text: `, ${en.terrainPhrase[terrain]}${reach > 0 ? ` — ${s(reach, "file depends", "files depend")} on it` : ""}.` },
  ],
  signalDrop: (file, terrain, points) => [
    { text: file, tone: "file" },
    { text: `, ${en.terrainPhrase[terrain]}, loses ${s(points, "point")} of maintainability.` },
  ],
  signalRegression: (name, cause, file, terrain) => [
    { text: name, tone: "file" },
    { text: ` (${cause}) on ` },
    { text: file, tone: "file" },
    { text: `, ${en.terrainPhrase[terrain]}.` },
  ],
  signalDependency: (name, added) => [
    { text: name, tone: "file" },
    { text: added ? " joins the dependencies." : " leaves the dependencies." },
  ],
  signalOthers: (count) => [{ text: ` ${count} other ${count > 1 ? "events" : "event"}.` }],
  signalTouched: (file, terrain) => [
    { text: file, tone: "file" },
    { text: `, ${en.terrainPhrase[terrain]}, is touched by the branch — without an event.` },
  ],
  signalNone: (count) => [
    { text: `No event, no dangerous ground: nothing the instruments see across ${s(count, "file")}.` },
  ],
  signalAllReviewed: (count) => [
    { text: count > 1 ? `Everything is reviewed: the branch's ${count} files.` : "Everything is reviewed: the branch's only file." },
  ],
  auditMark: "Mark reviewed",
  auditReviewed: "Reviewed",
  auditMarkTitle: (shortcut) => `Mark this file reviewed and move to the next (${shortcut})`,
  auditUndoTitle: "Undo the review of this file",
  auditProgress: (done, total) => `${done} / ${total} reviewed`,
  filterTodo: "To review",
  allReviewed: "Everything is reviewed.",
  noneReviewed: "No file reviewed yet.",
  filterReviewed: "Reviewed",
  retouchedTag: "retouched",
  retouchedTitle: "Retouched since your review: the mark fell",
  reviewedTitle: "Reviewed",
  acquittedFold: (count) => `Reviewed (${count})`,
  eventsAllReviewed: "No event left to review.",
  statsTab: "Statistics",
  statsTitle: "Branch statistics",
  statsClose: "Close the statistics",
  statsSummary: (count, base) =>
    `${s(count, "branch file")} scored by ast-metrics, compared to ${base ?? "the base"}. The rest of the project is context.`,
  statsPending: "Scores still computing…",
  statsAxisActivity: "activity (commits over 1 year, branch = 1) →",
  statsAxisComplexity: "complexity (cyclomatic) →",
  statsRiskCorner: "risk 100",
  statsScatterLabel: "Scatter plot: activity on the x axis, complexity on the y axis, one dot per file; the branch's files are colored, the top-right corner carries risk 100.",
  statsScatterHint: "dot size: dependent files · gray: the rest of the project · click: opens the file",
  statsDotTitle: (path, score) => `${path} — risk ${score}`,
  statsFile: "File",
  statsScore: "Risk",
  statsMaintainability: "MI",
  statsMaintainabilityTitle: "Maintainability index (below 85 is hard to maintain)",
  statsComplexity: "CC",
  statsComplexityTitle: "Cyclomatic complexity",
  statsLines: "Logical lines",
  statsLinesTitle: "Logical lines (comments and punctuation aside)",
  statsDependents: "Dependents",
  statsDependentsTitle: "Files that depend on this one",
  newDirTitle: "Folder created by the branch",
  newDir: "new",
  dirRatio: (shown, total) => `${shown} of ${total} file(s) changed`,
  noChangedFile: "No files changed on the branch.",
  empty: "Empty",
  containsChanged: "Contains changed files",
  quickOpenPlaceholder: "File name or path…",
  indexing: "Indexing files…",
  noFileMatches: "No matching file.",
  searchPlaceholder: "Search the code",
  matchCase: "Match case",
  onlyChangedSearchTitle: "Search only in files changed on the branch",
  onlyChangedSearch: "Changed only",
  typeMore: "Type at least 2 characters.",
  searching: "Searching…",
  noResult: "No results.",
  results: (count, truncated, files) => `${count}${truncated ? "+" : ""} ${count > 1 ? "results" : "result"} in ${s(files, "file")}`,
  linesAdded: (count) => `${s(count, "line")} added`,
  linesModified: (count, removed) => `${s(count, "line")} changed (${removed} before)`,
  linesDeleted: (count) => `${s(count, "line")} deleted here`,
  fileDeleted: "File deleted on the branch",
  codeReadOnly: "Code (read only)",
  close: "Close",
  closeTab: (name) => `Close ${name}`,
  closeOthers: "Close others",
  closeRight: "Close to the right",
  closeLeft: "Close to the left",
  closeAll: "Close all",
  binaryFile: (name) => `${name} is a binary file: it isn't shown.`,
  tooLarge: (name, size) => `${name} is ${size}: too large to preview.`,
  bytes: "B",
  kilobytes: "KB",
  megabytes: "MB",
};

export const t = language === "fr" ? fr : en;

/** Numbers in the chosen language's style: 12 345 or 12,345. */
export const formatNumber = (value: number) => value.toLocaleString(language === "fr" ? "fr-FR" : "en-US");
