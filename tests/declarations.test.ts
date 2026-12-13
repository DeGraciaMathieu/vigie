/**
 * The declaration surface: what the Lezer grammars extract from PHP and
 * TypeScript, and how two versions of a file are classified — broken contract,
 * changed default, widened contract, new surface, likely rename.
 */
import { expect, it } from "vitest";
import {
  analyzeContracts,
  diffDeclarations,
  extractDeclarations,
  formatDeclaration,
  surfaceMarks,
  type ContractIo,
  type Declaration,
} from "../src/declarations";
import { contractChange } from "./fixtures";
import { fileChange } from "./fixtures";

const php = (body: string) => `<?php\n${body}\n`;

async function extract(path: string, code: string): Promise<Declaration[]> {
  const declarations = await extractDeclarations(path, code);
  expect(declarations).not.toBeNull();
  return declarations!;
}

const names = (declarations: Declaration[]) => declarations.map((declaration) => `${declaration.kind}:${declaration.name}`);

// ---------------------------------------------------------------- extraction

it("extracts the visible surface of a PHP class and skips the private one", async () => {
  const declarations = await extract(
    "app/Invoice.php",
    php(`
class Invoice extends Model
{
    public const STATUS = 'paid';
    public ?Money $total = null;
    private int $internal = 0;

    public function total(?string $currency = 'EUR'): Money { return $this->amount; }
    protected function casts(): array { return []; }
    private function secret(): void {}
    public static function make(int $id, Money ...$rest): static { return new static(); }
}

function format_money(Money $money, bool $html = false): string { return ''; }
`),
  );
  expect(names(declarations)).toEqual([
    "const:Invoice::STATUS",
    "property:Invoice::$total",
    "method:Invoice::total",
    "method:Invoice::casts",
    "method:Invoice::make",
    "class:Invoice",
    "function:format_money",
  ]);
  const total = declarations.find((declaration) => declaration.name === "Invoice::total")!;
  expect(total.returns).toBe("Money");
  expect(total.params).toEqual([
    { text: "?string $currency = 'EUR'", type: "?string", optional: true, variadic: false, default: "'EUR'" },
  ]);
  const make = declarations.find((declaration) => declaration.name === "Invoice::make")!;
  expect(make.static).toBe(true);
  expect(make.params![1]).toMatchObject({ variadic: true, optional: true, type: "Money" });
  const casts = declarations.find((declaration) => declaration.name === "Invoice::casts")!;
  expect(casts.visibility).toBe("protected");
  expect(declarations.find((declaration) => declaration.name === "Invoice")!.members).toBe(5);
});

it("extracts only what a TypeScript file exports, groups included", async () => {
  const declarations = await extract(
    "src/engine.ts",
    `
export function render(view: View, options?: Options): string { return ""; }

export default class Engine {
  version = 2;
  protected cache: Map<string, string> = new Map();
  private secret = 1;
  #hidden = 2;
  render(view: View, pretty: boolean = false): string { return ""; }
  static create(...parts: string[]): Engine { return new Engine(); }
}

export const DEFAULT_LOCALE: string = "fr_FR";
export type Options = { pretty?: boolean };
export { helper };
function helper(count: number): void {}
function internal(): void {}
`,
  );
  expect(names(declarations)).toEqual([
    "function:render",
    "property:Engine.version",
    "property:Engine.cache",
    "method:Engine.render",
    "method:Engine.create",
    "class:Engine",
    "const:DEFAULT_LOCALE",
    "type:Options",
    "function:helper",
  ]);
  const render = declarations.find((declaration) => declaration.name === "render")!;
  expect(render.params).toEqual([
    { text: "view: View", type: "View", optional: false, variadic: false, default: "" },
    { text: "options?: Options", type: "Options", optional: true, variadic: false, default: "" },
  ]);
  expect(render.returns).toBe("string");
  const create = declarations.find((declaration) => declaration.name === "Engine.create")!;
  expect(create.static).toBe(true);
  expect(create.params![0]).toMatchObject({ variadic: true, type: "string[]" });
  const cache = declarations.find((declaration) => declaration.name === "Engine.cache")!;
  expect(cache.visibility).toBe("protected");
  expect(declarations.find((declaration) => declaration.name === "Engine")!.members).toBe(4);
});

it("refuses a file the grammar cannot read cleanly", async () => {
  expect(await extractDeclarations("src/broken.php", php("class { function"))).toBeNull();
  expect(await extractDeclarations("notes.md", "# pas un langage couvert")).toBeNull();
});

// ---------------------------------------------------------------- classification

async function diffPhp(before: string, after: string) {
  return diffDeclarations(
    "app/Invoice.php",
    await extract("app/Invoice.php", php(before)),
    await extract("app/Invoice.php", php(after)),
  );
}

