# Vigie

**Stop reading code. Watch it.**

Your agent writes code faster than you can read it. Every tool on your machine
is built for writing: editors, autocomplete, refactoring. But when an agent has
just touched 30 files on a branch, your job isn't to write. It's to understand
what changed, and whether it's right.

Vigie is a desktop app for that moment. It opens a project, shows what the branch
changed, and lets you read it comfortably. It never edits a file.

![Vigie's Overview of a branch: the verdict "Check first", naming the hotspot that lost 43 points of maintainability, what the branch did file by file, and where the risk lives in the project](docs/screenshots/overview.png)

## What it does

**Get the verdict first.** Vigie opens on the Overview of the branch. A verdict
comes first (*Nothing to flag*, *Worth a look* or *Check first*) and names the
files behind it. Below it, what the branch did: the maintainability that
dropped, the default value that changed, the dependency that came in. Then where
the risk lives: the branch's hotspot, a file half the project imports. The
*Numbers* tab puts every file on a scatter plot of activity and complexity, with
the table behind it.

**Start from the changes.** The sidebar lists what the branch changed since it left
`main`: committed work, uncommitted edits and new files. Each file shows its lines
added and removed, and when the branch mixes committed and uncommitted work, a dot
on the status badge marks what isn't committed yet.

**See where the changes are.** The Tree view shows only the folders that lead to a
change, with how many of their files moved (`2/23`). A folder created by the branch
is marked as new.

**Know where the risk lives.** Vigie scores every file of the project out of 100:
how complex it is, times how alive it is — its commits over the last year, and
whatever the branch touches counts as fully active — weighted by how many other
files depend on it. Files that deserve attention wear their score in the changes
and in the file tree, and the List view sorts by risk, so you review the dangerous
work first.

```
risk = (1 − √((1 − activity)² + (1 − complexity)²)) × (0.5 + 0.5 × coupling) × 100
```

Each term is the file's value relative to the project's maximum: *activity* its
commits over the last year (a file the branch touches scores 1), *complexity* its
cyclomatic complexity, *coupling* how many files depend on it. The first factor
is [ast-metrics](https://github.com/ast-metrics/ast-metrics)' hotspot geometry:
the closer a file gets to the most active **and** most complex corner of the
project, the closer it gets to 100. A file nothing depends on keeps half its score.

**Spot what got worse.** Every branch is also reviewed by
[ast-metrics](https://github.com/ast-metrics/ast-metrics), bundled with the app:
a file the branch made more complex or harder to maintain carries its findings —
the numbers before and after, the threshold they crossed, a suggestion — in a
popover on its score.

**Read the diff in place.** Changed lines are marked in the margin. Turn on
*Old code* to see the removed lines right above the ones that replaced them.
Jump from one change to the next with ⌥↓ and ⌥↑.

**Review file by file.** *Mark reviewed* (⌘⏎) ticks the open file and opens the
next one to review, riskiest first. The sidebar keeps count (`2 / 18 reviewed`)
and the Overview's verdict calms down as you go. The mark remembers what you
read: if the agent touches the file again, it comes back *to review*, tagged
*retouched*. Marks live in the app's data, never in the project.

![A file under review: its diff with the old code shown above the new, the Mark reviewed button, and two files already ticked in the sidebar (2 / 18 reviewed)](docs/screenshots/review.png)

**Find your way around.** Go to any file with ⌘P, search the whole project with ⌘⇧F,
and ⌘-click a class name to open its file.

**Stay in sync.** Switch back to Vigie after the agent has run, and it rereads
the branch and the open file.

## Get started

You need Rust, Node 20+ and, on macOS, the Xcode Command Line Tools.

```bash
npm install
npx tauri dev -- -- ~/code/my-project
```

To build the app: `npm run tauri build`. It then opens a folder the same way:
`open -n -a Vigie --args ~/code/my-project`.

Vigie is in English or French, in light or dark, from the settings menu.
