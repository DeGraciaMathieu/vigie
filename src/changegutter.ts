import { RangeSet, RangeSetBuilder, type Extension, type Text } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, gutter } from "@codemirror/view";
import type { Hunk } from "./api";

type MarkerKind = Hunk["kind"] | "deleted-file";

class ChangeMarker extends GutterMarker {
  constructor(readonly kind: MarkerKind, readonly label: string) {
    super();
  }

  eq(other: ChangeMarker): boolean {
    return other.kind === this.kind && other.label === this.label;
  }

  toDOM(): Node {
    const element = document.createElement("div");
    element.className = `cm-change-marker cm-change-${this.kind}`;
    element.title = this.label;
    return element;
  }
}

const lineClass: Record<MarkerKind, string | null> = {
  added: "cm-line-added",
  modified: "cm-line-modified",
  deleted: null,
  "deleted-file": "cm-line-deleted-file",
};

function label(hunk: Hunk): string {
  const plural = (count: number, word: string) => `${count} ligne${count > 1 ? "s" : ""} ${word}${count > 1 ? "s" : ""}`;
  switch (hunk.kind) {
    case "added":
      return plural(hunk.to - hunk.from + 1, "ajoutée");
    case "modified":
      return `${plural(hunk.to - hunk.from + 1, "modifiée")} (${hunk.removed} avant)`;
    case "deleted":
      return `${plural(hunk.removed, "supprimée")} ici`;
  }
}

/**
 * Marques dans la marge et lignes teintées pour les changements d'un fichier.
 * Le document étant en lecture seule, les positions ne bougent jamais : on calcule tout une fois.
 * La marge existe toujours (vide si rien n'a changé) pour que le code ne se décale pas d'un fichier à l'autre.
 */
export function changeMarkers(doc: Text, hunks: Hunk[], wholeFileDeleted = false): Extension {
  const entries: { position: number; marker: ChangeMarker; kind: MarkerKind }[] = [];

  if (wholeFileDeleted) {
    const marker = new ChangeMarker("deleted-file", "Fichier supprimé sur la branche");
    for (let number = 1; number <= doc.lines; number++) {
      entries.push({ position: doc.line(number).from, marker, kind: "deleted-file" });
    }
  } else {
    for (const hunk of hunks) {
      const marker = new ChangeMarker(hunk.kind, label(hunk));
      const last = Math.min(hunk.to, doc.lines);
      for (let number = Math.max(1, hunk.from); number <= last; number++) {
        entries.push({ position: doc.line(number).from, marker, kind: hunk.kind });
      }
    }
  }
  entries.sort((a, b) => a.position - b.position);

  const markers = new RangeSetBuilder<GutterMarker>();
  const lines = new RangeSetBuilder<Decoration>();
  let previous = -1;
  for (const { position, marker, kind } of entries) {
    if (position === previous) continue; // une seule marque par ligne
    previous = position;
    markers.add(position, position, marker);
    const className = lineClass[kind];
    if (className) lines.add(position, position, Decoration.line({ class: className }));
  }
  const markerSet: RangeSet<GutterMarker> = markers.finish();

  return [
    gutter({ class: "cm-changes-gutter", markers: () => markerSet }),
    EditorView.decorations.of(lines.finish()),
  ];
}
