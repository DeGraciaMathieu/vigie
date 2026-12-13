//! Read-only access to the open folder.
//!
//! No command writes to disk: Vigie watches the code, it doesn't edit it.
//! Every path received from the front end is relative to the open folder and is
//! checked so it never leaves it.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use ignore::WalkBuilder;
use serde::Serialize;
use tauri::State;

use crate::i18n::tr;

/// Beyond this, the file isn't shown (the user is told).
pub(crate) const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
/// Safeguard for very large repositories.
const MAX_LISTED_FILES: usize = 200_000;
const MAX_SEARCH_RESULTS: usize = 500;
/// Files larger than this are skipped by the text search.
const MAX_SEARCHED_FILE_BYTES: u64 = 1024 * 1024;
const PREVIEW_CHARS: usize = 240;

#[derive(Default)]
pub struct AppState {
    inner: Mutex<Workspace>,
}

#[derive(Default)]
struct Workspace {
    root: Option<PathBuf>,
    /// List of every file, computed on demand then cached.
    files: Option<Vec<String>>,
    /// Reference commit for Git changes (the point where the branch left its base).
    merge_base: Option<String>,
}

impl AppState {
    /// Open folder and Git reference commit (if already computed).
    pub(crate) fn git_context(&self) -> Result<(PathBuf, Option<String>), String> {
        let workspace = self.inner.lock().map_err(lock_error)?;
        let root = workspace.root.clone().ok_or_else(|| tr("Aucun dossier ouvert", "No folder open").to_string())?;
        Ok((root, workspace.merge_base.clone()))
    }

