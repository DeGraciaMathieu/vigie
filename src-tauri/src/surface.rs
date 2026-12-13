//! The branch's dependency surface: what the manifests now ask of the world.
//!
//! Among the files the branch changed, we pick the dependency manifests
//! (composer.json, package.json, Cargo.toml, go.mod, pyproject.toml), read
//! each one as it was at the merge-base and as it is now, and diff the
//! dependencies they declare. A new dependency, a removed one or a version
//! constraint that moved is the heaviest surface change a branch can make,
//! and the cheapest to detect: no parser beyond the manifest formats, and
//! nothing is executed.

use std::collections::BTreeMap;
use std::path::Path;

use serde::Serialize;
use tauri::State;

use crate::git::{git, split_nul};
use crate::workspace::{blocking, resolve, AppState};

/// Basenames we know how to read, wherever they sit in the tree (monorepos).
const MANIFESTS: [&str; 5] = ["composer.json", "package.json", "Cargo.toml", "go.mod", "pyproject.toml"];

#[derive(Serialize, Debug, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum DependencyKind {
    Added,
    Removed,
    Updated,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DependencyChange {
    /// The manifest's path relative to the open folder, like the Git changes.
    pub manifest: String,
    pub name: String,
    pub kind: DependencyKind,
    /// Version constraints as written in the manifest, never resolved.
    pub before: Option<String>,
    pub after: Option<String>,
    /// Declared for development only (require-dev, devDependencies…).
    pub dev: bool,
}

/// One manifest's dependencies: name → (constraint as written, dev).
type Dependencies = BTreeMap<String, (String, bool)>;

fn parse_manifest(name: &str, content: &str) -> Dependencies {
    match name {
        "composer.json" | "package.json" => parse_json_manifest(content),
        "Cargo.toml" => parse_cargo(content),
        "go.mod" => parse_gomod(content),
        "pyproject.toml" => parse_pyproject(content),
        _ => Dependencies::new(),
    }
}

/// composer.json and package.json share their shape: {"section": {"name": "constraint"}}.
fn parse_json_manifest(content: &str) -> Dependencies {
    const SECTIONS: [(&str, bool); 5] = [
        ("require", false),
        ("dependencies", false),
        ("peerDependencies", false),
        ("require-dev", true),
        ("devDependencies", true),
    ];
    let Ok(value) = serde_json::from_str::<serde_json::Value>(content) else {
        return Dependencies::new();
    };
    let mut result = Dependencies::new();
    for (section, dev) in SECTIONS {
        let Some(entries) = value.get(section).and_then(|section| section.as_object()) else { continue };
        for (name, constraint) in entries {
            let constraint = constraint.as_str().unwrap_or("").to_string();
            result.insert(name.clone(), (constraint, dev));
        }
    }
    result
}

/// A Cargo or Poetry dependency value: "1.0", or a table carrying `version`
/// (a path or git dependency without one is shown by its source instead).
fn toml_constraint(value: &toml::Value) -> String {
    match value {
        toml::Value::String(text) => text.clone(),
        toml::Value::Table(table) => table
            .get("version")
            .and_then(|version| version.as_str())
            .map(str::to_string)
            .unwrap_or_else(|| {
                for source in ["path", "git", "workspace"] {
                    if table.contains_key(source) {
                        return source.to_string();
                    }
                }
                String::new()
            }),
        other => other.to_string(),
    }
}

fn toml_table_into(result: &mut Dependencies, table: Option<&toml::Value>, dev: bool) {
    let Some(entries) = table.and_then(|table| table.as_table()) else { return };
    for (name, value) in entries {
        result.insert(name.clone(), (toml_constraint(value), dev));
    }
}

fn parse_cargo(content: &str) -> Dependencies {
    let Ok(value) = content.parse::<toml::Value>() else { return Dependencies::new() };
    let mut result = Dependencies::new();
    toml_table_into(&mut result, value.get("dependencies"), false);
    toml_table_into(&mut result, value.get("dev-dependencies"), true);
    toml_table_into(&mut result, value.get("build-dependencies"), true);
    result
}

