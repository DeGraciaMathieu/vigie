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

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::git::{git, split_nul};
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

/// A hotspot without dependents keeps this share of its score (1.0 would
/// cancel the coupling weighting entirely).
const COUPLING_FLOOR: f64 = 0.5;

/// Composite risk of one file: hotspot (activity × complexity, ast-metrics'
/// corner-distance geometry) weighted by incoming coupling, on 0–100 — plus
/// every value behind it, so the front end can show where the score comes from.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RiskScore {
    /// Path relative to the open folder, like the Git changes.
    file: String,
    /// 0–100, absolute: 100 = as complex and as active as the project gets.
    score: f64,
    /// 0–1: how close the file sits to the busiest, most complex corner.
    hotspot: f64,
    /// COUPLING_FLOOR–1: the incoming-coupling weight applied to the hotspot.
    weight: f64,
    /// The branch touches this file, so it counts as fully active.
    on_branch: bool,
    /// Commits touching the file over the last year, and the project's max.
    commits: u32,
    max_commits: u32,
    /// Cyclomatic complexity, and the project's max.
    cyclomatic: f64,
    max_cyclomatic: f64,
    /// Files depending on this one, and the project's max.
    afferent: f64,
    max_afferent: f64,
    /// Files this one depends on.
    efferent: f64,
    /// Lines of the file, and the logical ones among them.
    loc: f64,
    lloc: f64,
    /// Maintainability index (ast-metrics' 0–100 scale), when reported.
    maintainability: Option<f64>,
    /// Halstead measures, when the report carries them.
    halstead_volume: Option<f64>,
    halstead_difficulty: Option<f64>,
    halstead_effort: Option<f64>,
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
    complexity: Option<AnalyzedComplexity>,
    #[serde(default)]
    coupling: Option<AnalyzedCoupling>,
    #[serde(default)]
    volume: Option<AnalyzedVolume>,
    #[serde(default)]
    maintainability: Option<AnalyzedMaintainability>,
}

#[derive(Deserialize, Default)]
struct AnalyzedComplexity {
    #[serde(default)]
    cyclomatic: Option<f64>,
}

