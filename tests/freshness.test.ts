/**
 * Coming back to Vigie: the heavy instruments only run again when the branch
 * moved since they measured it.
 */
import { expect, it } from "vitest";
import { branchPrint } from "../src/freshness";
import { fileChange, gitChanges } from "./fixtures";

const data = gitChanges([fileChange("billing/invoice.py"), fileChange("cmd/serve.go", { status: "added" })]);
const contents = new Map([
  ["billing/invoice.py", "def total(lines):\n    return sum(lines)\n"],
  ["cmd/serve.go", "package main\n"],
]);

it("a branch that didn't move prints the same, whatever order Git listed it in", () => {
  const reordered = { ...data, changes: [...data.changes].reverse() };
  expect(branchPrint(reordered, contents)).toBe(branchPrint(data, contents));
});

it("a line rewritten again moves the print, even with the same line counts", () => {
  const rewritten = new Map(contents).set("billing/invoice.py", "def total(lines):\n    return round(sum(lines), 2)\n");
  expect(branchPrint(data, rewritten)).not.toBe(branchPrint(data, contents));
});

it("a new commit, a new change or another merge-base moves the print", () => {
  const print = branchPrint(data, contents);
  expect(branchPrint({ ...data, commits: 2 }, contents)).not.toBe(print);
  expect(branchPrint({ ...data, mergeBase: "def456" }, contents)).not.toBe(print);
  const more = gitChanges([...data.changes, fileChange("web/app.ts", { uncommitted: true })]);
  expect(branchPrint(more, new Map(contents).set("web/app.ts", "export {};\n"))).not.toBe(print);
});

it("a deleted file needs no content; an unreadable one, or no repository, can't vouch for the branch", () => {
  const withDeletion = gitChanges([...data.changes, fileChange("src/lib.rs", { status: "deleted" })]);
  expect(branchPrint(withDeletion, contents)).not.toBeNull();
  expect(branchPrint(data, new Map(contents).set("cmd/serve.go", null))).toBeNull();
  expect(branchPrint(data, new Map([["billing/invoice.py", "x"]]))).toBeNull();
  expect(branchPrint({ ...data, isRepo: false }, contents)).toBeNull();
});
