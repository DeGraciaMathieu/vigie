import type { DependencyChange, Review, ReviewFinding, RiskScore } from "./api";
import { basename } from "./dom";
import type { Cause, ContractAnalysis, ContractChange } from "./declarations";
import { t, type BulletinSpan } from "./i18n";

/**
 * The branch bulletin: the Statistics table said as sentences.
 *
 * Deterministic all the way down — silhouettes picked by the thresholds the
 * app already uses (the project maxima, the coupling), i18n templates with
 * toned segments, never a model. A sentence cites the fact that makes its
 * files remarkable, in one color; files with nothing remarkable are counted,
 * not described. Maintainability is not the bulletin's business: the grains
 * above it show it.
 */

export interface Phrase {
  spans: BulletinSpan[];
  /** The files behind the phrase, riskiest first: one opens, several unfold. */
  files: RiskScore[];
  /** The anchor toward the quadrant: the phrase's top risk. */
  pill: string;
  pillLevel: "high" | "medium" | "low";
}

type Silhouette = "focus" | "pivot" | "contract" | "rest";

const clamp = (score: RiskScore) => Math.round(Math.min(100, Math.max(0, score.score)));

/** First match wins, heaviest silhouette first. */
function silhouette(score: RiskScore): Silhouette {
  if (score.hotspot >= 0.66) return "focus";
  if (score.afferent >= Math.max(3, score.maxAfferent / 2)) return "pivot";
  if (score.lloc <= 5 && score.afferent >= 3) return "contract";
  return "rest";
}

function phrase(spans: BulletinSpan[], files: RiskScore[], counted = false): Phrase {
  // Riskiest first whatever order the files came in: the pill and the unfolding follow it.
  const sorted = [...files].sort((a, b) => b.score - a.score);
  const top = clamp(sorted[0]);
  return {
    spans,
    files: sorted,
    pill: counted && files.length > 1 ? `≤${top}` : String(top),
    pillLevel: top >= 66 ? "high" : top >= 33 ? "medium" : "low",
  };
}

/** `branch`: the branch's scored files, riskiest first (the table's order). */
export function buildBulletin(branch: RiskScore[]): Phrase[] {
  const by: Record<Silhouette, RiskScore[]> = { focus: [], pivot: [], contract: [], rest: [] };
  for (const score of branch) by[silhouette(score)].push(score);

  const phrases: Phrase[] = [];
  for (const score of by.focus) {
    phrases.push(
      phrase(
        t.bulletinFocus(basename(score.file), Math.round(score.cyclomatic), Math.round(score.lloc), Math.round(score.afferent)),
        [score],
      ),
    );
  }
  if (by.pivot.length > 0) {
    phrases.push(
      phrase(
        t.bulletinPivots(
          by.pivot.map((score) => basename(score.file)),
          by.pivot.map((score) => Math.round(score.afferent)),
        ),
        by.pivot,
      ),
    );
  }
  for (const score of by.contract) {
    phrases.push(phrase(t.bulletinContract(basename(score.file), Math.round(score.afferent)), [score]));
  }
  if (by.rest.length > 0) {
    const spans = by.rest.length === branch.length ? t.bulletinNothing(by.rest.length) : t.bulletinRest(by.rest.length);
    phrases.push(phrase(spans, by.rest, true));
  }
  return phrases;
}

/** The sentence as plain text, for titles and tests. */
export const phraseText = (entry: Phrase): string => entry.spans.map((span) => span.text).join("");

// ---------------------------------------------------------------- the beacon

/**
 * The quarter-second answer to "is the branch ok?". Never a composite score:
 * the beacon is the worst of named signals, each one a rule the app already
 * applies — and it says what the instruments see, never "the code is good".
 */
export interface Beacon {
  state: "ok" | "watch" | "break";
  reason: string;
  /** What lights a red or amber beacon: declarations, then sharp quality drops. */
  culprits: Culprit[];
}

/** Why a sharp quality regression lights the beacon. */
export type RegressionCause = "mi-drop" | "cc-rise" | "quality";

/** A culprit the beacon names: what changed, where, and how far it reaches or falls. */
export interface Culprit {
  name: string;
  file: string;
  /** null for a removed declaration or a whole-file regression: the file opens at its top. */
  line: number | null;
  cause: Cause | RegressionCause | null;
  dependents: number | null;
  /** For a regression: the value before the branch and after it. */
  values: { before: number; after: number } | null;
}

function contractCulprits(contracts: ContractChange[], dependents?: (path: string) => number | null): Culprit[] {
  return contracts
    .map((contract) => ({
      name: contract.name,
      file: contract.file,
      line: contract.line,
      cause: contract.cause,
      dependents: dependents ? dependents(contract.file) : null,
      values: null,
    }))
    .sort((a, b) => (b.dependents ?? -1) - (a.dependents ?? -1) || a.name.localeCompare(b.name));
}