it("a changed type, a new required parameter or a removed declaration break the contract", async () => {
  const changes = await diffPhp(
    `class Invoice {
       public function total(): float { return 0.0; }
       public function tax(int $year): int { return 0; }
       public function gone(): void {}
     }`,
    `class Invoice {
       public function total(): Money { return new Money(); }
       public function tax(int $year, Rate $rate): int { return 0; }
     }`,
  );
  // diffDeclarations keeps file order; analyzeContracts sorts across files.
  expect(changes.map((change) => [change.kind, change.name, change.note])).toEqual([
    ["broken", "Invoice::total", null],
    ["broken", "Invoice::tax", null],
    ["broken", "Invoice::gone", "removed"],
  ]);
  const total = changes.find((change) => change.name === "Invoice::total")!;
  expect(total.before).toBe("total(): float");
  expect(total.after).toBe("total(): Money");
});

it("a changed default keeps its own verdict, an optional parameter widens", async () => {
  const changes = await diffPhp(
    `function format(Money $money, string $locale = 'fr_FR'): string { return ''; }`,
    `function format(Money $money, string $locale = 'en_US', bool $html = false): string { return ''; }`,
  );
  // The default change outweighs the widening in the single verdict per declaration.
  expect(changes.map((change) => change.kind)).toEqual(["default"]);
});

it("reduced visibility breaks; a renamed parameter alone is not surface", async () => {
  const reduced = await diffPhp(
    `class A { public function x(): void {} }`,
    `class A { protected function x(): void {} }`,
  );
  expect(reduced.map((change) => change.kind)).toEqual(["broken"]);
  const renamedParam = await diffPhp(
    `function f(int $count): void {}`,
    `function f(int $total): void {}`,
  );
  expect(renamedParam).toEqual([]);
});

it("a new class speaks once; a new method on an existing class only widens", async () => {
  const changes = await diffPhp(
    `class Kept { public function a(): void {} }`,
    `class Kept { public function a(): void {} public function b(): void {} }
     class Born { public function one(): void {} public function two(): void {} private function x(): void {} }`,
  );
  expect(changes.map((change) => [change.kind, change.name])).toEqual([
    ["widened", "Kept::b"],
    ["new", "Born"],
  ]);
  expect(changes[1].members).toBe(2);
});

it("a removed and an added declaration with the same shape suggest a rename", async () => {
  const changes = await diffPhp(
    `class A { public function compute(int $x): int { return $x; } }`,
    `class A { public function calculate(int $x): int { return $x; } }`,
  );
  expect(changes.map((change) => [change.kind, change.before, change.after])).toEqual([
    ["renamed", "A::compute", "A::calculate"],
  ]);
});

it("a changed exported type alias is a broken contract, said as a definition change", async () => {
  const changes = diffDeclarations(
    "src/options.ts",
    await extract("src/options.ts", `export type Options = { pretty?: boolean };`),
    await extract("src/options.ts", `export type Options = { pretty?: boolean; locale: string };`),
  );
  expect(changes.map((change) => [change.kind, change.note])).toEqual([["broken", "definition"]]);
});

// ---------------------------------------------------------------- driver

it("analyzes the branch's files and says what it could not read", async () => {
  const before = php(`class A { public function total(): float { return 0.0; } }`);
  const after = php(`class A { public function total(): Money { return new Money(); } }`);
  const io: ContractIo = {
    current: async (path) =>
      ({
        "app/A.php": after,
        "app/Broken.php": php("class {"),
        "logo.png": null,
      })[path] ?? null,
    base: async (path) => (path === "app/Old.php" ? before : path === "app/A.php" ? before : null),
  };
  const analysis = await analyzeContracts(
    [
      fileChange("app/A.php"),
      fileChange("app/Broken.php", { status: "added" }),
      fileChange("logo.png"),
      fileChange("notes.md"),
    ],
    io,
  );
  expect(analysis.analyzedFiles).toBe(1);
  expect(analysis.unreadableFiles).toEqual(["app/Broken.php"]);
  expect(analysis.skippedFiles).toBe(2); // logo.png unreadable content, notes.md unsupported
  expect(analysis.contracts.map((change) => change.kind)).toEqual(["broken"]);
});

it("a renamed file is compared through its old path", async () => {
  const io: ContractIo = {
    current: async () => php(`function render(View $view): string { return ''; }`),
    base: async (path) =>
      path === "app/old.php" ? php(`function render(View $view, bool $raw): string { return ''; }`) : null,
  };
  const analysis = await analyzeContracts([fileChange("app/new.php", { status: "renamed", oldPath: "app/old.php" })], io);
  expect(analysis.contracts.map((change) => change.kind)).toEqual(["broken"]);
});

it("marks each file with its worst caller-facing verdict, and only those", () => {
  const marks = surfaceMarks([
    contractChange({ file: "a.php", kind: "default" }),
    contractChange({ file: "a.php", kind: "broken" }),
    contractChange({ file: "b.php", kind: "default" }),
    contractChange({ file: "c.php", kind: "widened" }),
    contractChange({ file: "d.php", kind: "new" }),
  ]);
  expect([...marks]).toEqual([
    ["a.php", "broken"],
    ["b.php", "default"],
  ]);
});

it("prints declarations the way the view shows them", async () => {
  const declarations = await extract(
    "app/A.php",
    php(`class A { protected static function make(int $id, Money ...$rest): static { return new static(); } }`),
  );
  const make = declarations.find((declaration) => declaration.name === "A::make")!;
  expect(formatDeclaration(make)).toBe("protected static make(int $id, Money ...$rest): static");
});
