# The Project screen's map, reworked

Spec `docs/superpowers/specs/2026-12-22-project-map-rework-design.md`, plan `docs/superpowers/plans/2026-12-22-project-map-rework.md`, approved canvas https://claude.ai/artifact/XMCcF5asyKB6RrgP2CvpMz. It follows the Project screen of #606 (`2026-12-21-brain-project-screen.md`).

## What it is for

The owner sent a photo of the screen on Windows with a real project of 6 parts and said it "looks terrible". The lines knotted between the columns, each relation showed twice, card lines were cut, the ready list was a bare column of sentences with lower case names, two loose lines floated above the map, and the right half of the window was empty under the detail. The owner chose map A (keep the columns, draw only the chosen part's lines) and asked for the diagram to use the full width.

## What a person sees

- **This computer.** With nothing to do, one heading: "This computer is ready for DXP." Things the person checks are tags after "3 things to check yourself:". "Show what was checked (N)" opens a grid with a mark per line. To-dos still show as cards.
- **Shellie's questions.** One line: "Shellie has a question about 2 parts: A and B." Each name chooses the part and moves the focus to its card. What it reads and costs, Dismiss all, a refusal or a failure stand in the same line.
- **The map.** Full width. Only the chosen part's lines, one per pair of parts (solid if either relation needs the other). Related cards say how, in the accent colour; the others are quieter but readable. Cards show two lines of what they do. With 15 parts the scrollbar shows.
- **The chosen part, under the map.** Its head, then three columns: About it (what we do, needs, address, main branch, Open its page), How it fits (groups: Needs to work, Looks things up in, Others that use it, Examples, each sentence once; then the brain's pages), On this computer (where it is, download, folder, kept files, Leave out). The open-task line reads "This part is in a folder of your own. Shellie can keep its own copy once its open task is finished."
- **Names.** The report's sentences use the page's title ("DXP.PreprSchema is here."), not a name made from the address.

## How it works

- `PartMap.tsx`: `pairLinks` (the chosen part's lines, one per pair) and `relationTag` (a card's words). The map measures again when the chosen part or a card's size changes. A line between two cards of one column goes out on the side where fewer of the chosen part's other lines run; line ends are spread up to 20 px and sorted so they leave without crossing. The column gap is `clamp(56px, 7%, 96px)`.
- `PartDetail.tsx`: `fitGroups(links, nameOf, partName)`, the three labelled columns.
- `ComputerTodos.tsx` and `projectTodos.ts` (`checkTag`): the status heading, tags, marked lines.
- `SuggestPass.tsx`: the questions line; `waiting` is the list of waiting parts on the map.
- `src/main/projects/projectReport.ts`: `PageRepo.repoName` (from the address) for matching an own folder or a fork; `name` (the page title through `visibleText`) for words. Tool to-dos group parts by identity.

## Rulings made while building

- The detail's question count shows once (the box), not also as the flag. Cost: none.
- The fold opens by itself only when something could not be checked, not for the person's own checks (they are tags now). Cost: one click to see the full list.
- The old "You can start a task on X." lead went; the status heading says the computer is ready. Cost: a line of text.
- A card's flag keeps its order rule, so a part not downloaded says "Not downloaded" even when Shellie has a question about it; the questions line names it. Cost: the card and the line can say different things.

## What was verified

- Each task tests first; the project folder, styles and report tests: 26 files, 507 tests passed after the fix round.
- Full suite before the fix round: 804 files passed (8 skipped), 12735 tests passed; typecheck clean.
- A whole-branch review: 0 Critical, 3 Important (lines measured at old card heights, the page title breaking fork matching, dim cards too faint), 11 Minor. All fixed but the clone-name part of M5 (below).
- A screenshot walk (BrainProject with the fake API, headless Chrome, 1600 and 960, light and dark, 40 shots): 8 faults, fixed in the same round except F7 (middle-cut names, known before).

## Known gaps

- The report names a part by its page title; the map uses the clone's folder name when the part is here. They differ only when someone renamed one of them.
- With many parts the columns can be unbalanced (`partColumns`, shared with Home).
- Middle-cut long names still look odd at narrow widths (F9 of #606).
- Not seen in the real Electron app or on Windows.
