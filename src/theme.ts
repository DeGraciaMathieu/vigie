import { EditorView } from "@codemirror/view";
import { HighlightStyle } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

/** Thème de Vigie : les couleurs viennent des variables de styles.css, qui suivent le thème choisi. */
export const vigieTheme = EditorView.theme(
  {
    "&": { height: "100%", color: "var(--text)", backgroundColor: "var(--bg)", fontSize: "13px" },
    ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.65" },
    ".cm-content": { caretColor: "var(--accent)", padding: "8px 0" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
      backgroundColor: "var(--editor-selection) !important",
    },
    ".cm-activeLine": { backgroundColor: "var(--editor-active-line)" },
    ".cm-gutters": { backgroundColor: "var(--bg)", color: "var(--editor-gutter)", border: "none" },
    ".cm-activeLineGutter": { backgroundColor: "var(--editor-active-line)", color: "var(--text)" },
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 12px 0 16px", minWidth: "36px" },
    ".cm-foldGutter .cm-gutterElement": { color: "var(--text-faint)", cursor: "pointer" },
    ".cm-foldPlaceholder": { backgroundColor: "var(--bg-hover)", border: "1px solid var(--border-strong)", color: "var(--text-soft)" },
    ".cm-matchingBracket": { backgroundColor: "var(--editor-bracket)", outline: "1px solid var(--accent)" },
    // `<?php` compte comme un crochet ouvrant sans partenaire : pas d'alerte rouge pour ça.
    ".cm-nonmatchingBracket": { backgroundColor: "transparent !important", color: "inherit !important" },
    ".cm-selectionMatch": { backgroundColor: "var(--editor-selection-match)" },
    ".cm-searchMatch": { backgroundColor: "var(--editor-search)", outline: "1px solid var(--highlight)" },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--editor-search-current)" },
    ".cm-panels": { backgroundColor: "var(--bg-raised)", color: "var(--text)", borderColor: "var(--border)" },
    ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--border)" },
    ".cm-panel.cm-search": { padding: "8px 12px", fontFamily: "var(--sans)" },
    ".cm-panel.cm-search input, .cm-panel.cm-search button": { fontFamily: "var(--sans)", fontSize: "12px" },
    ".cm-textfield": {
      backgroundColor: "var(--bg)",
      border: "1px solid var(--border-strong)",
      borderRadius: "6px",
      color: "var(--text)",
      padding: "4px 8px",
    },
    "&.cm-merge-b .cm-changedLine": { backgroundColor: "var(--diff-added-line)" },
    "&.cm-merge-b .cm-changedText": { background: "var(--diff-added-text)" },
    ".cm-deletedChunk": { backgroundColor: "var(--diff-deleted-line)", paddingLeft: "0" },
    ".cm-deletedChunk .cm-deletedText": { background: "var(--diff-deleted-text)" },
    ".cm-button": {
      backgroundImage: "none",
      backgroundColor: "var(--bg-hover)",
      border: "1px solid var(--border-strong)",
      borderRadius: "6px",
      color: "var(--text)",
    },
  },
);

export const vigieHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword], color: "var(--syn-keyword)" },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: "var(--syn-type)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: "var(--syn-function)" },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], color: "var(--syn-string)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--syn-number)" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "var(--syn-comment)", fontStyle: "italic" },
  { tag: [t.variableName, t.self, t.special(t.variableName)], color: "var(--text)" },
  { tag: [t.propertyName, t.attributeName], color: "var(--syn-property)" },
  { tag: [t.tagName], color: "var(--syn-tag)" },
  { tag: [t.heading], color: "var(--syn-heading)", fontWeight: "bold" },
  { tag: [t.link, t.url], color: "var(--syn-type)", textDecoration: "underline" },
  { tag: [t.emphasis], fontStyle: "italic" },
  { tag: [t.strong], fontWeight: "bold" },
  { tag: [t.meta, t.processingInstruction], color: "var(--text-muted)" },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: "var(--text-soft)" },
  { tag: [t.invalid], color: "var(--syn-tag)" },
]);