/// go.mod: `require module v1.2.3` lines, alone or inside a `require ( … )`
/// block. Indirect requirements move on their own with `go mod tidy`; only
/// the direct ones are the project's surface.
fn parse_gomod(content: &str) -> Dependencies {
    let mut result = Dependencies::new();
    let mut in_block = false;
    for raw in content.lines() {
        let line = raw.trim();
        if in_block {
            if line.starts_with(')') {
                in_block = false;
                continue;
            }
        } else if let Some(rest) = line.strip_prefix("require") {
            let rest = rest.trim();
            if rest.starts_with('(') {
                in_block = true;
                continue;
            }
            push_gomod_line(&mut result, rest);
            continue;
        } else {
            continue;
        }
        push_gomod_line(&mut result, line);
    }
    result
}

fn push_gomod_line(result: &mut Dependencies, line: &str) {
    if line.contains("// indirect") {
        return;
    }
    let mut parts = line.split_whitespace();
    if let (Some(name), Some(version)) = (parts.next(), parts.next()) {
        result.insert(name.to_string(), (version.to_string(), false));
    }
}

/// A PEP 508 requirement starts with the distribution name: "requests>=2,<3".
fn pep508_name(requirement: &str) -> Option<(String, String)> {
    let trimmed = requirement.trim();
    let split = trimmed
        .find(|character: char| !(character.is_alphanumeric() || "-_.".contains(character)))
        .unwrap_or(trimmed.len());
    if split == 0 {
        return None;
    }
    Some((trimmed[..split].to_string(), trimmed[split..].trim().to_string()))
}

fn pep508_list_into(result: &mut Dependencies, list: Option<&toml::Value>, dev: bool) {
    let Some(entries) = list.and_then(|list| list.as_array()) else { return };
    for entry in entries {
        if let Some((name, constraint)) = entry.as_str().and_then(pep508_name) {
            result.insert(name, (constraint, dev));
        }
    }
}

fn parse_pyproject(content: &str) -> Dependencies {
    let Ok(value) = content.parse::<toml::Value>() else { return Dependencies::new() };
    let mut result = Dependencies::new();
    let project = value.get("project");
    pep508_list_into(&mut result, project.and_then(|project| project.get("dependencies")), false);
    if let Some(groups) = project
        .and_then(|project| project.get("optional-dependencies"))
        .and_then(|groups| groups.as_table())
    {
        for group in groups.values() {
            pep508_list_into(&mut result, Some(group), true);
        }
    }
    let poetry = value.get("tool").and_then(|tool| tool.get("poetry"));
    toml_table_into(&mut result, poetry.and_then(|poetry| poetry.get("dependencies")), false);
    toml_table_into(&mut result, poetry.and_then(|poetry| poetry.get("dev-dependencies")), true);
    if let Some(groups) = poetry.and_then(|poetry| poetry.get("group")).and_then(|group| group.as_table()) {
        for group in groups.values() {
            toml_table_into(&mut result, group.get("dependencies"), true);
        }
    }
    result
}

fn diff_dependencies(manifest: &str, before: &Dependencies, after: &Dependencies) -> Vec<DependencyChange> {
    let mut changes = Vec::new();
    for (name, (constraint, dev)) in after {
        match before.get(name) {
            None => changes.push(DependencyChange {
                manifest: manifest.to_string(),
                name: name.clone(),
                kind: DependencyKind::Added,
                before: None,
                after: Some(constraint.clone()),
                dev: *dev,
            }),
            Some((previous, _)) if previous != constraint => changes.push(DependencyChange {
                manifest: manifest.to_string(),
                name: name.clone(),
                kind: DependencyKind::Updated,
                before: Some(previous.clone()),
                after: Some(constraint.clone()),
                dev: *dev,
            }),
            Some(_) => {}
        }
    }
    for (name, (constraint, dev)) in before {
        if !after.contains_key(name) {
            changes.push(DependencyChange {
                manifest: manifest.to_string(),
                name: name.clone(),
                kind: DependencyKind::Removed,
                before: Some(constraint.clone()),
                after: None,
                dev: *dev,
            });
        }
    }
    changes
}

