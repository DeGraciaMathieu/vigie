import type { Extension } from "@codemirror/state";

interface Language {
  name: string;
  /** Loaded on demand to keep the app light at startup. */
  load: () => Promise<Extension>;
}

const php: Language = { name: "PHP", load: async () => (await import("@codemirror/lang-php")).php() };
const javascript: Language = {
  name: "JavaScript",
  load: async () => (await import("@codemirror/lang-javascript")).javascript({ jsx: true }),
};
const typescript: Language = {
  name: "TypeScript",
  load: async () => (await import("@codemirror/lang-javascript")).javascript({ typescript: true, jsx: true }),
};
const json: Language = { name: "JSON", load: async () => (await import("@codemirror/lang-json")).json() };
const css: Language = { name: "CSS", load: async () => (await import("@codemirror/lang-css")).css() };
const html: Language = { name: "HTML", load: async () => (await import("@codemirror/lang-html")).html() };
const markdown: Language = {
  name: "Markdown",
  load: async () => (await import("@codemirror/lang-markdown")).markdown(),
};
const rust: Language = { name: "Rust", load: async () => (await import("@codemirror/lang-rust")).rust() };
const go: Language = { name: "Go", load: async () => (await import("@codemirror/lang-go")).go() };
const yaml: Language = { name: "YAML", load: async () => (await import("@codemirror/lang-yaml")).yaml() };
const xml: Language = { name: "XML", load: async () => (await import("@codemirror/lang-xml")).xml() };
const sql: Language = { name: "SQL", load: async () => (await import("@codemirror/lang-sql")).sql() };
const python: Language = { name: "Python", load: async () => (await import("@codemirror/lang-python")).python() };

const byExtension: Record<string, Language> = {
  php,
  js: javascript, mjs: javascript, cjs: javascript, jsx: javascript,
  ts: typescript, tsx: typescript, mts: typescript, cts: typescript,
  json, lock: json,
  css, scss: css,
  html, htm: html, vue: html, svelte: html,
  md: markdown, markdown,
  rs: rust,
  go,
  yml: yaml, yaml, neon: yaml,
  xml, svg: xml, xlf: xml, xliff: xml,
  sql,
  py: python,
};

const plainText: Language = { name: "Texte", load: async () => [] };

export function languageFor(path: string): Language {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  // phpunit.xml.dist, phpstan.neon.dist…: we look at the extension before ".dist".
  const parts = name.replace(/\.dist$/, "").split(".");
  if (parts.length < 2) return plainText;
  return byExtension[parts[parts.length - 1]] ?? plainText;
}
