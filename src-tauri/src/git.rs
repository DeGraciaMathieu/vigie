//! What changed on the branch, as seen by Git.
//!
//! We compare the working copy (branch commits + uncommitted changes
//! + new files) with the point where the branch left its base: the merge-base.
//! That's what a pull request would show, plus the agent's work in progress.
//!
//! We call the `git` command rather than a library: that's exactly Git's
//! behaviour (renames, .gitignore, subfolders), without reimplementing anything.
//! Every command is read-only, and `GIT_OPTIONAL_LOCKS=0` avoids taking the
//! index lock, so we never get in the way of an agent committing at the same time.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::process::Command;

use serde::Serialize;
use tauri::State;

use crate::i18n::tr;
use crate::workspace::{blocking, looks_binary, resolve, AppState, FileContent, MAX_FILE_BYTES};

const DEFAULT_BASE_NAMES: [&str; 3] = ["main", "master", "develop"];
const MAX_LISTED_REFS: usize = 100;

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ChangeStatus {
    Added,
    Modified,
    Deleted,
    Renamed,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    path: String,
    /// Old path, for a renamed file.
    old_path: Option<String>,
    status: ChangeStatus,
    /// None for a binary file.
    additions: Option<u32>,
    deletions: Option<u32>,
    /// The file has uncommitted changes (or isn't tracked by Git yet).
    uncommitted: bool,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitChanges {
    is_repo: bool,
    /// Explanation when we can't compare (not a repository, Git missing…).
    message: Option<String>,
    branch: Option<String>,
    /// Reference compared with (main, origin/main…).
    base: Option<String>,
    merge_base: Option<String>,
    /// Number of branch commits since the merge-base.
    commits: u32,
    changes: Vec<FileChange>,
    /// Branches offered in the "compare with" selector.
    available_bases: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum HunkKind {
    Added,
    Modified,
    Deleted,
}

/// A block of changes in the current file, as line numbers (starting at 1).
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Hunk {
    kind: HunkKind,
    from: u32,
    to: u32,
    /// Lines removed at this spot.
    removed: u32,
}

pub(crate) fn git(root: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let output = Command::new("git")
        .args(["-c", "core.quotepath=off", "--no-pager"])
        .args(args)
        .current_dir(root)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|error| format!("{}{error}", tr("Git est introuvable : ", "Git not found: ")))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(output.stdout)
}

fn git_text(root: &Path, args: &[&str]) -> Result<String, String> {
    Ok(String::from_utf8_lossy(&git(root, args)?).trim().to_string())
}

fn ref_exists(root: &Path, name: &str) -> bool {
    !name.starts_with('-') && git(root, &["rev-parse", "--verify", "--quiet", &format!("{name}^{{commit}}")]).is_ok()
}

fn is_ancestor(root: &Path, ancestor: &str, descendant: &str) -> bool {
    git(root, &["merge-base", "--is-ancestor", ancestor, descendant]).is_ok()
}

/// Guesses the reference branch: the one origin/HEAD points to, otherwise main, master, develop.
/// Between `main` and `origin/main`, we take the most recent one, so that what was merged
/// into the base since the last pull doesn't count as "changed".
fn default_base(root: &Path) -> Option<String> {
    let mut names: Vec<String> = Vec::new();
    if let Ok(remote_head) = git_text(root, &["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]) {
        if let Some(name) = remote_head.strip_prefix("origin/") {
            names.push(name.to_string());
        }
    }
    names.extend(DEFAULT_BASE_NAMES.iter().map(|name| name.to_string()));

    for name in names {
        let remote = format!("origin/{name}");
        match (ref_exists(root, &name), ref_exists(root, &remote)) {
            (true, true) if is_ancestor(root, &name, &remote) => return Some(remote),
            (true, _) => return Some(name),
            (false, true) => return Some(remote),
            (false, false) => continue,
        }
    }
    None
}

fn available_bases(root: &Path) -> Vec<String> {
    git_text(root, &["for-each-ref", "--format=%(refname:short)", "--sort=-committerdate", "refs/heads", "refs/remotes"])
        .map(|text| {
            text.lines()
                .filter(|name| !name.ends_with("/HEAD") && !name.is_empty() && !name.contains(' '))
                .take(MAX_LISTED_REFS)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

pub(crate) fn split_nul(bytes: &[u8]) -> Vec<String> {
    bytes
        .split(|byte| *byte == 0)
        .filter(|part| !part.is_empty())
        .map(|part| String::from_utf8_lossy(part).into_owned())
        .collect()
}

/// `git diff --name-status -z`: "M\0path\0", or "R087\0old\0new\0" for a rename.
fn parse_name_status(tokens: &[String]) -> Vec<(ChangeStatus, Option<String>, String)> {
    let mut result = Vec::new();
    let mut iter = tokens.iter();
    while let Some(code) = iter.next() {
        let status = match code.chars().next() {
            Some('A') | Some('C') => ChangeStatus::Added,
            Some('D') => ChangeStatus::Deleted,
            Some('R') => ChangeStatus::Renamed,
            _ => ChangeStatus::Modified,
        };
        if code.starts_with('R') || code.starts_with('C') {
            let (Some(old), Some(new)) = (iter.next(), iter.next()) else { break };
            let old_path = (status == ChangeStatus::Renamed).then(|| old.clone());
            result.push((status, old_path, new.clone()));
        } else if let Some(path) = iter.next() {
            result.push((status, None, path.clone()));
        }
    }
    result
}

/// `git diff --numstat -z`: "additions\tdeletions\tpath\0", or for a rename
/// "additions\tdeletions\t\0old\0new\0". "-" for a binary file.
fn parse_numstat(tokens: &[String]) -> HashMap<String, (Option<u32>, Option<u32>)> {
    let mut result = HashMap::new();
    let mut iter = tokens.iter();
    while let Some(record) = iter.next() {
        let mut fields = record.splitn(3, '\t');
        let additions = fields.next().and_then(|value| value.parse().ok());
        let deletions = fields.next().and_then(|value| value.parse().ok());
        let path = match fields.next() {
            Some(path) if !path.is_empty() => path.to_string(),
            _ => {
                let _old = iter.next();
                match iter.next() {
                    Some(new) => new.clone(),
                    None => break,
                }
            }
        };
        result.insert(path, (additions, deletions));
    }
    result
}

/// "@@ -a,b +c,d @@" headers from `git diff -U0` → line blocks in the current file.
fn parse_hunks(diff: &str) -> Vec<Hunk> {
    fn range(text: &str) -> Option<(u32, u32)> {
        let mut parts = text.splitn(2, ',');
        let start = parts.next()?.parse().ok()?;
        let count = match parts.next() {
            Some(count) => count.parse().ok()?,
            None => 1,
        };
        Some((start, count))
    }

    diff.lines()
        .filter_map(|line| {
            let rest = line.strip_prefix("@@ -")?;
            let mut parts = rest.split(' ');
            let (_, removed) = range(parts.next()?)?;
            let (start, added) = range(parts.next()?.strip_prefix('+')?)?;
            Some(if added == 0 {
                // Lines deleted between line `start` and the next one.
                let line = start.max(1);
                Hunk { kind: HunkKind::Deleted, from: line, to: line, removed }
            } else {
                let kind = if removed == 0 { HunkKind::Added } else { HunkKind::Modified };
                Hunk { kind, from: start, to: start + added - 1, removed }
            })
        })
        .collect()
}

fn count_lines(bytes: &[u8]) -> u32 {
    if bytes.is_empty() {
        return 0;
    }
    let newlines = bytes.iter().filter(|byte| **byte == b'\n').count() as u32;
    if bytes.ends_with(b"\n") { newlines } else { newlines + 1 }
}

/// Lines of an untracked text file (None if it's binary or too large).
fn untracked_lines(root: &Path, path: &str) -> Option<u32> {
    let file = resolve(root, path).ok()?;
    if fs::metadata(&file).ok()?.len() > MAX_FILE_BYTES {
        return None;
    }
    let bytes = fs::read(file).ok()?;
    (!looks_binary(&bytes)).then(|| count_lines(&bytes))
}

/// A relative path received from the front end, before passing it to Git.
fn safe_relative(path: &str) -> Result<&str, String> {
    let suspicious = path.is_empty()
        || path.starts_with('/')
        || path.starts_with('-')
        || path.contains('\\')
        || path.split('/').any(|segment| segment == "..");
    if suspicious {
        Err(format!("{}{path}", tr("Chemin refusé : ", "Path refused: ")))
    } else {
        Ok(path)
    }
}

fn compute_changes(root: &Path, requested_base: Option<String>) -> GitChanges {
    if git(root, &["rev-parse", "--is-inside-work-tree"]).is_err() {
        return GitChanges {
            message: Some(
                tr(
                    "Ce dossier n'est pas un dépôt Git (ou Git n'est pas installé).",
                    "This folder isn't a Git repository (or Git isn't installed).",
                )
                .to_string(),
            ),
            ..GitChanges::default()
        };
    }
    let has_commits = ref_exists(root, "HEAD");
    let branch = git_text(root, &["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|name| if name == "HEAD" { git_text(root, &["rev-parse", "--short", "HEAD"]).unwrap_or(name) } else { name });

    let base = requested_base.filter(|name| ref_exists(root, name)).or_else(|| default_base(root));
    let merge_base = match &base {
        Some(base) if has_commits => git_text(root, &["merge-base", "HEAD", base]).ok(),
        _ => None,
    };
    // Without a shared base, we at least show the uncommitted work.
    let reference = merge_base.clone().or_else(|| has_commits.then(|| "HEAD".to_string()));

    let mut message = None;
    if base.is_none() {
        message = Some(
            tr(
                "Aucune branche main ou master trouvée : seules les modifications non commitées sont affichées.",
                "No main or master branch found: only uncommitted changes are shown.",
            )
            .to_string(),
        );
    } else if merge_base.is_none() && has_commits {
        message = Some(
            tr(
                "Pas d'historique commun avec la base : seules les modifications non commitées sont affichées.",
                "No shared history with the base: only uncommitted changes are shown.",
            )
            .to_string(),
        );
    }

    let mut changes = Vec::new();
    let mut seen = HashSet::new();
    if let Some(reference) = &reference {
        let uncommitted: HashSet<String> = git(root, &["diff", "--relative", "--name-only", "-z", "HEAD"])
            .map(|bytes| split_nul(&bytes).into_iter().collect())
            .unwrap_or_default();
        let stats = git(root, &["diff", "--relative", "-M", "--numstat", "-z", reference])
            .map(|bytes| parse_numstat(&split_nul(&bytes)))
            .unwrap_or_default();
        let entries = git(root, &["diff", "--relative", "-M", "--name-status", "-z", reference])
            .map(|bytes| parse_name_status(&split_nul(&bytes)))
            .unwrap_or_default();

        for (status, old_path, path) in entries {
            let (additions, deletions) = stats.get(&path).copied().unwrap_or((None, None));
            let is_uncommitted = uncommitted.contains(&path)
                || old_path.as_ref().is_some_and(|old| uncommitted.contains(old));
            seen.insert(path.clone());
            changes.push(FileChange { path, old_path, status, additions, deletions, uncommitted: is_uncommitted });
        }
    }

    // Files created but not yet added to Git: typically an agent's work in progress.
    if let Ok(bytes) = git(root, &["ls-files", "--others", "--exclude-standard", "-z"]) {
        for path in split_nul(&bytes) {
            if seen.contains(&path) {
                continue;
            }
            let lines = untracked_lines(root, &path);
            changes.push(FileChange {
                additions: lines,
                deletions: lines.map(|_| 0),
                path,
                old_path: None,
                status: ChangeStatus::Added,
                uncommitted: true,
            });
        }
    }
    changes.sort_by(|a, b| a.path.cmp(&b.path));

    let commits = match &merge_base {
        Some(merge_base) => git_text(root, &["rev-list", "--count", &format!("{merge_base}..HEAD")])
            .ok()
            .and_then(|count| count.parse().ok())
            .unwrap_or(0),
        None => 0,
    };

    GitChanges {
        is_repo: true,
        message,
        branch,
        base,
        merge_base: reference,
        commits,
        changes,
        available_bases: available_bases(root),
    }
}

/// Files changed on the branch compared with `base` (guessed if missing).
#[tauri::command]
pub async fn git_changes(state: State<'_, AppState>, base: Option<String>) -> Result<GitChanges, String> {
    let (root, _) = state.git_context()?;
    let walk_root = root.clone();
    let changes = blocking(move || Ok(compute_changes(&walk_root, base))).await?;
    state.set_merge_base(&root, changes.merge_base.clone())?;
    Ok(changes)
}

/// Lines added, modified or deleted in a file, compared with the merge-base.
#[tauri::command]
pub async fn file_hunks(
    state: State<'_, AppState>,
    path: String,
    old_path: Option<String>,
) -> Result<Vec<Hunk>, String> {
    let (root, merge_base) = state.git_context()?;
    let Some(merge_base) = merge_base else { return Ok(Vec::new()) };
    blocking(move || {
        let path = safe_relative(&path)?.to_string();
        let untracked = git(&root, &["ls-files", "--others", "--exclude-standard", "-z", "--", &path])
            .is_ok_and(|bytes| !bytes.is_empty());
        if untracked {
            return Ok(match untracked_lines(&root, &path) {
                Some(lines) if lines > 0 => vec![Hunk { kind: HunkKind::Added, from: 1, to: lines, removed: 0 }],
                _ => Vec::new(),
            });
        }
        let mut args = vec!["diff", "--relative", "--no-color", "--no-ext-diff", "-U0", "-M", merge_base.as_str(), "--"];
        if let Some(old_path) = &old_path {
            args.push(safe_relative(old_path)?);
        }
        args.push(&path);
        let diff = git(&root, &args)?;
        Ok(parse_hunks(&String::from_utf8_lossy(&diff)))
    })
    .await
}

/// Content of a file as it was at the merge-base (for a file deleted on the branch).
#[tauri::command]
pub async fn base_file(state: State<'_, AppState>, path: String) -> Result<FileContent, String> {
    let (root, merge_base) = state.git_context()?;
    let merge_base = merge_base.ok_or_else(|| tr("Pas de version de référence", "No reference version").to_string())?;
    blocking(move || {
        let relative = safe_relative(&path)?;
        let bytes = git(&root, &["show", &format!("{merge_base}:./{relative}")])?;
        let size = bytes.len() as u64;
        let too_large = size > MAX_FILE_BYTES;
        let binary = !too_large && looks_binary(&bytes);
        let content = if too_large || binary { String::new() } else { String::from_utf8_lossy(&bytes).into_owned() };
        Ok(FileContent { path, content, size, binary, too_large })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tokens(parts: &[&str]) -> Vec<String> {
        parts.iter().map(|part| part.to_string()).collect()
    }

    #[test]
    fn parses_name_status_with_renames() {
        let parsed = parse_name_status(&tokens(&["M", "app/User.php", "R092", "app/Old.php", "app/New.php", "D", "gone.php"]));
        assert_eq!(parsed[0], (ChangeStatus::Modified, None, "app/User.php".to_string()));
        assert_eq!(parsed[1], (ChangeStatus::Renamed, Some("app/Old.php".to_string()), "app/New.php".to_string()));
        assert_eq!(parsed[2], (ChangeStatus::Deleted, None, "gone.php".to_string()));
    }

    #[test]
    fn parses_numstat_with_renames_and_binaries() {
        let parsed = parse_numstat(&tokens(&["3\t1\tapp/User.php", "2\t0\t", "app/Old.php", "app/New.php", "-\t-\tlogo.png"]));
        assert_eq!(parsed["app/User.php"], (Some(3), Some(1)));
        assert_eq!(parsed["app/New.php"], (Some(2), Some(0)));
        assert_eq!(parsed["logo.png"], (None, None));
    }

    #[test]
    fn parses_hunk_headers() {
        let diff = "diff --git a/x b/x\n@@ -3,0 +4,2 @@ fn\n+a\n+b\n@@ -10,2 +12,3 @@\n@@ -20,4 +22,0 @@\n@@ -1 +1 @@\n";
        assert_eq!(
            parse_hunks(diff),
            vec![
                Hunk { kind: HunkKind::Added, from: 4, to: 5, removed: 0 },
                Hunk { kind: HunkKind::Modified, from: 12, to: 14, removed: 2 },
                Hunk { kind: HunkKind::Deleted, from: 22, to: 22, removed: 4 },
                Hunk { kind: HunkKind::Modified, from: 1, to: 1, removed: 1 },
            ]
        );
    }

    #[test]
    fn rejects_suspicious_paths() {
        assert!(safe_relative("app/User.php").is_ok());
        assert!(safe_relative("../secret").is_err());
        assert!(safe_relative("--output=x").is_err());
        assert!(safe_relative("/etc/passwd").is_err());
    }

    fn run(root: &Path, args: &[&str]) {
        let status = Command::new("git")
            .args(["-c", "user.email=test@vigie", "-c", "user.name=Vigie", "-c", "init.defaultBranch=main"])
            .args(args)
            .current_dir(root)
            .output()
            .unwrap();
        assert!(status.status.success(), "git {args:?} : {}", String::from_utf8_lossy(&status.stderr));
    }

    #[test]
    fn computes_branch_changes_against_main() {
        let root = std::env::temp_dir().join(format!("vigie-git-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("app")).unwrap();
        let root = root.canonicalize().unwrap();
        run(&root, &["init", "-q"]);
        fs::write(root.join("app/Kept.php"), "<?php\n// a\n// b\n// c\n").unwrap();
        fs::write(root.join("app/Old.php"), "<?php\nclass Old {}\n// same\n// same\n").unwrap();
        fs::write(root.join("app/Gone.php"), "<?php\n").unwrap();
        run(&root, &["add", "-A"]);
        run(&root, &["commit", "-qm", "base"]);

        // On main after the branch left: must not show up.
        run(&root, &["checkout", "-qb", "feature"]);
        run(&root, &["checkout", "-q", "main"]);
        fs::write(root.join("app/OnMainOnly.php"), "<?php\n").unwrap();
        run(&root, &["add", "-A"]);
        run(&root, &["commit", "-qm", "main moves on"]);
        run(&root, &["checkout", "-q", "feature"]);

        // Committed on the branch: a rename and a deletion.
        run(&root, &["mv", "app/Old.php", "app/New.php"]);
        run(&root, &["rm", "-q", "app/Gone.php"]);
        run(&root, &["commit", "-qm", "feature work"]);
        // Not committed: a modification and a new file.
        fs::write(root.join("app/Kept.php"), "<?php\n// a\n// B modifié\n// c\n// d\n").unwrap();
        fs::write(root.join("app/Draft.php"), "<?php\nclass Draft {}\n").unwrap();

        let result = compute_changes(&root, None);
        assert!(result.is_repo);
        assert_eq!(result.branch.as_deref(), Some("feature"));
        assert_eq!(result.base.as_deref(), Some("main"));
        assert_eq!(result.commits, 1);
        let by_path: HashMap<&str, &FileChange> = result.changes.iter().map(|c| (c.path.as_str(), c)).collect();
        assert!(!by_path.contains_key("app/OnMainOnly.php"), "{:?}", result.changes);
        assert_eq!(by_path["app/New.php"].status, ChangeStatus::Renamed);
        assert_eq!(by_path["app/New.php"].old_path.as_deref(), Some("app/Old.php"));
        assert!(!by_path["app/New.php"].uncommitted);
        assert_eq!(by_path["app/Gone.php"].status, ChangeStatus::Deleted);
        assert_eq!(by_path["app/Kept.php"].status, ChangeStatus::Modified);
        assert!(by_path["app/Kept.php"].uncommitted);
        assert_eq!((by_path["app/Kept.php"].additions, by_path["app/Kept.php"].deletions), (Some(2), Some(1)));
        assert_eq!(by_path["app/Draft.php"].status, ChangeStatus::Added);
        assert!(by_path["app/Draft.php"].uncommitted);
        assert_eq!(by_path["app/Draft.php"].additions, Some(2));
        assert!(result.available_bases.contains(&"main".to_string()));

        let merge_base = result.merge_base.unwrap();
        let diff = git(&root, &["diff", "--relative", "-U0", "-M", &merge_base, "--", "app/Kept.php"]).unwrap();
        assert_eq!(
            parse_hunks(&String::from_utf8_lossy(&diff)),
            vec![
                Hunk { kind: HunkKind::Modified, from: 3, to: 3, removed: 1 },
                Hunk { kind: HunkKind::Added, from: 5, to: 5, removed: 0 },
            ]
        );
        let _ = fs::remove_dir_all(&root);
    }

    /// The two states a folder is opened in most often before a branch exists:
    /// no Git at all, and a repository with no commit yet.
    #[test]
    fn reports_a_plain_folder_and_a_repo_without_commits() {
        let root = std::env::temp_dir().join(format!("vigie-fresh-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let root = root.canonicalize().unwrap();

        // Not a repository: said plainly, not an error.
        let plain = compute_changes(&root, None);
        assert!(!plain.is_repo);
        assert!(plain.message.is_some());

        // Fresh repository, nothing committed: the work in progress still shows,
        // with a message explaining there is no base to compare with.
        run(&root, &["init", "-q"]);
        fs::write(root.join("Draft.php"), "<?php\nclass Draft {}\n").unwrap();
        let fresh = compute_changes(&root, None);
        assert!(fresh.is_repo);
        assert!(fresh.message.is_some());
        assert_eq!(fresh.commits, 0);
        let draft = fresh.changes.iter().find(|change| change.path == "Draft.php").expect("Draft.php listed");
        assert_eq!(draft.status, ChangeStatus::Added);
        assert!(draft.uncommitted);
        assert_eq!(draft.additions, Some(2));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn counts_lines_like_git() {
        assert_eq!(count_lines(b""), 0);
        assert_eq!(count_lines(b"a\nb\n"), 2);
        assert_eq!(count_lines(b"a\nb"), 2);
    }
}