/// The manifests among the branch's changed files: committed, uncommitted, untracked.
fn changed_manifests(root: &Path, merge_base: &str) -> Vec<String> {
    let mut paths = Vec::new();
    if let Ok(bytes) = git(root, &["diff", "--relative", "--name-only", "-z", merge_base]) {
        paths.extend(split_nul(&bytes));
    }
    if let Ok(bytes) = git(root, &["ls-files", "--others", "--exclude-standard", "-z"]) {
        paths.extend(split_nul(&bytes));
    }
    let mut manifests: Vec<String> = paths
        .into_iter()
        .filter(|path| {
            let name = path.rsplit('/').next().unwrap_or(path);
            MANIFESTS.contains(&name)
        })
        .collect();
    manifests.sort();
    manifests.dedup();
    manifests
}

fn surface_of(root: &Path, merge_base: &str) -> Vec<DependencyChange> {
    let mut changes = Vec::new();
    for manifest in changed_manifests(root, merge_base) {
        let name = manifest.rsplit('/').next().unwrap_or(&manifest).to_string();
        let base = git(root, &["show", &format!("{merge_base}:./{manifest}")])
            .map(|bytes| parse_manifest(&name, &String::from_utf8_lossy(&bytes)))
            .unwrap_or_default();
        let current = resolve(root, &manifest)
            .ok()
            .and_then(|path| std::fs::read_to_string(path).ok())
            .map(|content| parse_manifest(&name, &content))
            .unwrap_or_default();
        changes.extend(diff_dependencies(&manifest, &base, &current));
    }
    changes
}

