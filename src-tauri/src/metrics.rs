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

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::i18n::tr;
use crate::workspace::{blocking, current_root, AppState};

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

/// Risk of one file of the project, as computed by `ast-metrics analyze`.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RiskScore {
    /// Path relative to the open folder, like the Git changes.
    file: String,
    /// Churn × complexity; the scale is relative to the project, not bounded.
    score: f64,
}

/// The slice of the `analyze --report-json` report we read.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnalyzeReport {
    #[serde(default)]
    concerned_files: Vec<AnalyzedFile>,
}

#[derive(Deserialize)]
struct AnalyzedFile {
    /// Absolute path in this report.
    path: String,
    #[serde(default)]
    risk: Option<AnalyzedRisk>,
}

#[derive(Deserialize)]
struct AnalyzedRisk {
    #[serde(default)]
    score: Option<f64>,
}

fn risk_scores_of(report: AnalyzeReport, root: &Path) -> Vec<RiskScore> {
    report
        .concerned_files
        .into_iter()
        .map(|file| {
            // `risk.score` is serialized with omitempty: absent means 0 (a file
            // git left alone this year), not unknown. Every analyzed file gets
            // a score, so the front end can tell "calm" from "not analyzed".
            let score = file.risk.and_then(|risk| risk.score).unwrap_or(0.0);
            let file = Path::new(&file.path)
                .strip_prefix(root)
                .map(|path| path.to_string_lossy().replace('\\', "/"))
                .unwrap_or_else(|_| file.path.replace('\\', "/"));
            RiskScore { file, score }
        })
        .collect()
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

/// Risk score (churn × complexity) of every file of the project, by
/// `ast-metrics analyze`. Heavier than `review` (it walks the whole project),
/// so the front end calls it in the background; the report only exists as a
/// file, written to the temporary folder then removed.
#[tauri::command]
pub async fn risk_scores(state: State<'_, AppState>) -> Result<Vec<RiskScore>, String> {
    let root = current_root(&state)?;
    blocking(move || {
        let program = sidecar_path()?;
        let report = std::env::temp_dir().join(format!("vigie-risk-{}.json", std::process::id()));
        let output = Command::new(program)
            .arg("analyze")
            .arg("--report-summary=false")
            .arg(format!("--report-json={}", report.display()))
            .arg(".")
            .current_dir(&root)
            .output()
            .map_err(|error| format!("ast-metrics : {error}"))?;
        if !output.status.success() {
            let _ = std::fs::remove_file(&report);
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }
        let bytes = std::fs::read(&report).map_err(|error| error.to_string())?;
        let _ = std::fs::remove_file(&report);
        let parsed: AnalyzeReport = serde_json::from_slice(&bytes)
            .map_err(|error| format!("{}{error}", tr("Rapport ast-metrics illisible : ", "Unreadable ast-metrics report: ")))?;
        Ok(risk_scores_of(parsed, &root))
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
    fn parses_an_analyze_report_and_relativizes_paths() {
        // Output of `ast-metrics analyze --report-json` (v0.44.0), abbreviated.
        let json = r#"{
            "concernedFiles": [
                {"path": "/work/repo/src/changes.ts", "complexity": {"cyclomatic": 30}, "risk": {"score": 1.67}},
                {"path": "/work/repo/vite.config.ts", "risk": {}},
                {"path": "/work/repo/README.md"}
            ],
            "numberFiles": 3
        }"#;
        let report: AnalyzeReport = serde_json::from_slice(json.as_bytes()).unwrap();
        let scores = risk_scores_of(report, Path::new("/work/repo"));
        assert_eq!(
            scores,
            vec![
                RiskScore { file: "src/changes.ts".into(), score: 1.67 },
                // `omitempty` leaves a zero score out of the report: analyzed files without one are calm, not unknown.
                RiskScore { file: "vite.config.ts".into(), score: 0.0 },
                RiskScore { file: "README.md".into(), score: 0.0 },
            ]
        );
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
