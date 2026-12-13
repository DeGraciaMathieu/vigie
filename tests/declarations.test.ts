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

it("extracts Python: __all__ rules the module, the underscore rules the class", async () => {
  const declarations = await extract(
    "exporter/engine.py",
    `__all__ = ["render", "Engine"]

def render(view, pretty: bool = False, *parts) -> str:
    return ""

async def fetch(url: str) -> bytes:
    return b""

def hidden_from_all():
    pass

class Engine:
    version: int = 2
    _cache = None

    def __init__(self, mode: str = "fast"):
        self.mode = mode

    def render(self, view, indent: int = 4) -> str:
        return ""

    def _warm(self):
        pass

    @staticmethod
    def create(cls):
        return Engine()

DEFAULT_LOCALE: str = "fr_FR"
`,
  );
  // fetch and DEFAULT_LOCALE are absent from __all__; _warm and _cache hide by convention.
  expect(names(declarations)).toEqual([
    "function:render",
    "property:Engine.version",
    "method:Engine.__init__",
    "method:Engine.render",
    "method:Engine.create",
    "class:Engine",
  ]);
  const render = declarations.find((declaration) => declaration.name === "render")!;
  expect(render.params).toEqual([
    { text: "view", type: "", optional: false, variadic: false, default: "" },
    { text: "pretty: bool = False", type: "bool", optional: true, variadic: false, default: "False" },
    { text: "*parts", type: "", optional: true, variadic: true, default: "" },
  ]);
  expect(render.returns).toBe("str");
  // self dropped on methods, kept logic: cls dropped too unless static.
  const method = declarations.find((declaration) => declaration.name === "Engine.render")!;
  expect(method.params!.map((parameter) => parameter.text)).toEqual(["view", "indent: int = 4"]);
  const create = declarations.find((declaration) => declaration.name === "Engine.create")!;
  expect(create.static).toBe(true);
  expect(create.params!.map((parameter) => parameter.text)).toEqual(["cls"]);
});

it("Python: going async breaks the contract", async () => {
  const changes = diffDeclarations(
    "a.py",
    await extract("a.py", `def fetch(url: str) -> bytes:\n    return b""\n`),
    await extract("a.py", `async def fetch(url: str) -> bytes:\n    return b""\n`),
  );
  expect(changes.map((change) => change.kind)).toEqual(["broken"]);
  expect(changes[0].after).toContain("async");
});

it("extracts Rust: plain pub only, inherent impls only", async () => {
  const declarations = await extract(
    "src/invoice.rs",
    `pub struct Invoice { pub total: Money, internal: u32 }

pub const LOCALE: &str = "fr_FR";

pub fn format_money(money: &Money, html: bool) -> String { String::new() }

fn internal_only() {}

impl Invoice {
    pub fn total(&self, currency: Option<&str>) -> Money { self.amount }
    pub(crate) fn crate_only(&self) {}
    fn private_helper(&self) {}
}

impl Renderer for Invoice {
    fn render(&self, view: &View) -> String { String::new() }
}
`,
  );
  expect(names(declarations)).toEqual([
    "class:Invoice",
    "const:LOCALE",
    "function:format_money",
    "method:Invoice::total",
  ]);
  const total = declarations.find((declaration) => declaration.name === "Invoice::total")!;
  expect(total.params!.map((parameter) => parameter.type)).toEqual(["&self", "Option<&str>"]);
  expect(total.returns).toBe("Money");
  const locale = declarations.find((declaration) => declaration.name === "LOCALE")!;
  expect(locale.returns).toBe("&str");
  expect(locale.text).toBe('"fr_FR"');
  expect(declarations.find((declaration) => declaration.name === "Invoice")!.members).toBe(1);
});

it("Rust: &self becoming &mut self breaks the contract", async () => {
  const changes = diffDeclarations(
    "src/a.rs",
    await extract("src/a.rs", `pub struct A {}\nimpl A { pub fn get(&self) -> u32 { 0 } }\n`),
    await extract("src/a.rs", `pub struct A {}\nimpl A { pub fn get(&mut self) -> u32 { 0 } }\n`),
  );
  expect(changes.map((change) => change.kind)).toEqual(["broken"]);
});

