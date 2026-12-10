import { invoke } from "@tauri-apps/api/core";

export interface WorkspaceInfo {
  root: string;
  name: string;
}

export interface Entry {
  name: string;
  /** Chemin relatif au dossier ouvert, toujours avec des « / ». */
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
  /** Modifié mais pas encore commité (ou pas encore suivi par Git). */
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

export interface Hunk {
  kind: "added" | "modified" | "deleted";
  /** Lignes du fichier actuel, à partir de 1. */
  from: number;
  to: number;
  removed: number;
}

export interface LaunchArgs {
  workspace: string | null;
  file: string | null;
}

/** Les seules commandes du backend : toutes en lecture. */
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
  baseFile: (path: string) => invoke<FileContent>("base_file", { path }),
};
