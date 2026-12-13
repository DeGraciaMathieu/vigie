import { invoke } from "@tauri-apps/api/core";

export interface WorkspaceInfo {
  root: string;
  name: string;
}

export interface Entry {
  name: string;
  /** Path relative to the open folder, always with "/". */
  path: string;
  isDir: boolean;
}

export interface FileContent {
  path: string;
  content: string;
  size: number;
  binary: boolean;
  tooLarge: boolean;
}

export interface SearchMatch {
  path: string;
  line: number;
  column: number;
  length: number;
  preview: string;
}

export interface SearchResult {
  matches: SearchMatch[];
  truncated: boolean;
}

export type ChangeStatus = "added" | "modified" | "deleted" | "renamed";

export interface FileChange {
  path: string;
  oldPath: string | null;
  status: ChangeStatus;
  additions: number | null;
  deletions: number | null;
  /** Modified but not committed yet (or not tracked by Git yet). */
  uncommitted: boolean;
}

export interface GitChanges {
  isRepo: boolean;
  message: string | null;
  branch: string | null;
  base: string | null;
  mergeBase: string | null;
  commits: number;
  changes: FileChange[];
  availableBases: string[];
}

export type ReviewSeverity = "high" | "medium" | "low";

/** A quality regression or improvement reported by ast-metrics. */
export interface ReviewFinding {
  kind: "regression" | "improvement";
  severity: ReviewSeverity;
  rule: string;
  /** Path relative to the open folder, like FileChange. */
  file: string;
  line: number | null;
  /** The function concerned, when the finding targets one. */
  subject: string | null;
  message: string;
  suggestion: string | null;
  before: number | null;
  after: number | null;
}

export interface ReviewSummary {
  filesChanged: number;
  filesAdded: number;
  filesDeleted: number;
  high: number;
  medium: number;
  low: number;
  improvements: number;
}

/** What `ast-metrics review` found on the branch, compared with the merge-base. */
export interface Review {
  methodologyVersion: string;
  baseRef: string;
  summary: ReviewSummary;
  regressions: ReviewFinding[];
  improvements: ReviewFinding[];
}

/** Composite risk of a file: hotspot (activity × complexity) weighted by incoming coupling. */
export interface RiskScore {
  /** Path relative to the open folder, like FileChange. */
  file: string;
  /** 0–100, absolute: 100 = as complex and as active as the project gets. */
  score: number;
  /** 0–1: how close the file sits to the busiest, most complex corner. */
  hotspot: number;
  /** 0.5–1: the incoming-coupling weight applied to the hotspot. */
  weight: number;
  /** The branch touches this file, so it counts as fully active. */
  onBranch: boolean;
  /** Commits touching the file over the last year, and the project's max. */
  commits: number;
  maxCommits: number;
  /** Cyclomatic complexity, and the project's max. */
  cyclomatic: number;
  maxCyclomatic: number;
  /** Files depending on this one, and the project's max. */
  afferent: number;
  maxAfferent: number;
  /** Files this one depends on. */
  efferent: number;
  /** Lines of the file, and the logical ones among them. */
  loc: number;
  lloc: number;
  /** Maintainability index (ast-metrics' 0–100 scale), when reported. */
  maintainability: number | null;
  /** Halstead measures, when the report carries them. */
  halsteadVolume: number | null;
  halsteadDifficulty: number | null;
  halsteadEffort: number | null;
}

/** A dependency the branch added, removed or moved in a manifest. */
export interface DependencyChange {
  /** The manifest's path relative to the open folder, like FileChange. */
  manifest: string;
  name: string;
  kind: "added" | "removed" | "updated";
  /** Version constraints as written in the manifest, never resolved. */
  before: string | null;
  after: string | null;
  /** Declared for development only (require-dev, devDependencies…). */
  dev: boolean;
}

export interface Hunk {
  kind: "added" | "modified" | "deleted";
  /** Lines of the current file, starting at 1. */
  from: number;
  to: number;
  removed: number;
}

export interface LaunchArgs {
  workspace: string | null;
  file: string | null;
}

/** The backend's only commands: all read-only. */
export const api = {
  setLanguage: (language: string) => invoke<void>("set_language", { language }),
  launchArgs: () => invoke<LaunchArgs>("launch_args"),
  openWorkspace: (path: string) => invoke<WorkspaceInfo>("open_workspace", { path }),
  listDir: (path: string) => invoke<Entry[]>("list_dir", { path }),
  readFile: (path: string) => invoke<FileContent>("read_file", { path }),
  listFiles: (refresh = false) => invoke<string[]>("list_files", { refresh }),
  searchText: (query: string, caseSensitive: boolean, paths: string[] | null = null) =>
    invoke<SearchResult>("search_text", { query, caseSensitive, paths }),
  gitChanges: (base: string | null) => invoke<GitChanges>("git_changes", { base }),
  fileHunks: (path: string, oldPath: string | null) => invoke<Hunk[]>("file_hunks", { path, oldPath }),
  codeReview: () => invoke<Review>("code_review"),
  riskScores: () => invoke<RiskScore[]>("risk_scores"),
  baseFile: (path: string) => invoke<FileContent>("base_file", { path }),
  dependencySurface: () => invoke<DependencyChange[]>("dependency_surface"),
};
