import type { DependencyChange, Review, ReviewFinding, RiskScore } from "./api";
import { silhouette } from "./bulletin";
import type { Cause, ContractAnalysis } from "./declarations";
import { basename } from "./dom";
import { t, type BulletinSpan } from "./i18n";

/**
 * The Bulletin page answers three questions, in three blocks:
 *
 * - the events — what did the branch do? (breaking contracts, changed
 *   defaults, quality regressions, dependencies coming in or out);
 * - the terrain — where is the danger? (the bulletin: hotspots, pivots,
 *   contracts, and the maintainability grains);
 * - the signal — should I worry? the synthesis: an event on dangerous ground
 *   weighs more than the same event on calm ground.
 *
 * Deterministic and nameable: every weight is a rule of the crossing below,
 * and the signal's sentence cites the strongest crossing.
 */

/** Where a file stands, as the bulletin sees it. Hotspots, pivots and contracts are dangerous ground. */
export type Terrain = "foyer" | "pivot" | "contrat" | "calme";

const TERRAIN: Record<ReturnType<typeof silhouette>, Terrain> = {
  focus: "foyer",
  pivot: "pivot",
  contract: "contrat",
  rest: "calme",
};

export const isDangerous = (terrain: Terrain | null) => terrain !== null && terrain !== "calme";

export type EventKind = "broken" | "default" | "drop" | "regression" | "dependency";
export type EventCause = Cause | "mi-drop" | "cc-rise" | "quality" | "dep-added" | "dep-removed";

/** Something the branch did, on the ground it did it. */
export interface BranchEvent {
  kind: EventKind;
  /** The declaration, the file or the package the event is about. */
  name: string;
  /** The file to open: the declaration's, the regressed file, or the manifest. */
  file: string;
  line: number | null;
  cause: EventCause | null;
  /** null for a dependency, or for a file the risk scores don't know. */
  terrain: Terrain | null;
  dependents: number | null;
  /** A regression's value before the branch and after it. */
  values: { before: number; after: number } | null;
  /** A dependency's constraint, as written. */
  detail: string | null;
  weight: "strong" | "weak";
}

export interface Signal {
  level: "none" | "weak" | "strong";
  /** One sentence: the strongest crossing, then a count of the rest. */
  reason: BulletinSpan[];
  /** What is left to review, strongest first. */
  events: BranchEvent[];
  /** Events of files the user reviewed: acquitted, out of the signal's count. */
  acquitted: BranchEvent[];
}

const KIND_ORDER: Record<EventKind, number> = { broken: 0, drop: 1, default: 2, regression: 3, dependency: 4 };

const regressionCause = (finding: ReviewFinding): EventCause =>
  finding.rule === "maintainability-regression"
    ? "mi-drop"
    : finding.rule.startsWith("complexity") || finding.rule === "new-complex-function"
      ? "cc-rise"
      : "quality";

/**
 * The crossing. A breaking contract weighs strong on dangerous ground or as
 * soon as something depends on it; a sharp regression weighs strong on
 * dangerous ground; a changed default weighs strong on a pivot, where it
 * silently changes the behavior of every caller; everything else is weak.
 */
function weigh(kind: EventKind, terrain: Terrain | null, dependents: number | null): "strong" | "weak" {
  switch (kind) {
    case "broken":
      return isDangerous(terrain) || (dependents ?? 0) > 0 ? "strong" : "weak";
    case "drop":
      return isDangerous(terrain) ? "strong" : "weak";
    case "default":
      return terrain === "pivot" ? "strong" : "weak";
    default:
      return "weak";
  }
}

