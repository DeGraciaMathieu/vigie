/**
 * The progressive audit: a "reviewed" mark holds the fingerprint of what was
 * read, falls as soon as the file changes, and the next file to review is the
 * riskiest one left.
 */
import { beforeEach, expect, it } from "vitest";
import {
  auditKey,
  emptyAudit,
  fingerprint,
  loadAudit,
  markReviewed,
  nextToReview,
  reconcile,
  saveAudit,
  unmarkReviewed,
} from "../src/audit";
import { fileChange } from "./fixtures";

beforeEach(() => localStorage.clear());

it("prints the same content the same way, line endings aside, and tells a change apart", () => {
  expect(fingerprint("<?php\nclass A {}\n")).toBe(fingerprint("<?php\r\nclass A {}\r\n"));
  expect(fingerprint("<?php\nclass A {}\n")).not.toBe(fingerprint("<?php\nclass B {}\n"));
});

it("marks, unmarks, and a new mark clears the retouched tag", () => {
  const marked = markReviewed({ reviewed: {}, retouched: ["a.php"] }, "a.php", "p1");
  expect(marked).toEqual({ reviewed: { "a.php": "p1" }, retouched: [] });
  expect(unmarkReviewed(marked, "a.php")).toEqual({ reviewed: {}, retouched: [] });
});

it("a mark whose file changed falls and comes back tagged retouched", () => {
  const state = { reviewed: { "a.php": "p1", "b.php": "p2" }, retouched: [] };
  const changes = [fileChange("a.php"), fileChange("b.php")];
  const next = reconcile(state, changes, new Map([["a.php", "p1"], ["b.php", "changed"]]));
  expect(next).toEqual({ reviewed: { "a.php": "p1" }, retouched: ["b.php"] });
});

it("a file that left the branch loses its mark; an unreadable one keeps it rather than guess", () => {
  const state = { reviewed: { "gone.php": "p1", "locked.php": "p2" }, retouched: ["gone.php"] };
  const next = reconcile(state, [fileChange("locked.php")], new Map([["locked.php", null]]));
  expect(next).toEqual({ reviewed: { "locked.php": "p2" }, retouched: [] });
});

it("the next file to review is the riskiest one left, never the one just marked", () => {
  const changes = [fileChange("calm.php"), fileChange("risky.php"), fileChange("done.php"), fileChange("current.php")];
  const risk = new Map([["calm.php", 5], ["risky.php", 51], ["done.php", 90], ["current.php", 80]]);
  const state = { reviewed: { "done.php": "p" }, retouched: [] };
  expect(nextToReview(changes, state, (path) => risk.get(path) ?? null, "current.php")!.path).toBe("risky.php");
  expect(nextToReview([fileChange("done.php")], state, () => null)).toBeNull();
});

it("an audit belongs to a folder, a branch and its base, and survives a reload", () => {
  const key = auditKey("/work/blog", "feat/x", "origin/main");
  expect(key).not.toBe(auditKey("/work/blog", "feat/y", "origin/main"));
  expect(loadAudit(key)).toEqual(emptyAudit());
  saveAudit(key, { reviewed: { "a.php": "p1" }, retouched: [] });
  expect(loadAudit(key)).toEqual({ reviewed: { "a.php": "p1" }, retouched: [] });
  localStorage.setItem(key, "{ broken");
  expect(loadAudit(key)).toEqual(emptyAudit());
});
