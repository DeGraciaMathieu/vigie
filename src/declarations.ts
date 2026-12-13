import type { SyntaxNode, Tree } from "@lezer/common";
import type { FileChange } from "./api";

/**
 * The declaration surface of the branch: what the changed files expose to the
 * rest of the project, compared between the merge-base and the working copy.
 *
 * Both versions of each changed file are parsed with the Lezer grammars the
 * viewer already ships for highlighting, their public declarations extracted,
 * paired by qualified name, and classified: broken contract, changed default,
 * widened contract, new surface, likely rename. Everything is compared as
 * written — types are never resolved, this is a diff of declarations, not a
 * type checker.
 */

// ---------------------------------------------------------------- model

export interface Param {
  /** Normalized source text of the parameter, for display. */
  text: string;
  /** Type as written ("" when untyped), for positional comparison. */
  type: string;
  /** A caller may omit it: it has a default, a `?`, or is variadic. */
  optional: boolean;
  variadic: boolean;
  /** Default value as written, "" when none. */
  default: string;
}

export interface Declaration {
  kind: "function" | "method" | "class" | "interface" | "trait" | "enum" | "type" | "const" | "property";
  /** Qualified name: "Invoice::total", "render". The pairing key, with kind. */
  name: string;
  /** Enclosing class-like name, for members. */
  container: string | null;
  /** null for declarations that aren't callable. */
  params: Param[] | null;
  returns: string | null;
  visibility: "public" | "protected";
  static: boolean;
  /** Normalized body text, for kinds compared as a whole (type, const…). */
  text: string | null;
  /** 1-based line of the declaration in its version of the file. */
  line: number;
  /** For class-likes: how many visible members they carry. */
  members: number;
}

export interface ContractChange {
  file: string;
  kind: "broken" | "default" | "widened" | "new" | "renamed";
  name: string;
  /** Display signatures (or names, for a rename); null when there is nothing to show. */
  before: string | null;
  after: string | null;
  /** What happened, when the signatures alone don't say it. */
  note: "removed" | "definition" | null;
  /** Line in the current file (or the base one, for a removed declaration). */
  line: number | null;
  /** protected: the surface of subclasses, not of callers. */
  inherited: boolean;
  /** For a new class-like: its visible member count. */
  members: number | null;
}

export interface ContractAnalysis {
  contracts: ContractChange[];
  /** Changed files whose language is covered and that could be read. */
  analyzedFiles: number;
  /** Files a grammar could not read cleanly: no verdict is invented for them. */
  unreadableFiles: string[];
  /** Changed files left out: unsupported language, binary, unreadable content. */
  skippedFiles: number;
}

/** Reads one version of a file; null when it can't be read (binary, gone…). */
export interface ContractIo {
  current: (path: string) => Promise<string | null>;
  base: (path: string) => Promise<string | null>;
}

/** Beyond this, a branch is a migration, not a review: the rest is skipped. */
const MAX_FILES = 400;

// ---------------------------------------------------------------- languages

type Grammar = "php" | "ts" | "tsx" | "js" | "jsx";

const GRAMMARS: Record<string, Grammar> = {
  php: "php",
  ts: "ts", mts: "ts", cts: "ts",
  tsx: "tsx",
  js: "js", mjs: "js", cjs: "js",
  jsx: "jsx",
};

export function grammarFor(path: string): Grammar | null {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return GRAMMARS[extension] ?? null;
}

async function parserFor(grammar: Grammar): Promise<{ parse: (code: string) => Tree }> {
  if (grammar === "php") return (await import("@codemirror/lang-php")).phpLanguage.parser;
  const javascript = await import("@codemirror/lang-javascript");
  if (grammar === "ts") return javascript.typescriptLanguage.parser;
  if (grammar === "tsx") return javascript.tsxLanguage.parser;
  if (grammar === "jsx") return javascript.jsxLanguage.parser;
  return javascript.javascriptLanguage.parser;
}