it("extracts Go: the capital letter is the visibility, the receiver is the container", async () => {
  const declarations = await extract(
    "export/invoice.go",
    `package export

const Locale = "fr_FR"
const internal = 1

type Invoice struct {
    Total Money
    notes string
}

func FormatMoney(m Money, flags ...string) string { return "" }

func helper() {}

func (i *Invoice) Total(currency string) (Money, error) { return i.amount, nil }

func (i *Invoice) reset() {}
`,
  );
  expect(names(declarations)).toEqual([
    "const:Locale",
    "class:Invoice",
    "function:FormatMoney",
    "method:Invoice::Total",
  ]);
  const format = declarations.find((declaration) => declaration.name === "FormatMoney")!;
  expect(format.params![1]).toMatchObject({ variadic: true, type: "string" });
  const total = declarations.find((declaration) => declaration.name === "Invoice::Total")!;
  expect(total.returns).toBe("(Money, error)");
  expect(declarations.find((declaration) => declaration.name === "Invoice")!.members).toBe(1);
});

it("Go: grouped parameters count one by one, and a changed return tuple breaks", async () => {
  const before = await extract("a.go", `package a\nfunc Sum(a, b int) int { return a + b }\n`);
  expect(before.find((declaration) => declaration.name === "Sum")!.params!.map((parameter) => parameter.text)).toEqual([
    "a int",
    "b int",
  ]);
  const changes = diffDeclarations(
    "a.go",
    before,
    await extract("a.go", `package a\nfunc Sum(a, b int) (int, error) { return a + b, nil }\n`),
  );
  expect(changes.map((change) => change.kind)).toEqual(["broken"]);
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

it("an enum widens when a case arrives, breaks when one leaves or a value moves", async () => {
  const base = `enum ReactionType: string { case Like = 'like'; case Fire = 'fire'; }`;
  const added = await diffPhp(`class X {} ${base}`, `class X {} enum ReactionType: string { case Like = 'like'; case Fire = 'fire'; case Insightful = 'insightful'; }`);
  expect(added.map((change) => [change.kind, change.name])).toEqual([["widened", "ReactionType::Insightful"]]);

  const removed = await diffPhp(base, `enum ReactionType: string { case Like = 'like'; }`);
  expect(removed.map((change) => [change.kind, change.note])).toEqual([["broken", "removed"]]);

  const moved = await diffPhp(base, `enum ReactionType: string { case Like = 'like'; case Fire = 'flame'; }`);
  expect(moved.map((change) => change.kind)).toEqual(["broken"]);
  expect(moved[0].before).toContain("'fire'");
  expect(moved[0].after).toContain("'flame'");

  const backing = await diffPhp(base, `enum ReactionType: int { case Like = 'like'; case Fire = 'fire'; }`);
  expect(backing.map((change) => [change.kind, change.name])).toEqual([["broken", "ReactionType"]]);
});

it("a new Rust variant widens, with the exhaustive-match warning", async () => {
  const changes = diffDeclarations(
    "src/status.rs",
    await extract("src/status.rs", `pub enum Status { Paid, Draft }`),
    await extract("src/status.rs", `pub enum Status { Paid, Draft, Overdue }`),
  );
  expect(changes.map((change) => [change.kind, change.note])).toEqual([["widened", "exhaustive"]]);
  const payload = diffDeclarations(
    "src/status.rs",
    await extract("src/status.rs", `pub enum Status { Paid(u32) }`),
    await extract("src/status.rs", `pub enum Status { Paid(u64) }`),
  );
  expect(payload.map((change) => change.kind)).toEqual(["broken"]);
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

it("prints declarations the way the view shows them", async () => {
  const declarations = await extract(
    "app/A.php",
    php(`class A { protected static function make(int $id, Money ...$rest): static { return new static(); } }`),
  );
  const make = declarations.find((declaration) => declaration.name === "A::make")!;
  expect(formatDeclaration(make)).toBe("protected static make(int $id, Money ...$rest): static");
});

it("each caller-facing verdict carries the rule that decided it", async () => {
  const changes = await diffPhp(
    `class A {
       public function total(): float { return 0.0; }
       public function tax(int $year): int { return 0; }
       public function lock(): void {}
       public function format(string $locale = 'fr_FR'): string { return ''; }
       public function gone(): void {}
     }`,
    `class A {
       public function total(): Money { return new Money(); }
       public function tax(int $year, Rate $rate): int { return 0; }
       protected function lock(): void {}
       public function format(string $locale = 'en_US'): string { return ''; }
     }`,
  );
  const causes = Object.fromEntries(changes.map((change) => [change.name, [change.kind, change.cause]]));
  expect(causes).toEqual({
    "A::total": ["broken", "type"],
    "A::tax": ["broken", "param-required"],
    "A::lock": ["broken", "visibility"],
    "A::format": ["default", "default"],
    "A::gone": ["broken", "removed"],
  });
});

it("a widening or a new declaration carries no cause", async () => {
  const changes = await diffPhp(
    `class Kept { public function a(): void {} }`,
    `class Kept { public function a(): void {} public function b(): void {} } class Born {}`,
  );
  expect(changes.map((change) => change.cause)).toEqual([null, null]);
});
