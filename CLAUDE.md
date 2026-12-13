# Vigie

Un IDE pour observer le code, pas l'éditer. Lecture seule de bout en bout :
l'app n'exécute rien et n'écrit rien dans les projets qu'elle observe.

## Conventions de travail

- **Toute proposition de changement visuel passe d'abord par un artefact
  visuel** : une note de conception publiée (artifact Claude) avec une
  maquette manipulable construite sur les tokens réels de `src/styles.css`,
  les variantes comparables d'un clic, et les questions ouvertes listées.
  L'implémentation ne commence qu'après arbitrage sur la maquette.
- Vigie est multi-langage (l'esprit d'ast-metrics) : aucune conception
  PHP-first, les exemples varient les langages.
- Interface bilingue : toute chaîne visible passe par `src/i18n.ts`, en
  français et en anglais.
