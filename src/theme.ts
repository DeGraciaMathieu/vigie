import { EditorView } from "@codemirror/view";
import { HighlightStyle } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

/** Thème sombre de Vigie, repris des maquettes. */
export const vigieTheme = EditorView.theme(
  {
    "&": { height: "100%", color: "#D5DEE7", backgroundColor: "#0E1217", fontSize: "13px" },
    ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.65" },
    ".cm-content": { caretColor: "#3DD6C4", padding: "8px 0" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#3DD6C4", borderLeftWidth: "2px" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
      backgroundColor: "#24405A !important",
    },
    ".cm-activeLine": { backgroundColor: "#141B23" },
    ".cm-gutters": { backgroundColor: "#0E1217", color: "#7D8A97", border: "none" },
    ".cm-activeLineGutter": { backgroundColor: "#141B23", color: "#D5DEE7" },
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 12px 0 16px", minWidth: "36px" },
    ".cm-foldGutter .cm-gutterElement": { color: "#5D6A78", cursor: "pointer" },
    ".cm-foldPlaceholder": { backgroundColor: "#1A222C", border: "1px solid #2A3441", color: "#A9B6C2" },
    ".cm-matchingBracket": { backgroundColor: "#1F3A3A", outline: "1px solid #3DD6C4" },
    // `<?php` compte comme un crochet ouvrant sans partenaire : pas d'alerte rouge pour ça.
    ".cm-nonmatchingBracket": { backgroundColor: "transparent !important", color: "inherit !important" },
    ".cm-selectionMatch": { backgroundColor: "#1D2C3B" },
    ".cm-searchMatch": { backgroundColor: "#4A3A22", outline: "1px solid #F2A541" },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "#7A5A22" },
    ".cm-panels": { backgroundColor: "#121820", color: "#D5DEE7", borderColor: "#222B36" },
    ".cm-panels.cm-panels-top": { borderBottom: "1px solid #222B36" },
    ".cm-panel.cm-search": { padding: "8px 12px", fontFamily: "var(--sans)" },
    ".cm-panel.cm-search input, .cm-panel.cm-search button": { fontFamily: "var(--sans)", fontSize: "12px" },
    ".cm-textfield": {
      backgroundColor: "#0E1217",
      border: "1px solid #2A3441",
      borderRadius: "6px",
      color: "#D5DEE7",
      padding: "4px 8px",
    },
    ".cm-button": {
      backgroundImage: "none",
      backgroundColor: "#1A222C",
      border: "1px solid #2A3441",
      borderRadius: "6px",
      color: "#D5DEE7",
    },
  },
  { dark: true },
);

export const vigieHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword], color: "#B4A2F0" },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: "#7AA2F7" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: "#F5D98B" },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], color: "#9BE3B0" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "#F5A97F" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "#7D8A97", fontStyle: "italic" },
  { tag: [t.variableName, t.self, t.special(t.variableName)], color: "#D5DEE7" },
  { tag: [t.propertyName, t.attributeName], color: "#A9C7E8" },
  { tag: [t.tagName], color: "#F3A6AC" },
  { tag: [t.heading], color: "#E6EDF3", fontWeight: "bold" },
  { tag: [t.link, t.url], color: "#7AA2F7", textDecoration: "underline" },
  { tag: [t.emphasis], fontStyle: "italic" },
  { tag: [t.strong], fontWeight: "bold" },
  { tag: [t.meta, t.processingInstruction], color: "#8B98A5" },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: "#A9B6C2" },
  { tag: [t.invalid], color: "#F3A6AC" },
]);