// ---------------------------------------------------------------- helpers

const normalize = (text: string) => text.replace(/\s+/g, " ").trim();

function hasErrors(tree: Tree): boolean {
  let found = false;
  tree.iterate({
    enter: (node) => {
      if (node.type.isError) {
        found = true;
        return false;
      }
      return undefined;
    },
  });
  return found;
}

/** Direct child whose node name is exactly `name` (keywords carry their text as name). */
function child(node: SyntaxNode, name: string): SyntaxNode | null {
  for (let current = node.firstChild; current; current = current.nextSibling) {
    if (current.name === name) return current;
  }
  return null;
}

function children(node: SyntaxNode, test: (name: string) => boolean): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  for (let current = node.firstChild; current; current = current.nextSibling) {
    if (test(current.name)) result.push(current);
  }
  return result;
}

/** 1-based line of an offset, against a prebuilt index of line starts. */
function lineIndex(code: string): (offset: number) => number {
  const starts = [0];
  for (let position = code.indexOf("\n"); position !== -1; position = code.indexOf("\n", position + 1)) {
    starts.push(position + 1);
  }
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (starts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
}

// ---------------------------------------------------------------- PHP extraction

const PHP_CLASS_LIKE: Record<string, Declaration["kind"]> = {
  ClassDeclaration: "class",
  InterfaceDeclaration: "interface",
  TraitDeclaration: "trait",
};

function phpVisibility(node: SyntaxNode, code: string): "public" | "protected" | "private" {
  const visibility = child(node, "Visibility");
  const text = visibility ? code.slice(visibility.from, visibility.to) : "public";
  return text === "private" || text === "protected" ? text : "public";
}

/** Type written before the parameter or property name, modifiers aside. */
function phpTypeBefore(node: SyntaxNode, nameFrom: number, code: string): string {
  return normalize(
    code
      .slice(node.from, nameFrom)
      .replace(/\b(?:public|protected|private|static|readonly|var|final)\b/g, "")
      .replace(/\.\.\./g, ""),
  );
}

function phpParams(callable: SyntaxNode, code: string): Param[] {
  const list = child(callable, "ParamList");
  if (!list) return [];
  return children(list, (name) => name.endsWith("Parameter")).map((parameter) => {
    const variableName = child(parameter, "VariableName");
    const nameFrom = variableName?.from ?? parameter.to;
    const nameTo = variableName?.to ?? parameter.to;
    const defaultValue = normalize(code.slice(nameTo, parameter.to).replace(/^\s*=\s*/, ""));
    const variadic = parameter.name === "VariadicParameter" || code.slice(parameter.from, nameFrom).includes("...");
    return {
      text: normalize(code.slice(parameter.from, parameter.to)),
      type: phpTypeBefore(parameter, nameFrom, code),
      optional: defaultValue !== "" || variadic,
      variadic,
      default: defaultValue,
    };
  });
}

/** The written return type: the first `…Type` child after the parameter list. */
function phpReturns(callable: SyntaxNode, code: string): string | null {
  const list = child(callable, "ParamList");
  for (let current = callable.firstChild; current; current = current.nextSibling) {
    if (current.name.endsWith("Type") && (!list || current.from >= list.to)) {
      return normalize(code.slice(current.from, current.to));
    }
  }
  return null;
}

function phpExtract(tree: Tree, code: string): Declaration[] {
  const line = lineIndex(code);
  const declarations: Declaration[] = [];

  const members = (list: SyntaxNode, container: string): number => {
    let visible = 0;
    for (let member = list.firstChild; member; member = member.nextSibling) {
      if (member.name === "MethodDeclaration") {
        const visibility = phpVisibility(member, code);
        const name = child(member, "Name");
        if (visibility === "private" || !name) continue;
        visible++;
        declarations.push({
          kind: "method",
          name: `${container}::${code.slice(name.from, name.to)}`,
          container,
          params: phpParams(member, code),
          returns: phpReturns(member, code),
          visibility,
          static: child(member, "static") !== null,
          text: null,
          line: line(name.from),
          members: 0,
        });
      } else if (member.name === "PropertyDeclaration" || member.name === "ConstDeclaration") {
        const visibility = phpVisibility(member, code);
        if (visibility === "private") continue;
        const isConst = member.name === "ConstDeclaration";
        // `public int $a = 1, $b = 2;`: one VariableDeclarator per name.
        for (const declarator of children(member, (type) => type === "VariableDeclarator")) {
          const nameNode = child(declarator, isConst ? "Name" : "VariableName");
          if (!nameNode) continue;
          const assign = child(declarator, "AssignOp");
          visible++;
          declarations.push({
            kind: isConst ? "const" : "property",
            name: `${container}::${code.slice(nameNode.from, nameNode.to)}`,
            container,
            params: null,
            returns: isConst ? null : phpTypeBefore(member, declarator.from, code),
            visibility,
            static: child(member, "static") !== null,
            text: assign ? normalize(code.slice(assign.to, declarator.to)) : null,
            line: line(nameNode.from),
            members: 0,
          });
        }
      }
    }
    return visible;
  };

  const walk = (node: SyntaxNode): void => {
    for (let current = node.firstChild; current; current = current.nextSibling) {
      const classKind = PHP_CLASS_LIKE[current.name];
      if (classKind) {
        const name = child(current, "Name");
        if (!name) continue;
        const container = code.slice(name.from, name.to);
        const list = child(current, "DeclarationList");
        const visible = list ? members(list, container) : 0;
        declarations.push({
          kind: classKind,
          name: container,
          container: null,
          params: null,
          returns: null,
          visibility: "public",
          static: false,
          text: null,
          line: line(name.from),
          members: visible,
        });
      } else if (current.name === "EnumDeclaration") {
        const name = child(current, "Name");
        if (!name) continue;
        declarations.push({
          kind: "enum",
          name: code.slice(name.from, name.to),
          container: null,
          params: null,
          returns: null,
          visibility: "public",
          static: false,
          text: normalize(code.slice(current.from, current.to)),
          line: line(name.from),
          members: 0,
        });
      } else if (current.name === "FunctionDefinition") {
        const name = child(current, "Name");
        if (!name) continue;
        declarations.push({
          kind: "function",
          name: code.slice(name.from, name.to),
          container: null,
          params: phpParams(current, code),
          returns: phpReturns(current, code),
          visibility: "public",
          static: false,
          text: null,
          line: line(name.from),
          members: 0,
        });
      } else if (current.name !== "Block" || node.name === "NamespaceDefinition") {
        // Function and method bodies hold no file surface; namespace blocks do.
        walk(current);
      }
    }
  };

  walk(tree.topNode);
  return declarations;
}

// ---------------------------------------------------------------- TS/JS extraction

const TS_PATTERN_STARTS = new Set(["VariableDefinition", "ObjectPattern", "ArrayPattern"]);

function tsParams(callable: SyntaxNode, code: string): Param[] {
  const list = child(callable, "ParamList");
  if (!list) return [];
  // "..." precedes the definition it applies to, so it is carried forward.
  let variadicNext = false;
  const params: Param[] = [];
  for (let current = list.firstChild; current; current = current.nextSibling) {
    if (code.slice(current.from, current.to) === "...") {
      variadicNext = true;
      continue;
    }
    if (!TS_PATTERN_STARTS.has(current.name)) continue;
    const variadic = variadicNext;
    variadicNext = false;
    // The segment runs to the next parameter start (or the closing paren).
    let end = list.to - 1;
    for (let after = current.nextSibling; after; after = after.nextSibling) {
      if (TS_PATTERN_STARTS.has(after.name) || code.slice(after.from, after.to) === "...") {
        end = after.from;
        break;
      }
    }
    const segment = code.slice(current.from, end).replace(/,\s*$/, "");
    const optionalMark = /^[^:=]*\?/.test(segment);
    const colon = segment.indexOf(":");
    const equals = segment.indexOf("=");
    const typeEnd = equals === -1 ? segment.length : equals;
    const type = colon !== -1 && (equals === -1 || colon < equals) ? normalize(segment.slice(colon + 1, typeEnd)) : "";
    const defaultValue = equals === -1 ? "" : normalize(segment.slice(equals + 1));
    params.push({
      text: normalize((variadic ? "..." : "") + segment),
      type,
      optional: optionalMark || defaultValue !== "" || variadic,
      variadic,
      default: defaultValue,
    });
  }
  return params;
}

function tsAnnotation(node: SyntaxNode, code: string): string | null {
  const list = child(node, "ParamList");
  for (let current = node.firstChild; current; current = current.nextSibling) {
    if (current.name === "TypeAnnotation" && (!list || current.from >= list.to)) {
      return normalize(code.slice(current.from, current.to).replace(/^:\s*/, ""));
    }
  }
  return null;
}

function tsExtract(tree: Tree, code: string): Declaration[] {
  const line = lineIndex(code);
  const declarations: Declaration[] = [];
  const pending: Declaration[][] = [];
  const exportedNames = new Set<string>();

  const classMembers = (body: SyntaxNode, container: string, sink: Declaration[]): number => {
    let visible = 0;
    for (let member = body.firstChild; member; member = member.nextSibling) {
      if (member.name !== "MethodDeclaration" && member.name !== "PropertyDeclaration") continue;
      const privacy = child(member, "Privacy");
      const privacyText = privacy ? code.slice(privacy.from, privacy.to) : "public";
      if (privacyText === "private" || child(member, "PrivatePropertyDefinition")) continue;
      const name = child(member, "PropertyDefinition");
      if (!name) continue;
      visible++;
      const isMethod = member.name === "MethodDeclaration";
      const equals = child(member, "Equals");
      sink.push({
        kind: isMethod ? "method" : "property",
        name: `${container}.${code.slice(name.from, name.to)}`,
        container,
        params: isMethod ? tsParams(member, code) : null,
        returns: tsAnnotation(member, code),
        visibility: privacyText === "protected" ? "protected" : "public",
        static: child(member, "static") !== null,
        text: isMethod || !equals ? null : normalize(code.slice(equals.to, member.to).replace(/;\s*$/, "")),
        line: line(name.from),
        members: 0,
      });
    }
    return visible;
  };

  const extract = (node: SyntaxNode, sink: Declaration[]): void => {
    if (node.name === "FunctionDeclaration") {
      const name = child(node, "VariableDefinition");
      sink.push({
        kind: "function",
        name: name ? code.slice(name.from, name.to) : "default",
        container: null,
        params: tsParams(node, code),
        returns: tsAnnotation(node, code),
        visibility: "public",
        static: false,
        text: null,
        line: line((name ?? node).from),
        members: 0,
      });
    } else if (node.name === "ClassDeclaration") {
      const name = child(node, "VariableDefinition");
      const container = name ? code.slice(name.from, name.to) : "default";
      const body = child(node, "ClassBody");
      const visible = body ? classMembers(body, container, sink) : 0;
      sink.push({
        kind: "class",
        name: container,
        container: null,
        params: null,
        returns: null,
        visibility: "public",
        static: false,
        text: null,
        line: line((name ?? node).from),
        members: visible,
      });
    } else if (node.name === "VariableDeclaration") {
      for (const definition of children(node, (name) => name === "VariableDefinition")) {
        let end = node.to;
        for (let after = definition.nextSibling; after; after = after.nextSibling) {
          if (after.name === "VariableDefinition") {
            end = after.from;
            break;
          }
        }
        const segment = code.slice(definition.to, end);
        const equals = segment.indexOf("=");
        sink.push({
          kind: "const",
          name: code.slice(definition.from, definition.to),
          container: null,
          params: null,
          returns: equals === -1 ? normalize(segment.replace(/^:\s*/, "").replace(/[,;]\s*$/, "")) || null
            : normalize(segment.slice(0, equals).replace(/^:\s*/, "")) || null,
          visibility: "public",
          static: false,
          text: equals === -1 ? null : normalize(segment.slice(equals + 1).replace(/[,;]\s*$/, "")),
          line: line(definition.from),
          members: 0,
        });
      }
    } else if (node.name === "TypeAliasDeclaration" || node.name === "InterfaceDeclaration" || node.name === "EnumDeclaration") {
      const name = child(node, "TypeDefinition");
      if (!name) return;
      sink.push({
        kind: node.name === "TypeAliasDeclaration" ? "type" : node.name === "InterfaceDeclaration" ? "interface" : "enum",
        name: code.slice(name.from, name.to),
        container: null,
        params: null,
        returns: null,
        visibility: "public",
        static: false,
        text: normalize(code.slice(node.from, node.to)),
        line: line(name.from),
        members: 0,
      });
    }
  };

  for (let top = tree.topNode.firstChild; top; top = top.nextSibling) {
    if (top.name === "ExportDeclaration") {
      const group = child(top, "ExportGroup");
      if (group) {
        for (const name of children(group, (type) => type === "VariableName")) {
          exportedNames.add(code.slice(name.from, name.to));
        }
        continue;
      }
      for (let inner = top.firstChild; inner; inner = inner.nextSibling) extract(inner, declarations);
    } else {
      // Kept aside: only exported afterwards through an `export { … }` group.
      const sink: Declaration[] = [];
      extract(top, sink);
      if (sink.length > 0) pending.push(sink);
    }
  }
  for (const sink of pending) {
    const owner = sink[sink.length - 1];
    if (exportedNames.has(owner.name)) declarations.push(...sink);
  }
  return declarations;
}

// ---------------------------------------------------------------- extraction

export async function extractDeclarations(path: string, code: string): Promise<Declaration[] | null> {
  const grammar = grammarFor(path);
  if (!grammar) return null;
  const parser = await parserFor(grammar);
  const tree = parser.parse(code);
  // A file the grammar can't read cleanly gets no verdict: nothing is invented.
  if (hasErrors(tree)) return null;
  return grammar === "php" ? phpExtract(tree, code) : tsExtract(tree, code);
}

// ---------------------------------------------------------------- display

/** The declaration as the view prints it: `protected static name(params): type`. */
export function formatDeclaration(declaration: Declaration): string {
  const prefix =
    (declaration.visibility === "protected" ? "protected " : "") + (declaration.static ? "static " : "");
  const short = declaration.container ? declaration.name.slice(declaration.container.length + 1).replace(/^[.:]+/, "") : declaration.name;
  if (declaration.params !== null) {
    const params = declaration.params.map((parameter) => parameter.text).join(", ");
    return `${prefix}${short}(${params})${declaration.returns ? `: ${declaration.returns}` : ""}`;
  }
  if (declaration.kind === "property" || declaration.kind === "const") {
    const value = declaration.text ? ` = ${declaration.text}` : "";
    return `${prefix}${declaration.returns ? `${declaration.returns} ` : ""}${short}${value}`.trim();
  }
  return `${prefix}${short}`.trim();
}

// ---------------------------------------------------------------- classification

type Verdict = "broken" | "default" | "widened" | null;

const worst = (a: Verdict, b: Verdict): Verdict => {
  const order: Verdict[] = ["broken", "default", "widened", null];
  return order[Math.min(order.indexOf(a), order.indexOf(b))];
};

/** Positional comparison: names are ignored, a renamed parameter is not surface. */
function compareParams(before: Param[], after: Param[]): Verdict {
  let verdict: Verdict = null;
  const count = Math.max(before.length, after.length);
  for (let index = 0; index < count; index++) {
    const a = before[index];
    const b = after[index];
    if (a && b) {
      if (a.variadic !== b.variadic || a.type !== b.type) return "broken";
      if (!a.optional && b.optional) verdict = worst(verdict, "widened");
      if (a.optional && !b.optional) return "broken";
      if (a.default !== b.default) verdict = worst(verdict, "default");
    } else if (a) {
      // A parameter went away: whoever passed it breaks.
      return "broken";
    } else if (b) {
      if (!b.optional) return "broken";
      verdict = worst(verdict, "widened");
    }
  }
  return verdict;
}

function compareDeclarations(before: Declaration, after: Declaration): Verdict {
  let verdict: Verdict = null;
  if (before.visibility === "public" && after.visibility === "protected") return "broken";
  if (before.visibility === "protected" && after.visibility === "public") verdict = "widened";
  if (before.static !== after.static) return "broken";
  if (before.params !== null || after.params !== null) {
    if ((before.returns ?? "") !== (after.returns ?? "")) return "broken";
    verdict = worst(verdict, compareParams(before.params ?? [], after.params ?? []));
    return verdict;
  }
  if (before.kind === "property" || before.kind === "const") {
    // The text is their value: changing it changes every reader's behavior.
    if ((before.returns ?? "") !== (after.returns ?? "")) return "broken";
    if ((before.text ?? "") !== (after.text ?? "")) verdict = worst(verdict, "default");
    return verdict;
  }
  // Whole-text kinds (type, interface, enum, const): any change is a contract change.
  if ((before.returns ?? "") !== (after.returns ?? "")) return "broken";
  if ((before.text ?? "") !== (after.text ?? "")) return "broken";
  return verdict;
}

const CLASS_LIKE = new Set<Declaration["kind"]>(["class", "interface", "trait", "enum"]);

const key = (declaration: Declaration) => `${declaration.kind}:${declaration.name}`;

/** Signature identity used to suggest a rename between a removed and an added declaration. */
const shape = (declaration: Declaration) =>
  [
    declaration.kind,
    declaration.container ?? "",
    declaration.visibility,
    declaration.static,
    declaration.returns ?? "",
    declaration.params?.map((parameter) => `${parameter.type}|${parameter.optional}|${parameter.variadic}|${parameter.default}`).join(",") ?? "",
    declaration.text ?? "",
  ].join("\n");

export function diffDeclarations(file: string, base: Declaration[], current: Declaration[]): ContractChange[] {
  const baseByKey = new Map(base.map((declaration) => [key(declaration), declaration]));
  const currentByKey = new Map(current.map((declaration) => [key(declaration), declaration]));

  // A class that appears or disappears speaks once, not once per member.
  const bornClasses = new Set(
    current.filter((d) => CLASS_LIKE.has(d.kind) && !baseByKey.has(key(d))).map((d) => d.name),
  );
  const goneClasses = new Set(
    base.filter((d) => CLASS_LIKE.has(d.kind) && !currentByKey.has(key(d))).map((d) => d.name),
  );

  const changes: ContractChange[] = [];
  const removed: Declaration[] = [];
  const added: Declaration[] = [];

  for (const declaration of current) {
    const before = baseByKey.get(key(declaration));
    if (!before) {
      if (declaration.container === null || !bornClasses.has(declaration.container)) added.push(declaration);
      continue;
    }
    const verdict = compareDeclarations(before, declaration);
    if (!verdict) continue;
    const textual =
      declaration.params === null && declaration.kind !== "property" && declaration.kind !== "const";
    changes.push({
      file,
      kind: verdict,
      name: declaration.name,
      before: textual ? null : formatDeclaration(before),
      after: textual ? null : formatDeclaration(declaration),
      note: textual ? "definition" : null,
      line: declaration.line,
      inherited: declaration.visibility === "protected",
      members: null,
    });
  }
  for (const declaration of base) {
    if (currentByKey.has(key(declaration))) continue;
    if (declaration.container !== null && goneClasses.has(declaration.container)) continue;
    removed.push(declaration);
  }

  // One removed and one added declaration with the same shape: likely a rename.
  const addedByShape = new Map<string, Declaration[]>();
  for (const declaration of added) {
    const list = addedByShape.get(shape(declaration)) ?? [];
    list.push(declaration);
    addedByShape.set(shape(declaration), list);
  }
  const renamedAdded = new Set<Declaration>();
  for (const declaration of removed) {
    const candidates = addedByShape.get(shape(declaration));
    if (candidates?.length === 1 && removed.filter((other) => shape(other) === shape(declaration)).length === 1) {
      const target = candidates[0];
      renamedAdded.add(target);
      changes.push({
        file,
        kind: "renamed",
        name: target.name,
        before: declaration.name,
        after: target.name,
        note: null,
        line: target.line,
        inherited: target.visibility === "protected",
        members: null,
      });
      continue;
    }
    changes.push({
      file,
      kind: "broken",
      name: declaration.name,
      before: formatDeclaration(declaration),
      after: null,
      note: "removed",
      line: null,
      inherited: declaration.visibility === "protected",
      members: null,
    });
  }

  for (const declaration of added) {
    if (renamedAdded.has(declaration)) continue;
    // A name alone says enough for a class-like or a whole-text declaration.
    const nameOnly =
      CLASS_LIKE.has(declaration.kind) ||
      (declaration.params === null && declaration.kind === "type");
    changes.push({
      file,
      kind: declaration.container === null ? "new" : "widened",
      name: declaration.name,
      before: null,
      after: nameOnly ? null : formatDeclaration(declaration),
      note: null,
      line: declaration.line,
      inherited: declaration.visibility === "protected",
      members: CLASS_LIKE.has(declaration.kind) ? declaration.members : null,
    });
  }

  return changes;
}

/**
 * The surface's only echo in the navigation: which files carry a broken
 * contract (red) or a changed default (amber). One dot per file, worst wins.
 */
export function surfaceMarks(contracts: ContractChange[]): Map<string, "broken" | "default"> {
  const marks = new Map<string, "broken" | "default">();
  for (const contract of contracts) {
    if (contract.kind !== "broken" && contract.kind !== "default") continue;
    if (contract.kind === "broken" || !marks.has(contract.file)) marks.set(contract.file, contract.kind);
  }
  return marks;
}

// ---------------------------------------------------------------- driver

const SEVERITY: Record<ContractChange["kind"], number> = { broken: 0, default: 1, renamed: 2, widened: 3, new: 4 };

export async function analyzeContracts(changes: FileChange[], io: ContractIo): Promise<ContractAnalysis> {
  const supported = changes.filter((change) => grammarFor(change.path) !== null);
  const kept = supported.slice(0, MAX_FILES);
  let skipped = changes.length - kept.length;
  const unreadable: string[] = [];
  const contracts: ContractChange[] = [];
  let analyzed = 0;

  for (const change of kept) {
    const [currentCode, baseCode] = await Promise.all([
      change.status === "deleted" ? Promise.resolve(null) : io.current(change.path),
      change.status === "added" ? Promise.resolve(null) : io.base(change.oldPath ?? change.path),
    ]);
    if (currentCode === null && baseCode === null) {
      skipped++;
      continue;
    }
    const [current, base] = await Promise.all([
      currentCode === null ? Promise.resolve([]) : extractDeclarations(change.path, currentCode),
      baseCode === null ? Promise.resolve([]) : extractDeclarations(change.oldPath ?? change.path, baseCode),
    ]);
    if (current === null || base === null) {
      unreadable.push(change.path);
      continue;
    }
    analyzed++;
    contracts.push(...diffDeclarations(change.path, base, current));
  }

  contracts.sort(
    (a, b) => SEVERITY[a.kind] - SEVERITY[b.kind] || a.file.localeCompare(b.file) || a.name.localeCompare(b.name),
  );
  return { contracts, analyzedFiles: analyzed, unreadableFiles: unreadable, skippedFiles: skipped };
}