#[derive(Deserialize, Default)]
struct AnalyzedCoupling {
    #[serde(default)]
    afferent: Option<f64>,
    #[serde(default)]
    efferent: Option<f64>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct AnalyzedVolume {
    #[serde(default)]
    loc: Option<f64>,
    #[serde(default)]
    lloc: Option<f64>,
    #[serde(default)]
    halstead_volume: Option<f64>,
    #[serde(default)]
    halstead_difficulty: Option<f64>,
    #[serde(default)]
    halstead_effort: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnalyzedMaintainability {
    #[serde(default)]
    maintainability_index: Option<f64>,
}

/// What the composite score needs to know about one analyzed file.
#[derive(Debug, Default, PartialEq)]
struct FileFacts {
    file: String,
    cyclomatic: f64,
    afferent: f64,
    efferent: f64,
    loc: f64,
    lloc: f64,
    maintainability: Option<f64>,
    halstead_volume: Option<f64>,
    halstead_difficulty: Option<f64>,
    halstead_effort: Option<f64>,
}

fn file_facts(report: AnalyzeReport, root: &Path) -> Vec<FileFacts> {
    report
        .concerned_files
        .into_iter()
        .map(|file| {
            let complexity = file.complexity.unwrap_or_default();
            let coupling = file.coupling.unwrap_or_default();
            let volume = file.volume.unwrap_or_default();
            let maintainability = file.maintainability.and_then(|value| value.maintainability_index);
            let file = Path::new(&file.path)
                .strip_prefix(root)
                .map(|path| path.to_string_lossy().replace('\\', "/"))
                .unwrap_or_else(|_| file.path.replace('\\', "/"));
            FileFacts {
                file,
                cyclomatic: complexity.cyclomatic.unwrap_or(0.0),
                afferent: coupling.afferent.unwrap_or(0.0),
                efferent: coupling.efferent.unwrap_or(0.0),
                loc: volume.loc.unwrap_or(0.0),
                lloc: volume.lloc.unwrap_or(0.0),
                maintainability,
                halstead_volume: volume.halstead_volume,
                halstead_difficulty: volume.halstead_difficulty,
                halstead_effort: volume.halstead_effort,
            }
        })
        .collect()
}

/// Commits touching each file over the last year, the window ast-metrics uses.
fn commit_counts(root: &Path) -> HashMap<String, u32> {
    let Ok(bytes) = git(root, &["log", "--since=1.year", "--pretty=format:", "--name-only"]) else {
        return HashMap::new();
    };
    let mut counts = HashMap::new();
    for line in String::from_utf8_lossy(&bytes).lines().filter(|line| !line.is_empty()) {
        *counts.entry(line.to_string()).or_insert(0) += 1;
    }
    counts
}

/// Files touched by the branch: committed since the merge-base, uncommitted, untracked.
fn changed_on_branch(root: &Path, merge_base: Option<&str>) -> HashSet<String> {
    let mut changed = HashSet::new();
    if let Ok(bytes) = git(root, &["diff", "--relative", "--name-only", "-z", merge_base.unwrap_or("HEAD")]) {
        changed.extend(split_nul(&bytes));
    }
    if let Ok(bytes) = git(root, &["ls-files", "--others", "--exclude-standard", "-z"]) {
        changed.extend(split_nul(&bytes));
    }
    changed
}

/// ast-metrics' corner-distance geometry, computed by vigie:
/// `1 − √((1−c)² + (1−k)²)`, with one twist — a file touched by the branch is
/// active by definition (c = 1), where ast-metrics only counts commits and so
/// scores work in progress at 0. The result is weighted by incoming coupling
/// (how many files depend on this one) and lands on an absolute 0–100 scale.
fn composite_scores(
    files: Vec<FileFacts>,
    commits: &HashMap<String, u32>,
    changed: &HashSet<String>,
) -> Vec<RiskScore> {
    let max_commits = files.iter().map(|facts| commits.get(&facts.file).copied().unwrap_or(0)).max().unwrap_or(0);
    let max_cyclomatic = files.iter().map(|facts| facts.cyclomatic).fold(0.0, f64::max);
    let max_afferent = files.iter().map(|facts| facts.afferent).fold(0.0, f64::max);
    files
        .into_iter()
        .map(|facts| {
            let file_commits = commits.get(&facts.file).copied().unwrap_or(0);
            let on_branch = changed.contains(&facts.file);
            // Like ast-metrics, an axis the project knows nothing about (no
            // commits anywhere, no complexity anywhere) contributes nothing.
            let horizontal = if on_branch || max_commits == 0 {
                0.0
            } else {
                1.0 - f64::from(file_commits) / f64::from(max_commits)
            };
            let vertical = if max_cyclomatic > 0.0 { 1.0 - facts.cyclomatic / max_cyclomatic } else { 0.0 };
            let hotspot = (1.0 - (horizontal * horizontal + vertical * vertical).sqrt()).clamp(0.0, 1.0);
            let weight = if max_afferent > 0.0 {
                COUPLING_FLOOR + (1.0 - COUPLING_FLOOR) * (facts.afferent / max_afferent)
            } else {
                1.0
            };
            RiskScore {
                file: facts.file,
                score: (hotspot * weight * 100.0).round(),
                hotspot: (hotspot * 100.0).round() / 100.0,
                weight: (weight * 100.0).round() / 100.0,
                on_branch,
                commits: file_commits,
                max_commits,
                cyclomatic: facts.cyclomatic,
                max_cyclomatic,
                afferent: facts.afferent,
                max_afferent,
                efferent: facts.efferent,
                loc: facts.loc,
                lloc: facts.lloc,
                maintainability: facts.maintainability,
                halstead_volume: facts.halstead_volume,
                halstead_difficulty: facts.halstead_difficulty,
                halstead_effort: facts.halstead_effort,
            }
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

/// Composite risk of every file: cyclomatic complexity and incoming coupling
/// from `ast-metrics analyze`, activity from Git (commits over a year, plus
/// the branch's work in progress). Heavier than `review` (it walks the whole
/// project), so the front end calls it in the background; the report only
/// exists as a file, written to the temporary folder then removed.
#[tauri::command]
pub async fn risk_scores(state: State<'_, AppState>) -> Result<Vec<RiskScore>, String> {
    let (root, merge_base) = state.git_context()?;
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
        let facts = file_facts(parsed, &root);
        let commits = commit_counts(&root);
        let changed = changed_on_branch(&root, merge_base.as_deref());
        Ok(composite_scores(facts, &commits, &changed))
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
                {"path": "/work/repo/src/changes.ts", "complexity": {"cyclomatic": 30}, "coupling": {"afferent": 3, "efferent": 14},
                 "volume": {"loc": 409, "lloc": 130, "halsteadVolume": 150.4, "halsteadDifficulty": 4.3, "halsteadEffort": 1467.0},
                 "maintainability": {"maintainabilityIndex": 41.2}},
                {"path": "/work/repo/vite.config.ts", "risk": {}},
                {"path": "/work/repo/README.md"}
            ],
            "numberFiles": 3
        }"#;
        let report: AnalyzeReport = serde_json::from_slice(json.as_bytes()).unwrap();
        let facts = file_facts(report, Path::new("/work/repo"));
        assert_eq!(
            facts,
            vec![
                FileFacts {
                    file: "src/changes.ts".into(),
                    cyclomatic: 30.0,
                    afferent: 3.0,
                    efferent: 14.0,
                    loc: 409.0,
                    lloc: 130.0,
                    maintainability: Some(41.2),
                    halstead_volume: Some(150.4),
                    halstead_difficulty: Some(4.3),
                    halstead_effort: Some(1467.0),
                },
                FileFacts { file: "vite.config.ts".into(), ..Default::default() },
                FileFacts { file: "README.md".into(), ..Default::default() },
            ]
        );
    }

    /// The worked examples of the design page: real numbers from the vigie repository.
    #[test]
    fn computes_the_composite_score() {
        let files = vec![
            FileFacts { file: "src/main.ts".into(), cyclomatic: 186.0, afferent: 0.0, ..Default::default() },
            FileFacts { file: "src/qualitypopover.ts".into(), cyclomatic: 51.0, afferent: 1.0, ..Default::default() },
            FileFacts { file: "src/viewer.ts".into(), cyclomatic: 102.0, afferent: 2.0, ..Default::default() },
            FileFacts { file: "src/i18n.ts".into(), cyclomatic: 77.0, afferent: 10.0, ..Default::default() },
        ];
        let commits = HashMap::from([
            ("src/main.ts".to_string(), 11),
            ("src/qualitypopover.ts".to_string(), 3),
            ("src/viewer.ts".to_string(), 5),
            ("src/i18n.ts".to_string(), 7),
        ]);
        let changed =
            HashSet::from(["src/main.ts".to_string(), "src/qualitypopover.ts".to_string(), "src/i18n.ts".to_string()]);
        let scores = composite_scores(files, &commits, &changed);
        let get = |name: &str| scores.iter().find(|score| score.file == name).unwrap();
        // Max complexity, on the branch, but nothing depends on it: the floor halves it.
        assert_eq!(get("src/main.ts").score, 50.0);
        // New on the branch: active by definition, complexity 51/186, one dependent.
        assert_eq!(get("src/qualitypopover.ts").score, 15.0);
        // Not on the branch: plain hotspot (5 commits of 11), weighted by 2 dependents of 10.
        assert_eq!(get("src/viewer.ts").score, 18.0);
        // The project's pivot: 10 files depend on it, the weight stays at 1.
        assert_eq!(get("src/i18n.ts").score, 41.0);
        // The breakdown behind the score, as the popover will show it.
        let viewer = get("src/viewer.ts");
        assert!(!viewer.on_branch);
        assert_eq!((viewer.commits, viewer.max_commits), (5, 11));
        assert_eq!((viewer.cyclomatic, viewer.max_cyclomatic), (102.0, 186.0));
        assert_eq!((viewer.afferent, viewer.max_afferent), (2.0, 10.0));
        assert_eq!((viewer.hotspot, viewer.weight), (0.29, 0.6));
        assert!(get("src/main.ts").on_branch);
    }

    /// Outside Git (or an empty history), only complexity speaks, like ast-metrics.
    #[test]
    fn scores_without_git_history() {
        let files = vec![
            FileFacts { file: "a.php".into(), cyclomatic: 40.0, loc: 80.0, lloc: 30.0, maintainability: Some(52.0), ..Default::default() },
            FileFacts { file: "b.php".into(), cyclomatic: 10.0, ..Default::default() },
        ];
        let scores = composite_scores(files, &HashMap::new(), &HashSet::new());
        assert_eq!(
            scores[0],
            RiskScore {
                file: "a.php".into(),
                score: 100.0,
                hotspot: 1.0,
                weight: 1.0,
                on_branch: false,
                commits: 0,
                max_commits: 0,
                cyclomatic: 40.0,
                max_cyclomatic: 40.0,
                afferent: 0.0,
                max_afferent: 0.0,
                efferent: 0.0,
                loc: 80.0,
                lloc: 30.0,
                maintainability: Some(52.0),
                halstead_volume: None,
                halstead_difficulty: None,
                halstead_effort: None,
            }
        );
        assert_eq!((scores[1].score, scores[1].hotspot, scores[1].weight), (25.0, 0.25, 1.0));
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