export function branchSignal(
  scores: RiskScore[] | null,
  contracts: ContractAnalysis | null,
  dependencies: DependencyChange[] | null,
  review: Review | null,
  reviewed: ReadonlySet<string> = new Set(),
): Signal | null {
  // Still reading: no verdict is invented while an instrument is silent.
  if (scores === null || contracts === null || dependencies === null) return null;
  const branch = scores.filter((score) => score.onBranch);
  const byFile = new Map(scores.map((score) => [score.file, score]));
  const terrainOf = (file: string): Terrain | null => {
    const score = byFile.get(file);
    return score ? TERRAIN[silhouette(score)] : null;
  };
  const dependentsOf = (file: string) => byFile.get(file)?.afferent ?? null;

  const events: BranchEvent[] = [];
  for (const contract of contracts.contracts) {
    if (contract.kind !== "broken" && contract.kind !== "default") continue;
    const kind: EventKind = contract.kind === "broken" ? "broken" : "default";
    const terrain = terrainOf(contract.file);
    const dependents = dependentsOf(contract.file);
    events.push({
      kind,
      name: contract.name,
      file: contract.file,
      line: contract.line,
      cause: contract.cause,
      terrain,
      dependents,
      values: null,
      detail: null,
      weight: weigh(kind, terrain, dependents),
    });
  }
  for (const finding of review?.regressions ?? []) {
    if (finding.severity !== "high" && finding.severity !== "medium") continue;
    const kind: EventKind = finding.severity === "high" ? "drop" : "regression";
    const terrain = terrainOf(finding.file);
    events.push({
      kind,
      name: finding.subject ?? basename(finding.file),
      file: finding.file,
      line: finding.line,
      cause: regressionCause(finding),
      terrain,
      dependents: dependentsOf(finding.file),
      values:
        finding.before !== null && finding.after !== null
          ? { before: Math.round(finding.before), after: Math.round(finding.after) }
          : null,
      detail: null,
      weight: weigh(kind, terrain, null),
    });
  }
  for (const dependency of dependencies) {
    if (dependency.dev || dependency.kind === "updated") continue;
    events.push({
      kind: "dependency",
      name: dependency.name,
      file: dependency.manifest,
      line: null,
      cause: dependency.kind === "added" ? "dep-added" : "dep-removed",
      terrain: null,
      dependents: null,
      values: null,
      detail: dependency.kind === "added" ? dependency.after : dependency.before,
      weight: "weak",
    });
  }

  const movement = (event: BranchEvent) => (event.values ? Math.abs(event.values.before - event.values.after) : 0);
  events.sort(
    (a, b) =>
      Number(a.weight === "weak") - Number(b.weight === "weak") ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      (b.dependents ?? -1) - (a.dependents ?? -1) ||
      movement(b) - movement(a) ||
      a.name.localeCompare(b.name),
  );

  // A reviewed file's events are acquitted: they stay readable, out of the count.
  const acquitted = events.filter((event) => reviewed.has(event.file));
  const open = events.filter((event) => !reviewed.has(event.file));
  if (open.length > 0) {
    const level = open[0].weight === "strong" ? "strong" : "weak";
    return { level, reason: [...lead(open[0]), ...(open.length > 1 ? t.signalOthers(open.length - 1) : [])], events: open, acquitted };
  }
  const left = branch.filter((score) => !reviewed.has(score.file));
  // No event, but the branch walks dangerous ground: worth knowing, not worth worrying.
  const exposed = [...left].sort((a, b) => b.score - a.score).find((score) => isDangerous(TERRAIN[silhouette(score)]));
  if (exposed) {
    return {
      level: "weak",
      reason: t.signalTouched(basename(exposed.file), TERRAIN[silhouette(exposed)]),
      events: open,
      acquitted,
    };
  }
  if (left.length === 0 && branch.length > 0) {
    return { level: "none", reason: t.signalAllReviewed(branch.length), events: open, acquitted };
  }
  return { level: "none", reason: t.signalNone(left.length), events: open, acquitted };
}

/** The strongest crossing, said: what happened, on which ground. */
function lead(event: BranchEvent): BulletinSpan[] {
  const terrain = event.terrain ?? "calme";
  switch (event.kind) {
    case "broken":
      return t.signalBroken(event.name, t.cause[event.cause ?? "type"], basename(event.file), terrain, event.dependents ?? 0);
    case "default":
      return t.signalDefault(event.name, basename(event.file), terrain, event.dependents ?? 0);
    case "drop":
    case "regression":
      return event.cause === "mi-drop" && event.values
        ? t.signalDrop(basename(event.file), terrain, event.values.before - event.values.after)
        : t.signalRegression(event.name, t.cause[event.cause ?? "quality"], basename(event.file), terrain);
    case "dependency":
      return t.signalDependency(event.name, event.cause === "dep-added");
  }
}

/** The bulletin sentences' event tag: the strongest event on any of their files. */
export function eventsByFile(signal: Signal | null): Map<string, BranchEvent> {
  const map = new Map<string, BranchEvent>();
  for (const event of signal?.events ?? []) {
    if (event.kind === "dependency" || map.has(event.file)) continue;
    map.set(event.file, event);
  }
  return map;
}