    /// Stores the reference commit, if the folder hasn't changed in the meantime.
    pub(crate) fn set_merge_base(&self, root: &Path, merge_base: Option<String>) -> Result<(), String> {
        let mut workspace = self.inner.lock().map_err(lock_error)?;
        if workspace.root.as_deref() == Some(root) {
            workspace.merge_base = merge_base;
        }
        Ok(())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    root: String,
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    name: String,
    path: String,
    is_dir: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContent {
    pub(crate) path: String,
    pub(crate) content: String,
    pub(crate) size: u64,
    pub(crate) binary: bool,
    pub(crate) too_large: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    path: String,
    /// Line number, starting at 1.
    line: usize,
    /// Position in the line, in UTF-16 units (what CodeMirror expects).
    column: usize,
    length: usize,
    preview: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    matches: Vec<SearchMatch>,
    truncated: bool,
}

pub(crate) fn lock_error<T>(_: T) -> String {
    tr("état interne indisponible", "internal state unavailable").to_string()
}

pub(crate) fn current_root(state: &State<'_, AppState>) -> Result<PathBuf, String> {
    state
        .inner
        .lock()
        .map_err(lock_error)?
        .root
        .clone()
        .ok_or_else(|| tr("Aucun dossier ouvert", "No folder open").to_string())
}

/// Turns a relative path into an absolute one, refusing anything that leaves the open folder
/// (`..`, symbolic links pointing outside…).
pub(crate) fn resolve(root: &Path, relative_path: &str) -> Result<PathBuf, String> {
    let candidate = if relative_path.is_empty() {
        root.to_path_buf()
    } else {
        root.join(relative_path)
    };
    let real = candidate
        .canonicalize()
        .map_err(|error| format!("{relative_path}{}{error}", tr(" : ", ": ")))?;
    if !real.starts_with(root) {
        return Err(tr("Ce chemin sort du dossier ouvert", "This path leaves the open folder").to_string());
    }
    Ok(real)
}

fn relative_to(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

/// Walk that respects .gitignore, shows hidden files but never the .git folder.
fn walker(dir: &Path) -> WalkBuilder {
    let mut builder = WalkBuilder::new(dir);
    builder
        .hidden(false)
        .git_ignore(true)
        .git_exclude(true)
        .git_global(false)
        .require_git(false)
        .filter_entry(|entry| entry.file_name() != ".git");
    builder
}

pub(crate) fn looks_binary(bytes: &[u8]) -> bool {
    bytes.iter().take(8000).any(|byte| *byte == 0)
}

/// Line excerpt for the results list: without indentation, and centred on
/// the match when it's far into the line, so it stays visible.
fn preview_around(line: &str, match_char: usize) -> String {
    const CONTEXT_BEFORE: usize = 24;
    let chars: Vec<char> = line.trim_end().chars().collect();
    let indent = chars.iter().take_while(|char| char.is_whitespace()).count();
    let start = match_char.saturating_sub(CONTEXT_BEFORE).max(indent);
    let excerpt: String = chars.iter().skip(start).take(PREVIEW_CHARS).collect();
    if start > indent {
        format!("…{excerpt}")
    } else {
        excerpt
    }
}

fn is_file(entry: &ignore::DirEntry) -> bool {
    entry.file_type().is_some_and(|kind| kind.is_file())
}

pub(crate) async fn blocking<T, F>(work: F) -> Result<T, String>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchArgs {
    workspace: Option<String>,
    file: Option<String>,
}

/// `vigie <folder> [file]`: opens a folder directly, and optionally a file.
#[tauri::command]
pub fn launch_args() -> LaunchArgs {
    let mut args = std::env::args().skip(1).filter(|arg| !arg.starts_with('-'));
    let caller = caller_dir(
        std::env::var_os("INIT_CWD").map(PathBuf::from),
        std::env::var_os("PWD").map(PathBuf::from),
        std::env::current_dir().ok(),
    );
    let workspace = args
        .next()
        .and_then(|path| resolve_from(caller.as_deref(), &path).canonicalize().ok())
        .filter(|path| path.is_dir())
        .map(|path| path.to_string_lossy().into_owned());
    let file = workspace.as_ref().and(args.next());
    LaunchArgs { workspace, file }
}

/// The folder the user typed the command in. `tauri dev` runs the app from
/// `src-tauri/`, so the process's own directory would turn `.` into that
/// subfolder: npm's `INIT_CWD`, then the shell's `PWD`, keep the user's.
fn caller_dir(init_cwd: Option<PathBuf>, pwd: Option<PathBuf>, current: Option<PathBuf>) -> Option<PathBuf> {
    [init_cwd, pwd]
        .into_iter()
        .flatten()
        .find(|dir| dir.is_absolute() && dir.is_dir())
        .or(current)
}

/// A relative argument is read from the caller's folder; an absolute one as is.
fn resolve_from(caller: Option<&Path>, arg: &str) -> PathBuf {
    let path = PathBuf::from(arg);
    match caller {
        Some(dir) if path.is_relative() => dir.join(path),
        _ => path,
    }
}

#[tauri::command]
pub fn open_workspace(state: State<'_, AppState>, path: String) -> Result<WorkspaceInfo, String> {
    let root = PathBuf::from(&path)
        .canonicalize()
        .map_err(|error| format!("{path}{}{error}", tr(" : ", ": ")))?;
    if !root.is_dir() {
        return Err(tr("Ce chemin n'est pas un dossier", "This path isn't a folder").to_string());
    }
    let name = root
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| root.to_string_lossy().into_owned());

    let mut workspace = state.inner.lock().map_err(lock_error)?;
    workspace.root = Some(root.clone());
    workspace.files = None;
    workspace.merge_base = None;

    Ok(WorkspaceInfo {
        root: root.to_string_lossy().into_owned(),
        name,
    })
}

/// Direct content of a folder: subfolders first, then files, in alphabetical order.
#[tauri::command]
pub async fn list_dir(state: State<'_, AppState>, path: String) -> Result<Vec<Entry>, String> {
    let root = current_root(&state)?;
    blocking(move || {
        let dir = resolve(&root, &path)?;
        let mut entries: Vec<Entry> = walker(&dir)
            .max_depth(Some(1))
            .build()
            .filter_map(Result::ok)
            .filter(|entry| entry.depth() == 1)
            .map(|entry| Entry {
                name: entry.file_name().to_string_lossy().into_owned(),
                path: relative_to(&root, entry.path()),
                is_dir: entry.file_type().is_some_and(|kind| kind.is_dir()),
            })
            .collect();
        entries.sort_by(|a, b| {
            b.is_dir
                .cmp(&a.is_dir)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(entries)
    })
    .await
}

#[tauri::command]
pub async fn read_file(state: State<'_, AppState>, path: String) -> Result<FileContent, String> {
    let root = current_root(&state)?;
    blocking(move || {
        let file = resolve(&root, &path)?;
        let metadata = fs::metadata(&file).map_err(|error| error.to_string())?;
        if !metadata.is_file() {
            return Err(tr("Ce n'est pas un fichier", "This isn't a file").to_string());
        }
        let size = metadata.len();
        if size > MAX_FILE_BYTES {
            return Ok(FileContent { path, content: String::new(), size, binary: false, too_large: true });
        }
        let bytes = fs::read(&file).map_err(|error| error.to_string())?;
        if looks_binary(&bytes) {
            return Ok(FileContent { path, content: String::new(), size, binary: true, too_large: false });
        }
        let content = String::from_utf8_lossy(&bytes).into_owned();
        Ok(FileContent { path, content, size, binary: false, too_large: false })
    })
    .await
}

/// Every file in the folder (relative paths), for quick open.
/// `refresh` forces a new walk, useful when an agent has created files.
#[tauri::command]
pub async fn list_files(state: State<'_, AppState>, refresh: bool) -> Result<Vec<String>, String> {
    let root = {
        let workspace = state.inner.lock().map_err(lock_error)?;
        if let (false, Some(files)) = (refresh, &workspace.files) {
            return Ok(files.clone());
        }
        workspace.root.clone().ok_or_else(|| tr("Aucun dossier ouvert", "No folder open").to_string())?
    };

    let walk_root = root.clone();
    let files = blocking(move || {
        let mut files: Vec<String> = walker(&walk_root)
            .build()
            .filter_map(Result::ok)
            .filter(is_file)
            .take(MAX_LISTED_FILES)
            .map(|entry| relative_to(&walk_root, entry.path()))
            .collect();
        files.sort();
        Ok(files)
    })
    .await?;

    let mut workspace = state.inner.lock().map_err(lock_error)?;
    // The folder may have changed during the walk: we only cache if it's still open.
    if workspace.root.as_ref() == Some(&root) {
        workspace.files = Some(files.clone());
    }
    Ok(files)
}

/// Searches for text in the files (first match per line).
/// `paths` limits the search to a list of files (for example those changed on the branch).
#[tauri::command]
pub async fn search_text(
    state: State<'_, AppState>,
    query: String,
    case_sensitive: bool,
    paths: Option<Vec<String>>,
) -> Result<SearchResult, String> {
    if query.is_empty() {
        return Ok(SearchResult { matches: Vec::new(), truncated: false });
    }
    let root = current_root(&state)?;
    blocking(move || Ok(search_in(&root, &query, case_sensitive, paths))).await
}

/// The search itself, kept apart from the Tauri plumbing so the feature is testable.
fn search_in(root: &Path, query: &str, case_sensitive: bool, paths: Option<Vec<String>>) -> SearchResult {
    {
        let needle = if case_sensitive { query.to_string() } else { query.to_lowercase() };
        let needle_length = needle.encode_utf16().count();
        let mut matches = Vec::new();

        let files: Box<dyn Iterator<Item = PathBuf>> = match paths {
            Some(paths) => Box::new(paths.into_iter().filter_map(|path| resolve(root, &path).ok())),
            None => Box::new(
                walker(root)
                    .build()
                    .filter_map(Result::ok)
                    .filter(is_file)
                    .map(|entry| entry.into_path()),
            ),
        };

        for file in files {
            let small_enough = fs::metadata(&file)
                .is_ok_and(|metadata| metadata.is_file() && metadata.len() <= MAX_SEARCHED_FILE_BYTES);
            if !small_enough {
                continue;
            }
            let Ok(bytes) = fs::read(&file) else { continue };
            if looks_binary(&bytes) {
                continue;
            }
            let text = String::from_utf8_lossy(&bytes);
            let path = relative_to(root, &file);

            for (index, line) in text.lines().enumerate() {
                let haystack = if case_sensitive { line.to_string() } else { line.to_lowercase() };
                let Some(byte_offset) = haystack.find(&needle) else { continue };
                let match_char = haystack[..byte_offset].chars().count();
                matches.push(SearchMatch {
                    path: path.clone(),
                    line: index + 1,
                    column: haystack[..byte_offset].encode_utf16().count(),
                    length: needle_length,
                    preview: preview_around(line, match_char),
                });
                if matches.len() >= MAX_SEARCH_RESULTS {
                    return SearchResult { matches, truncated: true };
                }
            }
        }
        SearchResult { matches, truncated: false }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_relative_launch_path_is_read_from_the_callers_folder() {
        let project = std::env::temp_dir().canonicalize().unwrap();
        let subfolder = project.join("vigie-launch-sub");
        std::fs::create_dir_all(&subfolder).unwrap();
        // `tauri dev`: the process runs in a subfolder, npm and the shell know better.
        let caller = super::caller_dir(Some(project.clone()), Some(subfolder.clone()), Some(subfolder.clone()));
        assert_eq!(caller.as_deref(), Some(project.as_path()));
        assert_eq!(super::resolve_from(caller.as_deref(), ".").canonicalize().unwrap(), project);
        // No npm: the shell's folder; nothing usable: the process's own.
        assert_eq!(super::caller_dir(None, Some(project.clone()), Some(subfolder.clone())), Some(project.clone()));
        assert_eq!(super::caller_dir(Some("relative".into()), None, Some(subfolder.clone())), Some(subfolder.clone()));
        // An absolute argument ignores the caller.
        assert_eq!(super::resolve_from(Some(&subfolder), "/opt"), std::path::PathBuf::from("/opt"));
        std::fs::remove_dir(&subfolder).unwrap();
    }

    use super::*;

    /// One folder per call: the tests run in parallel, a shared folder would be
    /// wiped by one test while another reads it.
    fn unique_dir(prefix: &str) -> PathBuf {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let index = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        std::env::temp_dir().join(format!("{prefix}-{}-{index}", std::process::id()))
    }

    fn sample_workspace() -> PathBuf {
        let root = unique_dir("vigie-test");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("app/Models")).unwrap();
        fs::create_dir_all(root.join("vendor/acme")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".gitignore"), "vendor/\n").unwrap();
        fs::write(root.join("app/Models/User.php"), "<?php\nclass User {}\n").unwrap();
        fs::write(root.join("vendor/acme/Lib.php"), "<?php\n").unwrap();
        fs::write(root.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        root.canonicalize().unwrap()
    }

    #[test]
    fn refuses_paths_outside_the_workspace() {
        let root = sample_workspace();
        assert!(resolve(&root, "app/Models/User.php").is_ok());
        assert!(resolve(&root, "../").is_err());
        assert!(resolve(&root, "app/../../etc").is_err());
    }

    #[test]
    fn walk_respects_gitignore_and_hides_git_folder() {
        let root = sample_workspace();
        let files: Vec<String> = walker(&root)
            .build()
            .filter_map(Result::ok)
            .filter(is_file)
            .map(|entry| relative_to(&root, entry.path()))
            .collect();
        assert!(files.contains(&"app/Models/User.php".to_string()));
        assert!(files.contains(&".gitignore".to_string()));
        assert!(!files.iter().any(|file| file.starts_with("vendor/")));
        assert!(!files.iter().any(|file| file.starts_with(".git/")));
    }

    fn search_sample() -> PathBuf {
        let root = unique_dir("vigie-search");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("app")).unwrap();
        fs::create_dir_all(root.join("vendor")).unwrap();
        fs::write(root.join(".gitignore"), "vendor/\n").unwrap();
        fs::write(root.join("app/User.php"), "<?php\nclass User {\n    protected $fillable = ['name'];\n}\n").unwrap();
        fs::write(root.join("app/Post.php"), "<?php\nclass Post {}\n").unwrap();
        fs::write(root.join("vendor/Lib.php"), "<?php\nclass Hidden {}\n").unwrap();
        fs::write(root.join("logo.png"), b"class\0class").unwrap();
        root.canonicalize().unwrap()
    }

    /// The ⌘⇧F feature, end to end: what the user types is found where Git
    /// would look, with its position and a readable preview.
    #[test]
    fn searches_the_folder_like_the_user() {
        let root = search_sample();

        // Case does not matter by default; ignored folders and binary files stay out.
        let result = search_in(&root, "CLASS", false, None);
        let paths: Vec<&str> = result.matches.iter().map(|hit| hit.path.as_str()).collect();
        assert!(paths.contains(&"app/User.php"), "{paths:?}");
        assert!(paths.contains(&"app/Post.php"));
        assert!(!paths.iter().any(|path| path.starts_with("vendor/")));
        assert!(!paths.contains(&"logo.png"));
        assert!(!result.truncated);

        // A match knows its place and shows it.
        let user = result.matches.iter().find(|hit| hit.path == "app/User.php").unwrap();
        assert_eq!((user.line, user.column, user.length), (2, 0, 5));
        assert!(user.preview.contains("class User"));

        // Match case honours the case.
        assert!(search_in(&root, "CLASS", true, None).matches.is_empty());
        assert_eq!(search_in(&root, "fillable", true, None).matches.len(), 1);

        // Restricted to given files, the way "changed only" works.
        let restricted = search_in(&root, "class", false, Some(vec!["app/Post.php".to_string()]));
        assert_eq!(restricted.matches.len(), 1);
        assert_eq!(restricted.matches[0].path, "app/Post.php");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn preview_keeps_the_match_visible() {
        let line = "    use Illuminate\\Database\\Eloquent\\Attributes\\Fillable;";
        let column = line.find("Fillable").unwrap();
        let preview = preview_around(line, column);
        assert!(preview.starts_with('…'));
        assert!(preview.contains("Fillable"));
        assert_eq!(preview_around("    short line", 4), "short line");
    }

    #[test]
    fn detects_binary_content() {
        assert!(looks_binary(b"PNG\0\0data"));
        assert!(!looks_binary("<?php echo 'é';".as_bytes()));
    }
}
