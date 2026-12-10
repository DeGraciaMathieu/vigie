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

export interface LaunchArgs {
  workspace: string | null;
  file: string | null;
}

/** Les seules commandes du backend : toutes en lecture. */
export const api = {
  launchArgs: () => invoke<LaunchArgs>("launch_args"),
  openWorkspace: (path: string) => invoke<WorkspaceInfo>("open_workspace", { path }),
  listDir: (path: string) => invoke<Entry[]>("list_dir", { path }),
  readFile: (path: string) => invoke<FileContent>("read_file", { path }),
  listFiles: (refresh = false) => invoke<string[]>("list_files", { refresh }),
  searchText: (query: string, caseSensitive: boolean) =>
    invoke<SearchResult>("search_text", { query, caseSensitive }),
};
