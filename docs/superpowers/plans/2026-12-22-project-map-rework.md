# The Project screen's map, reworked: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rework the brain's Project screen as the approved canvas shows: a compact computer status, one questions line, a full-width map with only the chosen part's lines, and the chosen part's detail under the map.

**Architecture:** Renderer only, plus one name fix in main's report. Files under `src/renderer/components/brain/project/` and `src/renderer/styles/brain.css`.

**Tech Stack:** React, TypeScript, Vitest + Testing Library, oxfmt, oxlint.

**Spec:** `docs/superpowers/specs/2026-12-22-project-map-rework-design.md`

## Global Constraints

- Words on screen in plain short sentences, no em-dashes. "Part" on this screen.
- Theme tokens only in CSS: `tokens.test.ts` forbids colour literals (even `#000`).
- The page formats, page keys, save rules, telemetry event names, `partColumns`, the keyboard moves and the hidden screen-reader list of all relations stay.
- Light and dark themes both work. No sideways scroll from 760 px of window width up.
- Run `npx vitest run <files>` for your tests, `npm run typecheck`, `npm run lint`, `npx oxfmt <files>` before each commit. Never run the full suite (the controller does).
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_0187XrpFnHBtcCY5GbeDwACR`.

## Review Focus

- A pair of parts related both ways, or with two relations, draws one line and shows each sentence once in How it fits.
- More than twelve parts: still only the chosen part's lines, the scroll and sticky headings still work.
- No part chosen (pane is the project form): no lines, no dimming.
- A part whose page is broken: its card still chooses, its detail still says what is wrong.
- Narrow window (760 px): the detail's three columns stack, the status tags wrap, the questions line wraps.

---

### Task 1: The map at full width, only the chosen part's lines

**Files:** Modify `PartMap.tsx`, `BrainProject.tsx` (layout only), `brain.css`; Test `PartMap.test.tsx`, `BrainProject.layout.test.tsx`.

- [ ] Tests first, in `PartMap.test.tsx`:
  - `draws only the chosen part's lines`: three parts a→b, b→c; chosen a: one `.part-map-line` path; chosen b: two; chosen null: none. Holds with more than `MANY_PARTS` too.
  - `one line per pair`: a `callsRepository` b and b `showsHowToUseRepository` a, chosen a: one line, not dashed (solid wins). Only "looks" relations between a pair: dashed.
  - `related cards say how`: chosen a, a `callsRepository` b: b's card holds "a gets its data from it"; c `usesRepositoryAsReference` a: c's card holds "It looks things up in a". Unrelated card has class `is-dim`; chosen and related do not. With chosen null, none is dim and none has a tag. The tag is part of the card's accessible description.
  - The legend says "Lines show for the chosen part only."
- [ ] Implement: `drawn` = links touching `chosen`, folded to one per unordered pair (`pairLinks(links, chosen)` exported, pure: keeps the relation that is not `LOOKS` when there is one, else the first). The tag: `relationTag(links, chosen, path, nameOf)` exported, pure, using `RELATION_PHRASE` (`"<chosen> <phrase> it"` when chosen points at the part, `"It <phrase> <chosen>"` otherwise; a needs relation wins over a looks one). Card class `is-dim` when a part is chosen and the card is neither chosen nor related. Line words clamp at two lines (`-webkit-line-clamp: 2`), the tag in the accent colour, `.is-dim` at opacity about 0.5 with a transition that `prefers-reduced-motion` turns off. Remove the unchosen line styles that are now unused.
- [ ] Layout: `.brain-project-split` is one column at every width: the map's section full width, `.brain-project-chosen` under it full width. Update `BrainProject.layout.test.tsx` if it asserts the old grid.
- [ ] Run the tests, typecheck, lint, oxfmt; commit "Project map: only the chosen part's lines, one per pair, full width".

### Task 2: The chosen part under the map

**Files:** Modify `PartDetail.tsx`, `BrainProject.tsx` (the keep line's words), `brain.css`; Test: a new `PartDetail.test.tsx` and the existing `BrainProject.fetch.test.tsx` line for the keep words.

- [ ] Tests first:
  - `groups how it fits`: part p; p `callsRepository` a, p `dependsOnRepository` b → under "Needs to work": "Gets its data from a", "Cannot work without b"; p `usesRepositoryAsReference` c → under "Looks things up in": c; d `callsRepository` p → under "Others that use it": "d gets its data from it."; e `showsHowToUseRepository` p and p `showsHowToUseRepository` e → under "Examples" one sentence about e only. Each other part is a button that calls `onPick`. Empty groups are not shown; no links: "Nothing written down yet."
  - `three columns`: the facts with Open its page, How it fits with the brain's pages, On this computer with `actions`, each a labelled group (`role="group"`, names "About it", "How it fits", "On this computer").
  - Keep line: "This part is in a folder of your own. Shellie can keep its own copy once its open task is finished." (update `BrainProject.fetch.test.tsx`).
- [ ] Implement `fitGroups(links, partName)` exported from `PartDetail.tsx` (pure), and the layout: head (name, summary, Change, flag, questions, Start a task, problems) then `.part-detail-columns` (grid `repeat(auto-fit, minmax(260px, 1fr))`, gap 32px), then the "How Shellie runs it" fold full width. A form still takes the head's and columns' place.
- [ ] Run the tests, typecheck, lint, oxfmt; commit "Project: the chosen part under the map, how it fits in groups".

### Task 3: The computer's status line and the questions line

**Files:** Modify `ComputerTodos.tsx`, `projectTodos.ts`, `SuggestPass.tsx`, `BrainProject.tsx`, `brain.css`, `src/main/projects/projectReport.ts` (names); Tests `ComputerTodos.test.tsx`, `projectTodos.test.ts`, `SuggestPass.test.tsx`, the report's test.

- [ ] Tests first:
  - `projectTodos.test.ts`: `checkTag(line)` gives the short words of a self-check line: a need line → `"<tool> <rangeWords>"` ("Aspire.AppHost.Sdk 13.4.6 or newer"), any version → the tool alone; another line → its text without "Check this yourself: " and the end stop.
  - `ComputerTodos.test.tsx`: no to-dos and two self-check lines: one line with "This computer is ready for <project>." and "2 things to check yourself:" and each tag; no heading "Almost ready". The button reads "Show what was checked (N)" where N counts every line in the fold. The fold lists each line with a mark whose accessible name says its state ("Fine", "Could not check", "Check yourself"). With to-dos the cards show as today.
  - The report's test: a repository line says the page's name ("DXP.PreprSchema is here."), not the name made from the address. Find where `repositoryDisplayName(identity)` feeds `PageRepo.name` and use the page's own name when the page has one.
  - `SuggestPass.test.tsx`: waiting on two parts named A and B: "Shellie has a question about 2 parts: A and B." with A and B buttons that call `onPick(path)`; one part: "Shellie has a question about A."; "What it reads and costs" and "Dismiss all" stay in the same line (one container). `waiting` becomes the list of waiting parts (`{ path, name }[]`) given by `BrainProject`.
- [ ] Implement, keeping Check again, the install terminal, the cards and the focus rules. Marks: inline SVG with `aria-hidden` plus visually hidden words, theme tokens for colour (`--ok`, `--warn`, `--muted` or what `brain.css` uses).
- [ ] Run the tests, typecheck, lint, oxfmt; commit "Project: the computer's status in one line, Shellie's questions in one line".
