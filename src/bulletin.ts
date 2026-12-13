import type { DependencyChange, Review, RiskScore } from "./api";
import { basename } from "./dom";
import type { Cause, ContractAnalysis, ContractChange } from "./declarations";
import { t, type BulletinSpan } from "./i18n";

/**
 * The branch bulletin: the Statistics table said as sentences.
 *
 * Deterministic all the way down — silhouettes picked by the thresholds the
 * app already uses (the popover's maintainability bands, the project maxima),
 * i18n templates with toned segments, never a model. A sentence cites at most
 * the one or two facts that make its files remarkable; files with nothing
 * remarkable are counted, not described: that closing sentence is the one
 * that licenses not reading the rest.
 */

export interface Phrase {
  spans: BulletinSpan[];
  /** The files behind the phrase, riskiest first: one opens, several unfold. */
  files: RiskScore[];
  /** The anchor toward the quadrant: the phrase's top risk. */
  pill: string;
  pillLevel: "high" | "medium" | "low";
}

type Silhouette = "focus" | "pivot" | "contract" | "fragile" | "calm";

const clamp = (score: RiskScore) => Math.round(Math.min(100, Math.max(0, score.score)));

/** First match wins, heaviest silhouette first. */
function silhouette(score: RiskScore): Silhouette {
  if (score.hotspot >= 0.66) return "focus";
  if (score.afferent >= Math.max(3, score.maxAfferent / 2)) return "pivot";
  if (score.lloc <= 5 && score.afferent >= 3) return "contract";
  if (score.maintainability !== null && score.maintainability < 65) return "fragile";
  return "calm";
}

/** The coupling nuance closes individual sentences: it is what says the stakes. */
const nuance = (afferent: number): BulletinSpan[] =>
  afferent <= 1 ? t.bulletinLocal(Math.round(afferent)) : t.bulletinSpread(Math.round(afferent));

function phrase(spans: BulletinSpan[], files: RiskScore[]): Phrase {
  const top = clamp(files[0]);
  return {
    spans,
    files,
    pill: files.length > 1 && silhouette(files[0]) === "calm" ? `≤${top}` : String(top),
    pillLevel: top >= 66 ? "high" : top >= 33 ? "medium" : "low",
  };
}

/** The deepest folder the files share, to name a grouped sentence. */
export function commonPlace(files: string[]): string | null {
  const segmentLists = files.map((file) => file.split("/").slice(0, -1));
  const first = segmentLists[0] ?? [];
  let depth = 0;
  while (depth < first.length && segmentLists.every((segments) => segments[depth] === first[depth])) depth++;
  return depth > 0 ? first[depth - 1] : null;
}

/** `branch`: the branch's scored files, riskiest first (the table's order). */
export function buildBulletin(branch: RiskScore[]): Phrase[] {
  const by: Record<Silhouette, RiskScore[]> = { focus: [], pivot: [], contract: [], fragile: [], calm: [] };
  for (const score of branch) by[silhouette(score)].push(score);

  const phrases: Phrase[] = [];
  for (const score of by.focus) {
    phrases.push(
      phrase(
        [...t.bulletinFocus(basename(score.file), Math.round(score.cyclomatic), Math.round(score.lloc), score.maintainability), ...nuance(score.afferent)],
        [score],
      ),
    );
  }
  if (by.pivot.length > 0) {
    const contained = by.pivot.every(
      (score) => score.maxCyclomatic === 0 || score.cyclomatic / score.maxCyclomatic < 0.66,
    );
    phrases.push(
      phrase(
        t.bulletinPivots(
          by.pivot.map((score) => basename(score.file)),
          by.pivot.map((score) => Math.round(score.afferent)),
          contained,
        ),
        by.pivot,
      ),
    );
  }
  for (const score of by.contract) {
    phrases.push(phrase(t.bulletinContract(basename(score.file), Math.round(score.lloc), Math.round(score.afferent)), [score]));
  }
  if (by.fragile.length === 1) {
    const score = by.fragile[0];
    phrases.push(
      phrase([...t.bulletinFragile(basename(score.file), score.maintainability as number), ...nuance(score.afferent)], [score]),
    );
  } else if (by.fragile.length > 1) {
    const values = by.fragile.map((score) => Math.round(score.maintainability as number));
    const spans = t.bulletinFragileGroup(
      by.fragile.length,
      commonPlace(by.fragile.map((score) => score.file)),
      Math.min(...values),
      Math.max(...values),
    );
    const local = by.fragile.every((score) => score.afferent <= 1);
    phrases.push(phrase([...spans, ...(local ? t.bulletinGroupLocal() : [{ text: "." }])], by.fragile));
  }
  if (by.calm.length > 0) {
    const spans = by.calm.length === branch.length ? t.bulletinAllCalm(by.calm.length) : t.bulletinCalm(by.calm.length);
    phrases.push(phrase(spans, by.calm));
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
  /** The declarations behind a red or amber beacon, widest reach first. */
  culprits: Culprit[];
}

/** A declaration the beacon names: what changed, where, and how far it reaches. */
export interface Culprit {
  name: string;
  file: string;
  /** null for a removed declaration: the file opens at its top. */
  line: number | null;
  cause: Cause | null;
  dependents: number | null;
}

function culprits(contracts: ContractChange[], dependents?: (path: string) => number | null): Culprit[] {
  return contracts
    .map((contract) => ({
      name: contract.name,
      file: contract.file,
      line: contract.line,
      cause: contract.cause,
      dependents: dependents ? dependents(contract.file) : null,
    }))
    .sort((a, b) => (b.dependents ?? -1) - (a.dependents ?? -1) || a.name.localeCompare(b.name));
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
  const critical = review?.regressions.filter((finding) => finding.severity === "high").length ?? 0;
  if (broken.length + critical > 0) {
    const files = [...new Set(broken.map((contract) => contract.file))];
    const reach = dependents
      ? files.reduce((sum, file) => sum + Math.max(0, dependents(file) ?? 0), 0)
      : null;
    return { state: "break", reason: t.beaconBreak(broken.length, critical, reach), culprits: culprits(broken, dependents) };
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
      culprits: culprits(changedDefaults, dependents),
    };
  }

  return { state: "ok", reason: t.beaconOk(branch.length), culprits: [] };
}
