# Brain redesign, step 1b, part one: Home — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A brain opens on Home: the project's repositories in the middle of the star sky, the box that finds and asks, what waits for the person, and what changed.

**Architecture:** `pageRows` also reads the repository relations from front matter. `skyLayout` takes the repository pages out of the stars and gives them back as parts, with the chapters on a ring around them. `SkyScene` keeps the parts' cards (plain HTML) in the middle and draws lines from them to stars. A new `BrainHome` puts the sky, the box and the side column together and takes over the Ask, Explore and History tabs.

**Tech Stack:** Electron, React, TypeScript, three.js (behind `import()`), Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-21-brain-redesign-design.md` ("Home", "Order of building", "Constraints", "Checking it"). Mockups: `design/mockups/brain-redesign/Main.dc.html`, `HomeDark.dc.html`, `Answer.dc.html`.

Part two, the links (`link` job, skills that note the repository, `brain/page-links.json`, the "Connect your pages" card), has its own plan and pull request: it may not ship before it ran on a real brain the owner picks, and what is on `main` ships twice a day.

## Global Constraints

- Tabs after this part: **Home, Project, Read, Add, Sources, Ontology.** Ask, Explore and History have no tab of their own any more; everything they do is reached from Home.
- `components/brain/project/` is not touched (step 1a).
- Lines are only recorded facts: links in page text, relations between repositories, `livesInRepository`.
- Up to **eight** cards: role `work` first, then by number of lines, then by name; the rest behind "+ N more", which opens Project.
- `three` is imported only in `SkyScene.ts`, reached only through `import()`. Colours are tokens. No max-width on page bodies. 960 × 600 works.
- Under Reduce Motion the sky stands still. Without WebGL the flat map takes its place, the parts in a row above it.
- Box, questions and changes show before the scene has loaded. The scene stops when Home is hidden.
- Old routes keep working: `focus` `ask`, `wiki`, `drop`, `explore`, `sources`, `ontology`, `project`, and `open`. `explore` opens Home. A remembered view that is gone opens Home.
- Words on screen come from the mockups; no "lint", "sync", "capture" on Home. "Part" only here and on Project.
- `docs/telemetry.md` in step: views and actions as fixed words, never names.

## Review Focus

- A brain with repository pages and no other page: the middle shows, no empty-sky error, no division by zero in the ring.
- A relation to a repository page that is gone, to itself, or written as one text instead of a list: ignored or read, never a crash or a line to nowhere.
- Eleven repositories with long names at 960 px: cards never overlap each other or the box; the rest is counted.
- The brain changes (a job ends) while a star's panel is open or a question is half typed: both stay.
- A page body, a menu or the terminal has the keyboard: the sky's keys do nothing (as today).

### Task 1: Repository relations on a page row

**Files:** `src/shared/brain.ts`, `src/main/brain/browse.ts`, `browse.test.ts`; fixtures that build a `BrainPageRow`.

**Interfaces:** Produces on `BrainPageRow`:
`repositories: string[]` (paths of repository pages this page is about, `[]` for a repository page) and
`repository: { role: 'work' | 'reference' | 'sample' | null; relations: { kind: RepositoryRelation; to: string }[] } | null` (null for any page that is not a repository page), with `RepositoryRelation = (typeof RELATIONS)[number]` from `projectPages.ts`.

- [ ] Tests: a page with `livesInRepository` as a list and as one text; a target that is missing, not a repository page, or listed twice is left out; a repository page's `callsRepository` and `role`; a relation to itself is left out; an unknown role is null.
- [ ] Fail, implement in `pageRows` (front matter only, no new read), pass, commit.

### Task 2: Parts in the middle, chapters around them

**Files:** Create `sky/parts.ts` + test; modify `sky/skyLayout.ts` + test.

**Interfaces:**
- `partColumns(parts: PartInput[]): { left: string[]; middle: string[]; right: string[] }` (by path): reference and sample right; a work part that another part gets data from or depends on in the middle; the other work parts left. With no relation between any parts, work parts all stand left. Step 1a uses the same function.
- `Sky.parts: SkyPart[]` with `{ path; title; summary; role; links: number[]; at: { x: number; y: number } }`, `at` in card units from the middle (column step 145, row step 74, each column centred on its own rows); `Sky.partLinks: [number, number][]`; `Sky.moreParts: number`; `Star.parts: number[]`.
- [ ] Tests: repository and project pages are no stars; eight of eleven parts by the rule above and `moreParts` 3; a line from `livesInRepository` and one from a text link to a repository page both give one entry in `links`; chapters lie on a ring (equal distance from the middle, chapter order kept); a brain without repository pages keeps today's layout exactly (the present tests stay as they are); only repository pages gives parts and no stars.
- [ ] Fail, implement, pass, commit.

### Task 3: The scene keeps the middle

**Files:** `sky/SkyScene.ts`, `sky/BrainSky.tsx` becomes `sky/SkyView.tsx` (the scene, its labels, the cards, the flat fallback; no search, no panel) + test; create `sky/PartCard.tsx`.

**Interfaces:** `SkyView({ sky, selected, matches, active, onPick, theme })` with `selected: { kind: 'star' | 'part'; index: number } | null`, `onPick(selected | null)`. `SkyHandlers.onFrame({ labels, middle: { x; y } })` replaces `onLabels`.

- [ ] The camera looks down on the ring (near chapters pass below the middle, far ones above) and circles the middle; choosing a star lights it and its links and does not fly. Drag turns, wheel and + / − zoom.
- [ ] Cards are buttons in an HTML layer placed at `middle` plus `at`; they do not turn or scale. Lines from a card to its stars start at the card's place on the plane through the middle that faces the camera, worked out per frame.
- [ ] Chapter names: above for far chapters, below for near ones, moved off cards and each other by steps of 17 px (at most four).
- [ ] Tests with a scene that draws nothing: cards are buttons in column order with name and role; choosing one calls `onPick`; Reduce Motion is passed on; `onLost` shows the flat map with the parts above it; "+ 3 more" shows for `moreParts`.
- [ ] Icons: one drawing per role and for a part others depend on; never guessed from the name.

### Task 4: Home

**Files:** Create `components/brain/home/BrainHome.tsx`, `HomePanel.tsx`, `HomeSide.tsx`, `homeWaiting.ts` + tests; `styles/brain.css`, `styles/sky.css`.

**Interfaces:** Consumes `SkyView`, `useBrainPages`, `useBrainConflicts`, `useOntologyStatus`, `useBrainActivity`, `BrainPage`, `BrainAsk`, `BrainHistory`. Produces `BrainHome` with an inner view `sky | ask | history`; `homeWaiting(input): { id: 'conflicts' | 'ontology' | 'keeper' | 'files'; text: string; detail: string; action }[]`.

- [ ] Box "Type a word to find a page, or ask a question": finds pages and sources without AI while typing (`brain:search` from two characters), lights the stars found, Enter on a word opens the first page when a title starts with it, "Ask" or the last row asks through today's `askBrain`. Mod+L puts the cursor in it.
- [ ] Panel for a star or a part: kind in words, title, one line, "Open this page" (a part: "See how it fits in", opens Project), "Goes with" with links to go on. Close and Escape go back.
- [ ] Side: what waits (each row opens today's Settle, Ontology, Bots or Add), the last three changes with Take back where today's History has it, "See everything", and "Tell it something" (opens Add). A file dropped anywhere on Home goes to Add with the file.
- [ ] States: no page yet ("Add a first document"); project not described ("Add the parts of this project"); pages could not be read (today's words, Try again).
- [ ] Legend: the kinds present, each a button that lights its stars.
- [ ] Tests for each line above, plus: a half-typed question and an open panel survive `brain:changed`.

### Task 5: The tabs

**Files:** `screens/BrainScreen.tsx` + tests, `components/PlaceCommands.tsx`, `components/ask/*` where Ask is opened, `docs/telemetry.md`, `docs/changes/2026-12-21-brain-redesign-step-1b-home.md`.

- [ ] Six tabs in the order above, Home first and the default. Routes mapped as in the constraints. The arrived chip opens Home's history. Read keeps "Recent changes" and "Log".
- [ ] Every present test of Ask, Explore and History moves with its behaviour; one that is dropped is named with its reason in the change note.

### Task 6: Check and release

- [ ] Typecheck, lint, full tests. Walk in the dev app at 960 × 600 and 1440 × 900, light and dark, Reduce Motion: 65 pages and 7 repositories, 2,000 pages and 20, no pages, no repositories. A picture of Home beside the mockup.
- [ ] Time from click to box and side column shown, on the same brain, against Read before this change: not slower.
- [ ] Fresh whole-branch review, fixes, pull request, green checks, merge, release, confirm.