const regressionCause = (finding: ReviewFinding): RegressionCause =>
  finding.rule === "maintainability-regression"
    ? "mi-drop"
    : finding.rule.startsWith("complexity") || finding.rule === "new-complex-function"
      ? "cc-rise"
      : "quality";

/** The sharp regressions, widest movement first. */
function regressionCulprits(findings: ReviewFinding[]): Culprit[] {
  const movement = (culprit: Culprit) =>
    culprit.values ? Math.abs(culprit.values.before - culprit.values.after) : 0;
  return findings
    .map((finding) => ({
      name: finding.subject ?? basename(finding.file),
      file: finding.file,
      line: finding.line,
      cause: regressionCause(finding),
      dependents: null,
      values:
        finding.before !== null && finding.after !== null
          ? { before: Math.round(finding.before), after: Math.round(finding.after) }
          : null,
    }))
    .sort((a, b) => movement(b) - movement(a) || a.name.localeCompare(b.name));
}

export function branchBeacon(
  scores: RiskScore[] | null,
  contracts: ContractAnalysis | null,
  dependencies: DependencyChange[] | null,
  review: Review | null,
  dependents?: (path: string) => number | null,
): Beacon | null {
  // Still reading: no verdict is invented while an instrument is silent.
  if (scores === null || contracts === null || dependencies === null) return null;
  const branch = scores.filter((score) => score.onBranch);

  const broken = contracts.contracts.filter((contract) => contract.kind === "broken");
  const sharp = review?.regressions.filter((finding) => finding.severity === "high") ?? [];
  if (broken.length + sharp.length > 0) {
    const files = [...new Set(broken.map((contract) => contract.file))];
    const reach = dependents
      ? files.reduce((sum, file) => sum + Math.max(0, dependents(file) ?? 0), 0)
      : null;
    const drops = sharp.filter((finding) => regressionCause(finding) === "mi-drop").length;
    return {
      state: "break",
      reason: t.beaconBreak(broken.length, drops, sharp.length - drops, reach),
      culprits: [...contractCulprits(broken, dependents), ...regressionCulprits(sharp)],
    };
  }

  const changedDefaults = contracts.contracts.filter((contract) => contract.kind === "default");
  const defaults = changedDefaults.length;
  const hotspots = branch.filter((score) => score.hotspot >= 0.66).length;
  const medium = review?.regressions.filter((finding) => finding.severity === "medium").length ?? 0;
  const moved = dependencies.filter((dependency) => !dependency.dev && dependency.kind !== "updated").length;
  if (defaults + hotspots + medium + moved > 0) {
    return {
      state: "watch",
      reason: t.beaconWatch(defaults, hotspots, medium, moved),
      culprits: contractCulprits(changedDefaults, dependents),
    };
  }

  return { state: "ok", reason: t.beaconOk(branch.length), culprits: [] };
}

// ---------------------------------------------------------------- maintainability

/** The maintainability bands, worst first: the popover's thresholds, now named. */
export type Band = "critique" | "fragile" | "correct" | "sain";
export const BANDS: Band[] = ["critique", "fragile", "correct", "sain"];

export function bandOf(mi: number): Band {
  return mi < 40 ? "critique" : mi < 65 ? "fragile" : mi < 85 ? "correct" : "sain";
}

/** A branch file as one grain of the landscape: its band, its value, and whether the branch made it worse. */
export interface Grain {
  file: string;
  mi: number;
  band: Band;
  /** The value at the merge-base, when the branch lowered it. */
  before: number | null;
}

export interface Maintainability {
  /** Worst band first, then lowest value first: the eye meets the problems first. */
  grains: Grain[];
  /** Files per band, for the one-line legend. */
  counts: Record<Band, number>;
}

/** The landscape row: one grain per scored branch file, and the counts beside them. */
export function branchMaintainability(branch: RiskScore[], review: Review | null): Maintainability | null {
  const before = new Map<string, number>();
  for (const finding of review?.regressions ?? []) {
    if (finding.rule === "maintainability-regression" && finding.before !== null) before.set(finding.file, finding.before);
  }
  const grains: Grain[] = branch
    .filter((score) => score.maintainability !== null)
    .map((score) => {
      const mi = score.maintainability as number;
      const previous = before.get(score.file);
      return { file: score.file, mi, band: bandOf(mi), before: previous !== undefined && previous > mi ? previous : null };
    })
    .sort((a, b) => BANDS.indexOf(a.band) - BANDS.indexOf(b.band) || a.mi - b.mi);
  if (grains.length === 0) return null;
  const counts = { critique: 0, fragile: 0, correct: 0, sain: 0 };
  for (const grain of grains) counts[grain.band]++;
  return { grains, counts };
}
