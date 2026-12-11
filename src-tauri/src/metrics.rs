//! Code quality of the branch, as seen by ast-metrics.
//!
//! We run `ast-metrics review` against the same reference commit as the Git
//! changes, so both panels tell the same story: the branch's commits plus the
//! uncommitted work. The tool only reports what crossed a threshold
//! (a function that became too complex, a file harder to maintain), which is
//! exactly what a reviewer wants flagged.
//!
//! The binary is bundled with the app as a Tauri sidecar
//! (`scripts/fetch-ast-metrics.mjs` downloads it before dev and build).

use std::path::PathBuf;
use std::process::Command;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::i18n::tr;
use crate::workspace::{blocking, AppState};

#[derive(Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ReviewSummary {
    files_changed: u32,
    files_added: u32,
    files_deleted: u32,
    high: u32,
    medium: u32,
    low: u32,
    improvements: u32,
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFinding {
    kind: String,
    severity: String,
    rule: String,
    /// Path relative to the repository, like the Git changes.
    file: String,
    #[serde(default)]
    line: Option<u32>,
    /// The function concerned, when the finding targets one.
    #[serde(default)]
    subject: Option<String>,
    message: String,
    #[serde(default)]
    suggestion: Option<String>,
    #[serde(default)]
    before: Option<f64>,
    #[serde(default)]
    after: Option<f64>,
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    #[serde(default)]
    methodology_version: String,
    #[serde(default)]
    base_ref: String,
    #[serde(default)]
    summary: ReviewSummary,
    #[serde(default)]
    regressions: Vec<ReviewFinding>,
    #[serde(default)]
    improvements: Vec<ReviewFinding>,
}

/// The bundled binary: next to the app executable, where Tauri puts a sidecar.
/// During `cargo test` or a plain `cargo run`, nothing was copied there, so we
/// fall back to the folder the fetch script fills.
fn sidecar_path() -> Result<PathBuf, String> {
    let name = if cfg!(windows) { "ast-metrics.exe" } else { "ast-metrics" };
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(name));
        }
    }
    if cfg!(debug_assertions) {
        let binaries = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries");
        if let Ok(entries) = std::fs::read_dir(binaries) {
            for entry in entries.flatten() {
                let file_name = entry.file_name();
                let file_name = file_name.to_string_lossy();
                if file_name.starts_with("ast-metrics-") && !file_name.ends_with(".version") {
                    candidates.push(entry.path());
                }
            }
        }
    }
    candidates.into_iter().find(|path| path.is_file()).ok_or_else(|| {
        tr(
            "ast-metrics est absent : lancez node scripts/fetch-ast-metrics.mjs",
            "ast-metrics is missing: run node scripts/fetch-ast-metrics.mjs",
        )
        .to_string()
    })
}

/// Quality regressions and improvements of the branch, compared with the
/// reference commit of `git_changes` (which must have run first).
#[tauri::command]
pub async fn code_review(state: State<'_, AppState>) -> Result<Review, String> {
    let (root, merge_base) = state.git_context()?;
    let merge_base =
        merge_base.ok_or_else(|| tr("Pas de version de référence", "No reference version").to_string())?;
    blocking(move || {
        let program = sidecar_path()?;
        let output = Command::new(program)
            .args(["review", &format!("--base={merge_base}"), "--format=json"])
            .current_dir(&root)
            .output()
            .map_err(|error| format!("ast-metrics : {error}"))?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }
        serde_json::from_slice(&output.stdout)
            .map_err(|error| format!("{}{error}", tr("Rapport ast-metrics illisible : ", "Unreadable ast-metrics report: ")))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_review_report() {
        // Output of `ast-metrics review --format=json` (v0.44.0), abbreviated.
        let json = r#"{
            "methodologyVersion": "1.1",
            "baseRef": "main",
            "baseSha": "29cd2fff",
            "headSha": "38063106",
            "summary": {"filesChanged": 1, "filesAdded": 1, "filesDeleted": 0, "high": 1, "medium": 1, "low": 0, "improvements": 0},
            "regressions": [
                {"kind": "regression", "severity": "high", "rule": "maintainability-regression", "file": "src/calc.ts",
                 "message": "Maintainability index: 78 -> 58", "suggestion": "Refactor", "before": 77.5, "after": 57.8},
                {"kind": "regression", "severity": "medium", "rule": "complexity-regression", "file": "src/calc.ts",
                 "line": 5, "subject": "label", "message": "Cyclomatic complexity: 2 -> 11", "suggestion": "Extract", "before": 2, "after": 11}
            ],
            "improvements": [],
            "gate": "passed"
        }"#;
        let review: Review = serde_json::from_slice(json.as_bytes()).unwrap();
        assert_eq!(review.summary.high, 1);
        assert_eq!(review.regressions.len(), 2);
        assert_eq!(review.regressions[1].subject.as_deref(), Some("label"));
        assert_eq!(review.regressions[1].line, Some(5));
        assert_eq!(review.regressions[0].line, None);
        assert_eq!(review.improvements.len(), 0);
    }

    /// Real run of the bundled binary on a small repository: skipped when the
    /// fetch script hasn't been run on this machine.
    #[test]
    fn reviews_a_branch_with_the_real_binary() {
        let Ok(program) = sidecar_path() else { return };

        let root = std::env::temp_dir().join(format!("vigie-metrics-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let git = |args: &[&str]| {
            let output = Command::new("git")
                .args(["-c", "user.email=test@vigie", "-c", "user.name=Vigie", "-c", "init.defaultBranch=main"])
                .args(args)
                .current_dir(&root)
                .output()
                .unwrap();
            assert!(output.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&output.stderr));
        };
        git(&["init", "-q"]);
        std::fs::write(root.join("calc.ts"), "export function f(n: number): number {\n  return n + 1;\n}\n").unwrap();
        git(&["add", "-A"]);
        git(&["commit", "-qm", "base"]);
        git(&["checkout", "-qb", "feature"]);
        // One function with more than ten decision points: a sure regression.
        let branches: String = (0..12).map(|i| format!("  if (n === {i}) {{ return {i}; }}\n")).collect();
        std::fs::write(root.join("calc.ts"), format!("export function f(n: number): number {{\n{branches}  return n + 1;\n}}\n")).unwrap();

        let output = Command::new(&program)
            .args(["review", "--base=main", "--format=json"])
            .current_dir(&root)
            .output()
            .unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        let review: Review = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(review.summary.files_changed, 1);
        assert!(!review.regressions.is_empty(), "{review:?}");
        assert!(review.regressions.iter().any(|finding| finding.file == "calc.ts"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn tolerates_unknown_fields_and_missing_optionals() {
        let json = r#"{"summary": {"high": 0}, "regressions": [
            {"kind": "regression", "severity": "low", "rule": "x", "file": "a.ts", "message": "m", "unknownField": true}
        ]}"#;
        let review: Review = serde_json::from_slice(json.as_bytes()).unwrap();
        assert_eq!(review.regressions[0].before, None);
    }
}
