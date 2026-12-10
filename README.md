# Vigie — proto 0.2

Un IDE pour **observer** le code, pas l'éditer. Ce premier proto ne fait qu'une chose : afficher le code d'un dossier et permettre de le parcourir confortablement. Aucune commande du backend n'écrit sur le disque.

## Lancer le proto

Prérequis : Rust (stable), Node 20+, et sur macOS les Xcode Command Line Tools.

```bash
npm install
npm run tauri dev
```

Pour ouvrir directement un dossier, et éventuellement un fichier :

```bash
npx tauri dev -- -- ~/code/mon-projet app/Models/User.php
```

Pour construire l'app (`.app` / `.dmg` sur macOS) :

```bash
npm run tauri build
```

L'app construite accepte les mêmes arguments : `Vigie ~/code/mon-projet`.

## Ce que fait le proto

### Les changements de la branche d'abord

À l'ouverture d'un dépôt Git, Vigie commence par ce qui a changé sur la branche.

- **Point de comparaison** : le merge-base, c'est-à-dire l'endroit où la branche a quitté sa base. Ce qui a été mergé sur `main` depuis n'apparaît donc pas. La base est devinée (`origin/HEAD`, puis `main`, `master`, `develop`, en prenant la version locale ou distante la plus à jour) et peut se changer dans le panneau.
- **Ce qui est compté** : les commits de la branche, les modifications pas encore commitées et les fichiers nouveaux pas encore ajoutés à Git (souvent le travail en cours d'un agent).
- **Panneau Changements** : fichiers groupés par dossier, avec leur statut (A, M, D, R), leurs lignes `+/−` et une pastille orange s'ils ne sont pas commités. Un filtre « Non commité » isole le travail en cours.
- **Vue Arbo** : l'arbre réel du projet, réduit aux chemins qui mènent à un changement. Chaque dossier indique combien de ses fichiers ont changé (`2/23`), un dossier créé par la branche est marqué « nouveau », et les dossiers qui ne mènent qu'à un seul changement se replient dans son nom (`Actions/RefundOrder.php`). Les fichiers intacts restent repliés derrière « + 8 fichiers inchangés » et s'ouvrent comme les autres.
- **Dans le code** : une barre dans la marge et une teinte légère sur les lignes ajoutées ou modifiées, un repère rouge là où des lignes ont été supprimées. Un fichier modifié s'ouvre directement sur son premier changement, et ⌥↓ / ⌥↑ (ou F7 / ⇧F7) passent d'un changement à l'autre.
- **Fichier supprimé** : il reste lisible, dans sa version de la base.
- **Ailleurs** : statuts et pastilles dans l'arborescence, avec un filtre « modifiés seulement » ; fichiers modifiés en tête de ⌘P ; recherche limitée aux fichiers modifiés.
- **Relire** : revenir sur la fenêtre de Vigie relit Git et le fichier ouvert, après un passage de l'agent. Le bouton ↻ fait la même chose à la demande.

Git est appelé en ligne de commande, uniquement en lecture, avec `GIT_OPTIONAL_LOCKS=0` pour ne jamais prendre le verrou de l'index pendant qu'un agent commite.

### Lecture et navigation

- **Arborescence** chargée au fil de l'eau, qui respecte le `.gitignore` (donc pas de `vendor/` ni de `node_modules/`) et masque `.git/`.
- **Lecture du code** avec CodeMirror 6 en lecture seule : coloration (PHP, JS/TS, JSON, CSS, HTML, Markdown, YAML, XML, SQL, Rust, Python), numéros de ligne, pliage, correspondance des parenthèses, sélection et copie.
- **Onglets**, chacun garde sa position et sa sélection. Clic molette pour fermer.
- **Fil d'Ariane** du fichier et bouton pour relire le fichier sur le disque (utile après un passage de l'agent).
- **Aller au fichier** (⌘P) : recherche floue, plusieurs mots possibles dans n'importe quel ordre (« user model »).
- **Rechercher dans tout le code** (⌘⇧F) : résultats groupés par fichier, un clic ouvre le fichier à la bonne ligne.
- **⌘+clic sur un nom de classe** : ouvre le fichier du même nom, en départageant avec le namespace (`App\Models\User` → `app/Models/User.php`).
- Chercher dans le fichier ouvert (⌘F), aller à une ligne (⌘⌥G), masquer la barre latérale (⌘B), barre latérale redimensionnable.
- Dossiers récents, et réouverture du dernier dossier au démarrage.

Sous Windows et Linux, ⌘ devient Ctrl.

## Organisation du code

```
src-tauri/src/workspace.rs   commandes en lecture seule (lister, lire, indexer, chercher)
src-tauri/src/git.rs         changements de la branche, blocs modifiés d'un fichier, version de la base
src/main.ts                  mise en page, raccourcis, enchaînement
src/viewer.ts                visionneuse CodeMirror + onglets
src/changes.ts               panneau Changements et index des fichiers modifiés
src/changetree.ts            vue Arbo du panneau Changements
src/changegutter.ts          marques de changement dans la marge du code
src/tree.ts                  arborescence
src/quickopen.ts             palette ⌘P et recherche floue
src/search.ts                recherche dans le code
src/theme.ts                 thème sombre (repris des maquettes)
src/languages.ts             langages, chargés à la demande
```

Tous les chemins venant de l'interface sont relatifs au dossier ouvert et vérifiés côté Rust pour ne jamais en sortir (`..`, liens symboliques). Tests : `cd src-tauri && cargo test`.

## Limites connues

- Le ⌘+clic se base sur le nom de fichier, pas sur une vraie analyse du code : il suffit pour les classes PSR-4, pas pour les méthodes.
- Pas de rafraîchissement automatique quand l'agent modifie un fichier : il faut cliquer sur ↻.
- Les marques de la marge comparent à la base de la branche, pas au dernier commit : un fichier créé sur la branche apparaît entièrement en vert, même s'il a été retouché depuis.
- Fichiers de plus de 2 Mo et fichiers binaires non affichés ; la recherche s'arrête à 500 résultats.

## Prochaines étapes possibles

1. Surveillance du disque (crate `notify`) : changements et onglets rafraîchis tout seuls pendant que l'agent travaille.
2. Choix du point de comparaison dans le code : base de la branche ou dernier commit (pour ne voir que le travail en cours), et vue avant / après côte à côte.
3. Ordre de lecture proposé pour les changements (config et migrations, domaine, contrôleurs, tests).
4. Navigation précise (aller à la définition, usages) via tree-sitter ou un serveur LSP PHP.
5. Les écrans Intentions, Carte d'impact et Chronologie des maquettes.