/// Dependencies the branch added, removed or moved, manifest by manifest.
/// Without a reference commit there is nothing to compare: empty, not an error.
#[tauri::command]
pub async fn dependency_surface(state: State<'_, AppState>) -> Result<Vec<DependencyChange>, String> {
    let (root, merge_base) = state.git_context()?;
    blocking(move || {
        Ok(match merge_base {
            Some(merge_base) => surface_of(&root, &merge_base),
            None => Vec::new(),
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(changes: &[DependencyChange]) -> Vec<(&str, DependencyKind)> {
        changes.iter().map(|change| (change.name.as_str(), change.kind)).collect()
    }

    #[test]
    fn reads_composer_and_package_sections() {
        let composer = r#"{
            "require": {"php": "^8.3", "laravel/framework": "^11.0"},
            "require-dev": {"phpunit/phpunit": "^11.0"}
        }"#;
        let parsed = parse_json_manifest(composer);
        assert_eq!(parsed["laravel/framework"], ("^11.0".to_string(), false));
        assert_eq!(parsed["phpunit/phpunit"], ("^11.0".to_string(), true));

        let package = r#"{
            "dependencies": {"vue": "^3.4.0"},
            "devDependencies": {"vite": "^6.0.0"},
            "peerDependencies": {"typescript": ">=5"}
        }"#;
        let parsed = parse_json_manifest(package);
        assert_eq!(parsed["vue"], ("^3.4.0".to_string(), false));
        assert_eq!(parsed["vite"], ("^6.0.0".to_string(), true));
        assert_eq!(parsed["typescript"], (">=5".to_string(), false));
    }

    #[test]
    fn reads_cargo_with_tables_and_sources() {
        let cargo = r#"
            [dependencies]
            serde = { version = "1", features = ["derive"] }
            toml = "0.8"
            local = { path = "../local" }

            [dev-dependencies]
            insta = "1.40"
        "#;
        let parsed = parse_cargo(cargo);
        assert_eq!(parsed["serde"], ("1".to_string(), false));
        assert_eq!(parsed["toml"], ("0.8".to_string(), false));
        assert_eq!(parsed["local"], ("path".to_string(), false));
        assert_eq!(parsed["insta"], ("1.40".to_string(), true));
    }

    #[test]
    fn reads_gomod_and_ignores_indirect() {
        let gomod = "module example.com/app\n\ngo 1.22\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.10.0\n\tgolang.org/x/text v0.14.0 // indirect\n)\n\nrequire github.com/stretchr/testify v1.9.0\n";
        let parsed = parse_gomod(gomod);
        assert_eq!(parsed["github.com/gin-gonic/gin"], ("v1.10.0".to_string(), false));
        assert_eq!(parsed["github.com/stretchr/testify"], ("v1.9.0".to_string(), false));
        assert!(!parsed.contains_key("golang.org/x/text"));
    }

    #[test]
    fn reads_pyproject_pep621_and_poetry() {
        let pyproject = r#"
            [project]
            dependencies = ["requests>=2,<3", "pydantic[email]==2.7"]

            [project.optional-dependencies]
            test = ["pytest>=8"]

            [tool.poetry.dependencies]
            python = "^3.12"
            httpx = { version = "^0.27" }

            [tool.poetry.group.dev.dependencies]
            ruff = "^0.4"
        "#;
        let parsed = parse_pyproject(pyproject);
        assert_eq!(parsed["requests"], (">=2,<3".to_string(), false));
        assert_eq!(parsed["pydantic"], ("[email]==2.7".to_string(), false));
        assert_eq!(parsed["pytest"], (">=8".to_string(), true));
        assert_eq!(parsed["httpx"], ("^0.27".to_string(), false));
        assert_eq!(parsed["ruff"], ("^0.4".to_string(), true));
    }

    #[test]
    fn diffs_added_updated_removed() {
        let before = Dependencies::from([
            ("laravel/framework".to_string(), ("^10.0".to_string(), false)),
            ("left/behind".to_string(), ("^1.0".to_string(), false)),
            ("kept/alone".to_string(), ("^2.0".to_string(), false)),
        ]);
        let after = Dependencies::from([
            ("laravel/framework".to_string(), ("^11.0".to_string(), false)),
            ("kept/alone".to_string(), ("^2.0".to_string(), false)),
            ("dompdf/dompdf".to_string(), ("^2.0".to_string(), false)),
        ]);
        let changes = diff_dependencies("composer.json", &before, &after);
        assert_eq!(
            names(&changes),
            vec![
                ("dompdf/dompdf", DependencyKind::Added),
                ("laravel/framework", DependencyKind::Updated),
                ("left/behind", DependencyKind::Removed),
            ]
        );
        let updated = &changes[1];
        assert_eq!(updated.before.as_deref(), Some("^10.0"));
        assert_eq!(updated.after.as_deref(), Some("^11.0"));
    }

    #[test]
    fn an_unreadable_manifest_yields_nothing() {
        assert!(parse_json_manifest("{ broken").is_empty());
        assert!(parse_cargo("[dependencies\nbroken").is_empty());
        assert!(parse_pyproject("= nope").is_empty());
    }

    /// End to end on a real repository: a branch that moves, adds and removes
    /// dependencies in package.json, and creates a composer.json.
    #[test]
    fn surfaces_manifest_changes_of_a_branch() {
        use std::process::Command;

        let root = std::env::temp_dir().join(format!("vigie-surface-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let run = |args: &[&str]| {
            let output = Command::new("git")
                .args(["-c", "user.email=test@vigie", "-c", "user.name=Vigie", "-c", "init.defaultBranch=main"])
                .args(args)
                .current_dir(&root)
                .output()
                .unwrap();
            assert!(output.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&output.stderr));
        };
        run(&["init", "-q"]);
        std::fs::write(
            root.join("package.json"),
            r#"{"dependencies": {"vue": "^3.4.0", "lodash": "^4.17.0"}}"#,
        )
        .unwrap();
        run(&["add", "-A"]);
        run(&["commit", "-qm", "base"]);
        run(&["checkout", "-qb", "feature"]);
        // Committed: vue moves, lodash leaves, pdfjs-dist arrives.
        std::fs::write(
            root.join("package.json"),
            r#"{"dependencies": {"vue": "^3.5.0", "pdfjs-dist": "4.2.67"}}"#,
        )
        .unwrap();
        run(&["commit", "-aqm", "deps"]);
        // Not even tracked yet: an agent's composer.json in progress.
        std::fs::write(root.join("composer.json"), r#"{"require": {"dompdf/dompdf": "^2.0"}}"#).unwrap();

        let changes = surface_of(&root, "main");
        assert_eq!(
            names(&changes),
            vec![
                ("dompdf/dompdf", DependencyKind::Added),
                ("pdfjs-dist", DependencyKind::Added),
                ("vue", DependencyKind::Updated),
                ("lodash", DependencyKind::Removed),
            ]
        );
        assert_eq!(changes[0].manifest, "composer.json");
        assert_eq!(changes[2].before.as_deref(), Some("^3.4.0"));
        assert_eq!(changes[2].after.as_deref(), Some("^3.5.0"));
        let _ = std::fs::remove_dir_all(&root);
    }
}
