import type { GitChanges } from "./api";
import { fingerprint } from "./audit";

/**
 * Has the branch moved since the last look? Coming back to Vigie rereads Git,
 * but the instruments behind it (ast-metrics over the whole project, the
 * declarations of every changed file) are heavy: they only run again when the
 * branch is no longer the one they measured.
 *
 * The print holds what Git says (branch, base, merge-base, commits, every
 * change with its line counts) and the content of every changed file still
 * on disk: an agent that rewrites a line it had already changed keeps the
 * same counts, not the same content. A file the branch doesn't touch can only
 * change by becoming a change, or through a commit: both move the print.
 *
 * `contents` gives what each changed file holds now (null: unreadable).
 * The print is null when it can't vouch for the branch: outside a
 * repository, or when a changed file couldn't be read. A null print never
 * matches, so the instruments run again.
 */
export function branchPrint(data: GitChanges, contents: ReadonlyMap<string, string | null>): string | null {
  if (!data.isRepo) return null;
  const changes: unknown[] = [];
  for (const change of [...data.changes].sort((a, b) => a.path.localeCompare(b.path))) {
    let print: string | null = null;
    if (change.status !== "deleted") {
      const content = contents.get(change.path);
      if (content === undefined || content === null) return null;
      print = fingerprint(content);
    }
    changes.push([change.path, change.oldPath, change.status, change.additions, change.deletions, change.uncommitted, print]);
  }
  return JSON.stringify([data.branch, data.base, data.mergeBase, data.commits, changes]);
}
