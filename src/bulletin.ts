import type { RiskScore } from "./api";
import { basename } from "./dom";
import { t, type BulletinSpan } from "./i18n";

/**
 * The branch bulletin: the Statistics table said as sentences.
 *
 * Deterministic all the way down — silhouettes picked by the thresholds the
 * app already uses (the project maxima, the coupling), i18n templates with
 * toned segments, never a model. A sentence cites the fact that makes its
 * files remarkable, in one color; files with nothing remarkable are left out.
 */

export interface Phrase {
  spans: BulletinSpan[];
  /** The files behind the phrase, riskiest first: one opens, several unfold. */
  files: RiskScore[];
  /** The anchor toward the quadrant: the phrase's top risk. */
  pill: string;
  pillLevel: "high" | "medium" | "low";
}

export type Silhouette = "focus" | "pivot" | "contract" | "rest";

const clamp = (score: RiskScore) => Math.round(Math.min(100, Math.max(0, score.score)));

/** First match wins, heaviest silhouette first. The terrain of the signal reads it too. */
export function silhouette(score: RiskScore): Silhouette {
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
  // The unremarkable files are not counted: the terrain only speaks of danger.
  // A branch with no danger at all still says so, rather than leaving the block empty.
  if (phrases.length === 0 && by.rest.length > 0) phrases.push(phrase(t.bulletinNothing(by.rest.length), by.rest, true));
  return phrases;
}

/** The sentence as plain text, for titles and tests. */
export const phraseText = (entry: Phrase): string => entry.spans.map((span) => span.text).join("");
