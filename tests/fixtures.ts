import type { DependencyChange, FileChange, GitChanges, Review, ReviewFinding, RiskScore } from "../src/api";
import type { ContractAnalysis, ContractChange } from "../src/declarations";

/** A file as risk_scores returns it: DiscordWebhookChannel on the branch. */
export function riskScore(overrides: Partial<RiskScore> = {}): RiskScore {
  return {
    file: "app/Channels/DiscordWebhookChannel.php",
    score: 51,
    hotspot: 1.0,
    weight: 0.51,
    onBranch: true,
    commits: 4,
    maxCommits: 11,
    cyclomatic: 40,
    maxCyclomatic: 40,
    afferent: 1,
    maxAfferent: 73,
    efferent: 5,
    loc: 120,
    lloc: 64,
    maintainability: 52.9,
    halsteadVolume: 150.4,
    halsteadDifficulty: 4.3,
    halsteadEffort: 1467,
    ...overrides,
  };
}

/** A new-complex-function finding, as `ast-metrics review` reports it. */
export function newComplexFunction(subject: string, complexity: number, line: number): ReviewFinding {
  return {
    kind: "regression",
    severity: "medium",
    rule: "new-complex-function",
    file: "app/Channels/DiscordWebhookChannel.php",
    line,
    subject: `DiscordWebhookChannel::${subject}`,
    message: `New function with cyclomatic complexity ${complexity} (threshold: 10)`,
    suggestion: "Extract smaller, well-named functions to reduce decision points",
    before: 0,
    after: complexity,
  };
}

export function maintainabilityDrop(): ReviewFinding {
  return {
    kind: "regression",
    severity: "high",
    rule: "maintainability-regression",
    file: "app/Channels/DiscordWebhookChannel.php",
    line: null,
    subject: null,
    message: "Maintainability index: 96 -> 53 (below 85 is hard to maintain)",
    suggestion: "Refactor long or deeply nested functions and reduce responsibilities in this file",
    before: 95.965,
    after: 52.85,
  };
}

export function fileChange(path: string, overrides: Partial<FileChange> = {}): FileChange {
  return { path, oldPath: null, status: "modified", additions: 10, deletions: 2, uncommitted: false, ...overrides };
}

export function gitChanges(changes: FileChange[]): GitChanges {
  return {
    isRepo: true,
    message: null,
    branch: "test/branch",
    base: "origin/main",
    mergeBase: "abc123",
    commits: 1,
    changes,
    availableBases: ["origin/main"],
  };
}

/** A broken contract, as analyzeContracts reports it. */
export function contractChange(overrides: Partial<ContractChange> = {}): ContractChange {
  return {
    file: "app/Models/Invoice.php",
    kind: "broken",
    name: "Invoice::total",
    before: "total(): float",
    after: "total(): Money",
    note: null,
    line: 42,
    inherited: false,
    members: null,
    container: "Invoice",
    member: "method",
    cause: "type",
    ...overrides,
  };
}

export function contractAnalysis(contracts: ContractChange[], overrides: Partial<ContractAnalysis> = {}): ContractAnalysis {
  return { contracts, analyzedFiles: 3, unreadableFiles: [], skippedFiles: 0, ...overrides };
}

/** A dependency the branch added, as dependency_surface returns it. */
export function dependencyChange(overrides: Partial<DependencyChange> = {}): DependencyChange {
  return {
    manifest: "composer.json",
    name: "dompdf/dompdf",
    kind: "added",
    before: null,
    after: "^2.0",
    dev: false,
    ...overrides,
  };
}

export function review(regressions: ReviewFinding[], improvements: ReviewFinding[] = []): Review {
  return {
    methodologyVersion: "1.1",
    baseRef: "origin/main",
    summary: {
      filesChanged: 1,
      filesAdded: 0,
      filesDeleted: 0,
      high: regressions.filter((finding) => finding.severity === "high").length,
      medium: regressions.filter((finding) => finding.severity === "medium").length,
      low: 0,
      improvements: improvements.length,
    },
    regressions,
    improvements,
  };
}
