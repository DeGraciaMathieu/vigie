import type { FileChange } from "./api";

/**
 * The progressive audit: the user marks the files they have read as
 * "reviewed", and works their way through the branch.
 *
 * A mark says what the human did, never what the code is worth. It holds the
 * fingerprint of the content that was read: as soon as the file changes (the
 * agent touched it again), the mark falls and the file comes back to review,
 * tagged "retouched" so the user knows why. Marks belong to a folder, a branch
 * and its base, and live in the app's own storage — Vigie still writes
 * nothing into the project it watches.
 */

/** What the audit knows, for one folder, branch and base. */
export interface AuditState {
  /** Reviewed files: path → fingerprint of the content that was read. */
  reviewed: Record<string, string>;
  /** Files whose mark fell because their content changed, until reviewed again. */
  retouched: string[];
}

export const emptyAudit = (): AuditState => ({ reviewed: {}, retouched: [] });

/** Where an audit lives: one per folder, branch and base. */
export const auditKey = (root: string, branch: string, base: string) => `vigie.audit:${root}|${branch}|${base}`;

/**
 * A short, stable fingerprint of a file's content (cyrb53). Not a security
 * hash: it only has to notice that the agent rewrote a file.
 */
export function fingerprint(raw: string): string {
  // The viewer reads CRLF files with LF line endings: both must give the same print.
  const content = raw.replace(/\r\n?/g, "\n");
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < content.length; index++) {
    const code = content.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** A deleted file has no content left to read: its mark holds its deletion. */
export const DELETED = "deleted";

export const markReviewed = (state: AuditState, path: string, print: string): AuditState => ({
  reviewed: { ...state.reviewed, [path]: print },
  retouched: state.retouched.filter((other) => other !== path),
});

export const unmarkReviewed = (state: AuditState, path: string): AuditState => {
  const reviewed = { ...state.reviewed };
  delete reviewed[path];
  return { reviewed, retouched: state.retouched };
};

/**
 * Brings the audit in line with the branch as it is now. A mark whose file
 * left the branch is dropped; a mark whose content changed falls, and its
 * file is tagged retouched. `prints` gives the current fingerprint of every
 * reviewed file still on the branch (null when it could not be read: the
 * mark is kept rather than guessed away).
 */
export function reconcile(state: AuditState, changes: FileChange[], prints: Map<string, string | null>): AuditState {
  const onBranch = new Set(changes.map((change) => change.path));
  const reviewed: Record<string, string> = {};
  const retouched = new Set(state.retouched.filter((path) => onBranch.has(path)));
  for (const [path, print] of Object.entries(state.reviewed)) {
    if (!onBranch.has(path)) continue;
    const now = prints.get(path);
    if (now === undefined || now === null || now === print) {
      reviewed[path] = print;
    } else {
      retouched.add(path);
    }
  }
  return { reviewed, retouched: [...retouched].filter((path) => !(path in reviewed)) };
}

/**
 * The next file to review: the riskiest of those left, then the list order.
 * `risk` gives a file's 0–100 score when known.
 */
export function nextToReview(
  changes: FileChange[],
  state: AuditState,
  risk: (path: string) => number | null,
  after?: string,
): FileChange | null {
  const left = changes.filter((change) => !(change.path in state.reviewed) && change.path !== after);
  if (left.length === 0) return null;
  return [...left].sort((a, b) => (risk(b.path) ?? -1) - (risk(a.path) ?? -1) || a.path.localeCompare(b.path))[0];
}

/** Reads an audit from storage; an unreadable or missing one starts empty. */
export function loadAudit(key: string): AuditState {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (value && typeof value.reviewed === "object" && Array.isArray(value.retouched)) return value as AuditState;
  } catch {
    // storage unavailable or corrupt: the audit starts over
  }
  return emptyAudit();
}

export function saveAudit(key: string, state: AuditState): void {
  try {
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    // storage unavailable: the audit only lasts for this session
  }
}
