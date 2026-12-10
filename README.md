# Vigie — proto 0.1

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
src/main.ts                  mise en page, raccourcis, enchaînement
src/viewer.ts                visionneuse CodeMirror + onglets
src/tree.ts                  arborescence
src/quickopen.ts             palette ⌘P et recherche floue
src/search.ts                recherche dans le code
src/theme.ts                 thème sombre (repris des maquettes)
src/languages.ts             langages, chargés à la demande
```

Tous les chemins venant de l'interface sont relatifs au dossier ouvert et vérifiés côté Rust pour ne jamais en sortir (`..`, liens symboliques). Tests : `cd src-tauri && cargo test`.

## Limites connues

- Le ⌘+clic se base sur le nom de fichier, pas sur une vraie analyse du code : il suffit pour les classes PSR-4, pas pour les méthodes.
- Pas de rafraîchissement automatique quand l'agent modifie un fichier : il faut cliquer sur « Relire ».
- Fichiers de plus de 2 Mo et fichiers binaires non affichés ; la recherche s'arrête à 500 résultats.

## Prochaines étapes possibles

1. Surveillance du disque (crate `notify`) : fichiers modifiés signalés dans l'arbre, onglets rafraîchis tout seuls.
2. Marques Git dans la marge et vue `main` / branche / côte à côte.
3. Navigation précise (aller à la définition, usages) via tree-sitter ou un serveur LSP PHP.
4. Les écrans Intentions, Carte d'impact et Chronologie des maquettes.
