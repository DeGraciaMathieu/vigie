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
  kind: "function" | "method" | "class" | "interface" | "trait" | "enum" | "type" | "const" | "property" | "case";
  /** Qualified name: "Invoice::total", "render". The pairing key, with kind. */
  name: string;
  /** Enclosing class-like name, for members. */
  container: string | null;
  /** null for declarations that aren't callable. */
  params: Param[] | null;
  returns: string | null;
  visibility: "public" | "protected";
  static: boolean;
  /** Extra modifiers that bind callers: async, unsafe, generics… */
  flags?: string;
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
  note: "removed" | "definition" | "exhaustive" | null;
  /** Line in the current file (or the base one, for a removed declaration). */
  line: number | null;
  /** protected: the surface of subclasses, not of callers. */
  inherited: boolean;
  /** For a new class-like: its visible member count. */
  members: number | null;
  /** Enclosing class-like, for grouping in the view. */
  container: string | null;
  /** The declaration's kind, for group labels (méthodes, cas, propriétés…). */
  member: Declaration["kind"] | null;
  /** The rule that decided a caller-facing verdict, for the beacon's culprits. */
  cause: Cause | null;
}

/** Why a declaration is breaking or carries a changed default. */
export type Cause =
  | "removed"
  | "type"
  | "param-required"
  | "param-removed"
  | "visibility"
  | "static"
  | "modifiers"
  | "definition"
  | "default"
  | "value";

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

type Grammar = "php" | "ts" | "tsx" | "js" | "jsx" | "py" | "rs" | "go";

const GRAMMARS: Record<string, Grammar> = {
  php: "php",
  ts: "ts", mts: "ts", cts: "ts",
  tsx: "tsx",
  js: "js", mjs: "js", cjs: "js",
  jsx: "jsx",
  py: "py",
  rs: "rs",
  go: "go",
};

export function grammarFor(path: string): Grammar | null {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return GRAMMARS[extension] ?? null;
}

