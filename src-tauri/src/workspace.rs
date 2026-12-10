//! Accès en lecture seule au dossier ouvert.
//!
//! Aucune commande n'écrit sur le disque : Vigie observe le code, il ne l'édite pas.
//! Tous les chemins reçus du front sont relatifs au dossier ouvert et sont
//! vérifiés pour ne jamais en sortir.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use ignore::WalkBuilder;
use serde::Serialize;
use tauri::State;

use crate::i18n::tr;

/// Au-delà, le fichier n'est pas affiché (on prévient l'utilisateur).
pub(crate) const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
/// Garde-fou pour les très gros dépôts.
const MAX_LISTED_FILES: usize = 200_000;
const MAX_SEARCH_RESULTS: usize = 500;
/// Les fichiers plus gros que ça sont ignorés par la recherche texte.
const MAX_SEARCHED_FILE_BYTES: u64 = 1024 * 1024;
const PREVIEW_CHARS: usize = 240;

#[derive(Default)]
pub struct AppState {
    inner: Mutex<Workspace>,
}

#[derive(Default)]
struct Workspace {
    root: Option<PathBuf>,
    /// Liste de tous les fichiers, calculée à la demande puis gardée en cache.
    files: Option<Vec<String>>,
    /// Commit de référence des changements Git (le point où la branche a quitté sa base).
    merge_base: Option<String>,
}

impl AppState {
    /// Dossier ouvert et commit de référence Git (s'il a déjà été calculé).
    pub(crate) fn git_context(&self) -> Result<(PathBuf, Option<String>), String> {
        let workspace = self.inner.lock().map_err(lock_error)?;
        let root = workspace.root.clone().ok_or_else(|| tr("Aucun dossier ouvert", "No folder open").to_string())?;
        Ok((root, workspace.merge_base.clone()))
    }

    /// Mémorise le commit de référence, si le dossier n'a pas changé entre-temps.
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
    /// Numéro de ligne, à partir de 1.
    line: usize,
    /// Position dans la ligne, en unités UTF-16 (ce qu'attend CodeMirror).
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

/// Transforme un chemin relatif en chemin absolu, en refusant tout ce qui sort du dossier ouvert
/// (`..`, liens symboliques vers l'extérieur…).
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

/// Parcours qui respecte le .gitignore, montre les fichiers cachés mais jamais le dossier .git.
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

/// Extrait de ligne pour la liste de résultats : sans l'indentation, et recentré sur
/// l'occurrence quand elle est loin dans la ligne, pour qu'elle reste visible.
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

/// `vigie <dossier> [fichier]` : ouvre directement un dossier, et éventuellement un fichier.
#[tauri::command]
pub fn launch_args() -> LaunchArgs {
    let mut args = std::env::args().skip(1).filter(|arg| !arg.starts_with('-'));
    let workspace = args
        .next()
        .and_then(|path| PathBuf::from(path).canonicalize().ok())
        .filter(|path| path.is_dir())
        .map(|path| path.to_string_lossy().into_owned());
    let file = workspace.as_ref().and(args.next());
    LaunchArgs { workspace, file }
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

/// Contenu direct d'un dossier : sous-dossiers d'abord, puis fichiers, par ordre alphabétique.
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

/// Tous les fichiers du dossier (chemins relatifs), pour l'ouverture rapide.
/// `refresh` force un nouveau parcours, utile quand un agent a créé des fichiers.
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
    // Le dossier a pu changer pendant le parcours : on ne met en cache que s'il est toujours ouvert.
    if workspace.root.as_ref() == Some(&root) {
        workspace.files = Some(files.clone());
    }
    Ok(files)
}

/// Recherche d'un texte dans les fichiers (première occurrence par ligne).
/// `paths` limite la recherche à une liste de fichiers (par exemple ceux modifiés sur la branche).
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
    blocking(move || {
        let needle = if case_sensitive { query.clone() } else { query.to_lowercase() };
        let needle_length = needle.encode_utf16().count();
        let mut matches = Vec::new();

        let files: Box<dyn Iterator<Item = PathBuf>> = match paths {
            Some(paths) => Box::new(paths.into_iter().filter_map(|path| resolve(&root, &path).ok())),
            None => Box::new(
                walker(&root)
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
            let path = relative_to(&root, &file);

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
                    return Ok(SearchResult { matches, truncated: true });
                }
            }
        }
        Ok(SearchResult { matches, truncated: false })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_workspace() -> PathBuf {
        let root = std::env::temp_dir().join(format!("vigie-test-{}", std::process::id()));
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