async function parserFor(grammar: Grammar): Promise<{ parse: (code: string) => Tree }> {
  if (grammar === "php") return (await import("@codemirror/lang-php")).phpLanguage.parser;
  if (grammar === "py") return (await import("@codemirror/lang-python")).pythonLanguage.parser;
  if (grammar === "rs") return (await import("@codemirror/lang-rust")).rustLanguage.parser;
  if (grammar === "go") return (await import("@codemirror/lang-go")).goLanguage.parser;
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

/** Every descendant with that node name, at any depth. */
function descendants(node: SyntaxNode, name: string): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  const walk = (parent: SyntaxNode): void => {
    for (let current = parent.firstChild; current; current = current.nextSibling) {
      if (current.name === name) result.push(current);
      else walk(current);
    }
  };
  walk(node);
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
      } else if (member.name === "EnumCase") {
        const name = child(member, "Name");
        if (!name) continue;
        visible++;
        declarations.push({
          kind: "case",
          name: `${container}::${code.slice(name.from, name.to)}`,
          container,
          params: null,
          returns: null,
          visibility: "public",
          static: false,
          // The whole case, value included: a backed value that moves breaks.
          text: normalize(code.slice(member.from, member.to)),
          line: line(name.from),
          members: 0,
        });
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
        const enumName = code.slice(name.from, name.to);
        // Cases and methods are members; the enum itself only owns its backing type.
        const body = child(current, "EnumBody");
        const visible = body ? members(body, enumName) : 0;
        declarations.push({
          kind: "enum",
          name: enumName,
          container: null,
          params: null,
          returns: phpReturns(current, code),
          visibility: "public",
          static: false,
          text: null,
          line: line(name.from),
          members: visible,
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
    } else if (node.name === "EnumDeclaration") {
      const name = child(node, "TypeDefinition");
      if (!name) return;
      const enumName = code.slice(name.from, name.to);
      const body = child(node, "EnumBody");
      const cases = body ? children(body, (type) => type === "PropertyName") : [];
      for (const propertyName of cases) {
        // The case runs to the next one: its initializer travels with it.
        let end = body!.to - 1;
        for (let after = propertyName.nextSibling; after; after = after.nextSibling) {
          if (after.name === "PropertyName") {
            end = after.from;
            break;
          }
        }
        sink.push({
          kind: "case",
          name: `${enumName}.${code.slice(propertyName.from, propertyName.to)}`,
          container: enumName,
          params: null,
          returns: null,
          visibility: "public",
          static: false,
          text: normalize(code.slice(propertyName.from, end).replace(/,\s*$/, "")),
          line: line(propertyName.from),
          members: 0,
        });
      }
      sink.push({
        kind: "enum",
        name: enumName,
        container: null,
        params: null,
        returns: null,
        visibility: "public",
        static: false,
        text: null,
        line: line(name.from),
        members: cases.length,
      });
    } else if (node.name === "TypeAliasDeclaration" || node.name === "InterfaceDeclaration") {
      const name = child(node, "TypeDefinition");
      if (!name) return;
      sink.push({
        kind: node.name === "TypeAliasDeclaration" ? "type" : "interface",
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

// ---------------------------------------------------------------- Python extraction

/** Hidden by convention: a leading underscore — dunders (__init__) stay surface. */
const pyHidden = (name: string) =>
  name.startsWith("_") && !(name.startsWith("__") && name.endsWith("__"));

function pyParams(callable: SyntaxNode, code: string, dropSelf: boolean): Param[] {
  const list = child(callable, "ParamList");
  if (!list) return [];
  const params: Param[] = [];
  // A parameter name only follows "(" or ",": a name inside a default is a value.
  let expecting = true;
  let star = "";
  let current: { name: SyntaxNode; star: string; type: string; assign: SyntaxNode | null; end: number } | null = null;
  const close = (end: number) => {
    if (!current) return;
    const defaultValue = current.assign ? normalize(code.slice(current.assign.to, end)) : "";
    const variadic = current.star !== "";
    params.push({
      text: normalize(code.slice(current.name.from - current.star.length, end)),
      type: current.type,
      optional: defaultValue !== "" || variadic,
      variadic,
      default: defaultValue,
    });
    current = null;
  };
  for (let node = list.firstChild; node; node = node.nextSibling) {
    const text = code.slice(node.from, node.to);
    if (text === "(" ) continue;
    if (text === "," || text === ")") {
      close(node.from);
      expecting = true;
      star = "";
      continue;
    }
    if (text === "*" || text === "**") {
      // A bare "*" is the keyword-only separator; glued to a name, a variadic.
      if (node.nextSibling?.from === node.to) star = text;
      continue;
    }
    if (expecting && node.name === "VariableName") {
      current = { name: node, star, type: "", assign: null, end: list.to };
      expecting = false;
    } else if (current && node.name === "TypeDef") {
      current.type = normalize(text.replace(/^:\s*/, ""));
    } else if (current && node.name === "AssignOp" && !current.assign) {
      current.assign = node;
    }
  }
  close(list.to - 1);
  if (dropSelf && params.length > 0 && ["self", "cls"].includes(params[0].text)) params.shift();
  return params;
}

function pyExtract(tree: Tree, code: string): Declaration[] {
  const line = lineIndex(code);
  const declarations: Declaration[] = [];

  // `__all__` is the module's own word on what it exports: it wins when present.
  let allNames: Set<string> | null = null;
  for (let top = tree.topNode.firstChild; top; top = top.nextSibling) {
    if (top.name !== "AssignStatement") continue;
    const name = child(top, "VariableName");
    if (!name || code.slice(name.from, name.to) !== "__all__") continue;
    allNames = new Set(descendants(top, "String").map((node) => code.slice(node.from + 1, node.to - 1)));
  }
  const isPublic = (name: string) => (allNames ? allNames.has(name) : !pyHidden(name));

  const pyFunction = (
    node: SyntaxNode,
    container: string | null,
    decorators: string[],
  ): Declaration | null => {
    const name = child(node, "VariableName");
    if (!name) return null;
    const short = code.slice(name.from, name.to);
    const isStatic = decorators.some((decorator) => decorator === "staticmethod" || decorator === "classmethod");
    const returnsNode = children(node, (type) => type === "TypeDef").find((candidate) =>
      code.slice(candidate.from, candidate.to).startsWith("->"),
    );
    return {
      kind: container ? "method" : "function",
      name: container ? `${container}.${short}` : short,
      container,
      params: pyParams(node, code, container !== null && !isStatic),
      returns: returnsNode ? normalize(code.slice(returnsNode.from, returnsNode.to).replace(/^->\s*/, "")) : null,
      visibility: "public",
      static: isStatic,
      flags: child(node, "async") ? "async" : "",
      text: null,
      line: line(name.from),
      members: 0,
    };
  };

  const pyAssign = (node: SyntaxNode, container: string | null): Declaration | null => {
    const name = child(node, "VariableName");
    if (!name) return null;
    const short = code.slice(name.from, name.to);
    if (short === "__all__") return null;
    const typeDef = child(node, "TypeDef");
    const assign = child(node, "AssignOp");
    return {
      kind: container ? "property" : "const",
      name: container ? `${container}.${short}` : short,
      container,
      params: null,
      returns: typeDef ? normalize(code.slice(typeDef.from, typeDef.to).replace(/^:\s*/, "")) : null,
      visibility: "public",
      static: false,
      text: assign ? normalize(code.slice(assign.to, node.to)) : null,
      line: line(name.from),
      members: 0,
    };
  };

  const handle = (node: SyntaxNode, container: string | null, decorators: string[]): void => {
    // __all__ governs the module's names; inside a class, only the underscore convention speaks.
    const visible = (short: string) => (container === null ? isPublic(short) : !pyHidden(short));
    if (node.name === "DecoratedStatement") {
      const pending = children(node, (type) => type === "Decorator").map((decorator) =>
        normalize(code.slice(decorator.from + 1, decorator.to)),
      );
      for (let inner = node.firstChild; inner; inner = inner.nextSibling) {
        if (inner.name !== "Decorator") handle(inner, container, pending);
      }
    } else if (node.name === "FunctionDefinition") {
      const declaration = pyFunction(node, container, decorators);
      if (declaration && visible(declaration.name.slice((container?.length ?? -1) + 1))) declarations.push(declaration);
    } else if (node.name === "ClassDefinition" && container === null) {
      const name = child(node, "VariableName");
      if (!name) return;
      const className = code.slice(name.from, name.to);
      if (!isPublic(className)) return;
      const before = declarations.length;
      const body = child(node, "Body");
      for (let member = body?.firstChild ?? null; member; member = member.nextSibling) {
        handle(member, className, []);
      }
      declarations.push({
        kind: "class",
        name: className,
        container: null,
        params: null,
        returns: null,
        visibility: "public",
        static: false,
        text: null,
        line: line(name.from),
        members: declarations.length - before,
      });
    } else if (node.name === "AssignStatement") {
      const declaration = pyAssign(node, container);
      if (declaration && visible(declaration.name.slice((container?.length ?? -1) + 1))) declarations.push(declaration);
    }
  };

  for (let top = tree.topNode.firstChild; top; top = top.nextSibling) handle(top, null, []);
  return declarations;
}

// ---------------------------------------------------------------- Rust extraction

/** Only a plain `pub` is the world's surface; pub(crate) stays home. */
function rustIsPub(node: SyntaxNode, code: string): boolean {
  const vis = child(node, "Vis");
  return vis !== null && code.slice(vis.from, vis.to) === "pub";
}

function rustTypeAfter(node: SyntaxNode, after: number, code: string): string | null {
  for (let current = node.firstChild; current; current = current.nextSibling) {
    if (current.from >= after && current.name.includes("Type")) {
      return normalize(code.slice(current.from, current.to));
    }
  }
  return null;
}

function rustParams(callable: SyntaxNode, code: string): Param[] {
  const list = child(callable, "ParamList");
  if (!list) return [];
  const params: Param[] = [];
  for (let node = list.firstChild; node; node = node.nextSibling) {
    if (node.name === "SelfParameter") {
      // &self vs &mut self binds callers: it compares like any other type.
      const text = normalize(code.slice(node.from, node.to));
      params.push({ text, type: text, optional: false, variadic: false, default: "" });
    } else if (node.name === "Parameter") {
      const text = normalize(code.slice(node.from, node.to));
      const colon = text.indexOf(":");
      params.push({
        text,
        type: colon === -1 ? text : normalize(text.slice(colon + 1)),
        optional: false,
        variadic: false,
        default: "",
      });
    }
  }
  return params;
}

function rustFlags(item: SyntaxNode, code: string): string {
  const flags: string[] = [];
  for (const keyword of ["async", "unsafe", "const"]) {
    if (child(item, keyword)) flags.push(keyword);
  }
  const generics = child(item, "TypeParamList");
  if (generics) flags.push(normalize(code.slice(generics.from, generics.to)));
  return flags.join(" ");
}

const RUST_TEXT_ITEMS: Record<string, Declaration["kind"]> = {
  StructItem: "class",
  TraitItem: "trait",
  TypeItem: "type",
};

function rustExtract(tree: Tree, code: string): Declaration[] {
  const line = lineIndex(code);
  const declarations: Declaration[] = [];

  const rustFunction = (item: SyntaxNode, container: string | null): void => {
    const name = child(item, "BoundIdentifier");
    if (!name) return;
    const list = child(item, "ParamList");
    declarations.push({
      kind: container ? "method" : "function",
      name: container ? `${container}::${code.slice(name.from, name.to)}` : code.slice(name.from, name.to),
      container,
      params: rustParams(item, code),
      returns: rustTypeAfter(item, list?.to ?? name.to, code),
      visibility: "public",
      static: false,
      flags: rustFlags(item, code),
      text: null,
      line: line(name.from),
      members: 0,
    });
  };

  for (let item = tree.topNode.firstChild; item; item = item.nextSibling) {
    if (item.name === "FunctionItem" && rustIsPub(item, code)) {
      rustFunction(item, null);
    } else if (RUST_TEXT_ITEMS[item.name] && rustIsPub(item, code)) {
      const name = child(item, "TypeIdentifier");
      if (!name) continue;
      const list = child(item, "FieldDeclarationList") ?? child(item, "DeclarationList");
      const visible = list
        ? children(list, (type) => type === "FieldDeclaration" || type === "FunctionItem").filter(
            (member) => member.name === "FunctionItem" || rustIsPub(member, code),
          ).length
        : 0;
      declarations.push({
        kind: RUST_TEXT_ITEMS[item.name],
        name: code.slice(name.from, name.to),
        container: null,
        params: null,
        returns: null,
        visibility: "public",
        static: false,
        text: normalize(code.slice(item.from, item.to)),
        line: line(name.from),
        members: visible,
      });
    } else if (item.name === "EnumItem" && rustIsPub(item, code)) {
      const name = child(item, "TypeIdentifier");
      if (!name) continue;
      const enumName = code.slice(name.from, name.to);
      const list = child(item, "EnumVariantList");
      const variants = list ? children(list, (type) => type === "EnumVariant") : [];
      for (const variant of variants) {
        const identifier = child(variant, "Identifier");
        if (!identifier) continue;
        declarations.push({
          kind: "case",
          name: `${enumName}::${code.slice(identifier.from, identifier.to)}`,
          container: enumName,
          params: null,
          returns: null,
          visibility: "public",
          static: false,
          // The whole variant, payload included: a payload that moves breaks.
          text: normalize(code.slice(variant.from, variant.to)),
          line: line(identifier.from),
          members: 0,
        });
      }
      declarations.push({
        kind: "enum",
        name: enumName,
        container: null,
        params: null,
        returns: null,
        visibility: "public",
        static: false,
        flags: rustFlags(item, code),
        text: null,
        line: line(name.from),
        members: variants.length,
      });
    } else if ((item.name === "ConstItem" || item.name === "StaticItem") && rustIsPub(item, code)) {
      const name = child(item, "BoundIdentifier");
      if (!name) continue;
      const equals = code.indexOf("=", name.to);
      declarations.push({
        kind: "const",
        name: code.slice(name.from, name.to),
        container: null,
        params: null,
        returns: rustTypeAfter(item, name.to, code),
        visibility: "public",
        static: false,
        text: equals === -1 ? null : normalize(code.slice(equals + 1, item.to).replace(/;\s*$/, "")),
        line: line(name.from),
        members: 0,
      });
    } else if (item.name === "ImplItem" && !child(item, "for")) {
      // Inherent impls only: a trait impl's surface is the trait's.
      const target = child(item, "TypeIdentifier");
      const list = child(item, "DeclarationList");
      if (!target || !list) continue;
      const container = code.slice(target.from, target.to);
      for (const member of children(list, (type) => type === "FunctionItem")) {
        if (rustIsPub(member, code)) rustFunction(member, container);
      }
    }
  }
  return declarations;
}

// ---------------------------------------------------------------- Go extraction

const goIsPublic = (name: string) => /^[A-Z]/.test(name);

/** `(a, b int)` declares two parameters; an unnamed one is its type alone. */
function goParams(list: SyntaxNode | null, code: string): Param[] {
  if (!list) return [];
  const params: Param[] = [];
  for (const parameter of children(list, (type) => type === "Parameter")) {
    const names = children(parameter, (type) => type === "DefName").map((node) => code.slice(node.from, node.to));
    const variadic = code.slice(parameter.from, parameter.to).includes("...");
    const lastName = children(parameter, (type) => type === "DefName").pop();
    const type = normalize(
      code.slice(lastName ? lastName.to : parameter.from, parameter.to).replace(/^[\s,]*/, "").replace(/\.\.\./, ""),
    );
    for (const name of names.length > 0 ? names : [""]) {
      params.push({
        text: normalize(`${name} ${variadic ? "..." : ""}${type}`),
        type,
        optional: variadic,
        variadic,
        default: "",
      });
    }
  }
  return params;
}

/** Whatever follows the parameter list before the body: one type or a tuple. */
function goResult(params: SyntaxNode, code: string): string | null {
  for (let current = params.nextSibling; current; current = current.nextSibling) {
    if (current.name === "Block") return null;
    if (current.name === "Parameters" || current.name.includes("Type") || current.name === "TypeName") {
      return normalize(code.slice(current.from, current.to));
    }
  }
  return null;
}

function goExtract(tree: Tree, code: string): Declaration[] {
  const line = lineIndex(code);
  const declarations: Declaration[] = [];

  for (let decl = tree.topNode.firstChild; decl; decl = decl.nextSibling) {
    if (decl.name === "FunctionDecl") {
      const name = child(decl, "DefName");
      if (!name || !goIsPublic(code.slice(name.from, name.to))) continue;
      const params = child(decl, "Parameters");
      declarations.push({
        kind: "function",
        name: code.slice(name.from, name.to),
        container: null,
        params: goParams(params, code),
        returns: params ? goResult(params, code) : null,
        visibility: "public",
        static: false,
        text: null,
        line: line(name.from),
        members: 0,
      });
    } else if (decl.name === "MethodDecl") {
      // func (i *Invoice) Total(...): the receiver is the first Parameters.
      const name = child(decl, "FieldName");
      if (!name || !goIsPublic(code.slice(name.from, name.to))) continue;
      const lists = children(decl, (type) => type === "Parameters");
      const receiver = lists[0] ? child(lists[0], "Parameter") : null;
      const pointer = receiver ? child(receiver, "PointerType") : null;
      const receiverType = receiver ? child(pointer ?? receiver, "TypeName") : null;
      if (!receiverType) continue;
      const container = code.slice(receiverType.from, receiverType.to);
      declarations.push({
        kind: "method",
        name: `${container}::${code.slice(name.from, name.to)}`,
        container,
        params: goParams(lists[1] ?? null, code),
        returns: lists[1] ? goResult(lists[1], code) : null,
        visibility: "public",
        static: false,
        text: null,
        line: line(name.from),
        members: 0,
      });
    } else if (decl.name === "TypeDecl") {
      for (const spec of children(decl, (type) => type === "TypeSpec")) {
        const name = child(spec, "DefName");
        if (!name || !goIsPublic(code.slice(name.from, name.to))) continue;
        const struct = child(spec, "StructType");
        const iface = child(spec, "InterfaceType");
        const body = struct ?? iface;
        const visible = body
          ? descendants(body, "FieldName").filter((fieldName) => goIsPublic(code.slice(fieldName.from, fieldName.to)))
              .length
          : 0;
        declarations.push({
          kind: struct ? "class" : iface ? "interface" : "type",
          name: code.slice(name.from, name.to),
          container: null,
          params: null,
          returns: null,
          visibility: "public",
          static: false,
          text: normalize(code.slice(spec.from, spec.to)),
          line: line(name.from),
          members: visible,
        });
      }
    } else if (decl.name === "ConstDecl" || decl.name === "VarDecl") {
      for (const spec of children(decl, (type) => type === "ConstSpec" || type === "VarSpec")) {
        const equals = code.slice(spec.from, spec.to).indexOf("=");
        const typeName = child(spec, "TypeName");
        for (const name of children(spec, (type) => type === "DefName")) {
          const short = code.slice(name.from, name.to);
          if (!goIsPublic(short)) continue;
          declarations.push({
            kind: "const",
            name: short,
            container: null,
            params: null,
            returns: typeName ? normalize(code.slice(typeName.from, typeName.to)) : null,
            visibility: "public",
            static: false,
            text: equals === -1 ? null : normalize(code.slice(spec.from + equals + 1, spec.to)),
            line: line(name.from),
            members: 0,
          });
        }
      }
    }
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
  if (grammar === "php") return phpExtract(tree, code);
  if (grammar === "py") return pyExtract(tree, code);
  if (grammar === "rs") return rustExtract(tree, code);
  if (grammar === "go") return goExtract(tree, code);
  return tsExtract(tree, code);
}

// ---------------------------------------------------------------- display

/** The declaration as the view prints it: `protected static name(params): type`. */
export function formatDeclaration(declaration: Declaration): string {
  const prefix =
    (declaration.visibility === "protected" ? "protected " : "") +
    (declaration.static ? "static " : "") +
    (declaration.flags ? `${declaration.flags} ` : "");
  const short = declaration.container ? declaration.name.slice(declaration.container.length + 1).replace(/^[.:]+/, "") : declaration.name;
  if (declaration.params !== null) {
    const params = declaration.params.map((parameter) => parameter.text).join(", ");
    return `${prefix}${short}(${params})${declaration.returns ? `: ${declaration.returns}` : ""}`;
  }
  if (declaration.kind === "property" || declaration.kind === "const") {
    const value = declaration.text ? ` = ${declaration.text}` : "";
    return `${prefix}${declaration.returns ? `${declaration.returns} ` : ""}${short}${value}`.trim();
  }
  // A case displays whole, value or payload included.
  if (declaration.kind === "case") return `${prefix}${declaration.text ?? short}`.trim();
  return `${prefix}${short}`.trim();
}

// ---------------------------------------------------------------- classification

type Verdict = "broken" | "default" | "widened" | null;

/** A verdict and the rule behind it: the first rule of the worst verdict wins. */
interface Outcome {
  verdict: Verdict;
  cause: Cause | null;
}

const NONE: Outcome = { verdict: null, cause: null };
const VERDICT_ORDER: Verdict[] = ["broken", "default", "widened", null];
const broken = (cause: Cause): Outcome => ({ verdict: "broken", cause });

const worst = (a: Outcome, b: Outcome): Outcome =>
  VERDICT_ORDER.indexOf(b.verdict) < VERDICT_ORDER.indexOf(a.verdict) ? b : a;

/** Positional comparison: names are ignored, a renamed parameter is not surface. */
function compareParams(before: Param[], after: Param[]): Outcome {
  let outcome = NONE;
  const count = Math.max(before.length, after.length);
  for (let index = 0; index < count; index++) {
    const a = before[index];
    const b = after[index];
    if (a && b) {
      if (a.variadic !== b.variadic || a.type !== b.type) return broken("type");
      if (a.optional && !b.optional) return broken("param-required");
      if (!a.optional && b.optional) outcome = worst(outcome, { verdict: "widened", cause: null });
      if (a.default !== b.default) outcome = worst(outcome, { verdict: "default", cause: "default" });
    } else if (a) {
      // A parameter went away: whoever passed it breaks.
      return broken("param-removed");
    } else if (b) {
      if (!b.optional) return broken("param-required");
      outcome = worst(outcome, { verdict: "widened", cause: null });
    }
  }
  return outcome;
}

function compareDeclarations(before: Declaration, after: Declaration): Outcome {
  let outcome = NONE;
  if (before.visibility === "public" && after.visibility === "protected") return broken("visibility");
  if (before.visibility === "protected" && after.visibility === "public") outcome = { verdict: "widened", cause: null };
  if (before.static !== after.static) return broken("static");
  if ((before.flags ?? "") !== (after.flags ?? "")) return broken("modifiers");
  if (before.params !== null || after.params !== null) {
    if ((before.returns ?? "") !== (after.returns ?? "")) return broken("type");
    return worst(outcome, compareParams(before.params ?? [], after.params ?? []));
  }
  if (before.kind === "property" || before.kind === "const") {
    // The text is their value: changing it changes every reader's behavior.
    if ((before.returns ?? "") !== (after.returns ?? "")) return broken("type");
    if ((before.text ?? "") !== (after.text ?? "")) {
      outcome = worst(outcome, { verdict: "default", cause: before.kind === "property" ? "default" : "value" });
    }
    return outcome;
  }
  // A case is its value: a backed value or a payload that moves breaks.
  if (before.kind === "case") {
    return (before.text ?? "") !== (after.text ?? "") ? broken("value") : outcome;
  }
  // Whole-text kinds (type, interface, enum…): any change is a contract change.
  if ((before.returns ?? "") !== (after.returns ?? "")) return broken("type");
  if ((before.text ?? "") !== (after.text ?? "")) return broken("definition");
  return outcome;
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
    declaration.flags ?? "",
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
    const { verdict, cause } = compareDeclarations(before, declaration);
    if (!verdict) continue;
    const textual =
      declaration.params === null &&
      declaration.kind !== "property" &&
      declaration.kind !== "const" &&
      declaration.kind !== "case";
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
      container: declaration.container,
      member: declaration.kind,
      cause,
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
        container: target.container,
        member: target.kind,
        cause: null,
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
      container: declaration.container,
      member: declaration.kind,
      cause: "removed",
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
      // A new case breaks Rust's exhaustive matches: the row will say so.
      note: declaration.kind === "case" && grammarFor(file) === "rs" ? "exhaustive" : null,
      line: declaration.line,
      inherited: declaration.visibility === "protected",
      members: CLASS_LIKE.has(declaration.kind) ? declaration.members : null,
      container: declaration.container,
      member: declaration.kind,
      cause: null,
    });
  }

  return changes;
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
