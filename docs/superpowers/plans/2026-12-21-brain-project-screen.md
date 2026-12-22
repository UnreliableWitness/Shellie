# The brain's Project screen in plain words, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Project view reads as plain sentences across the full window: what is left to set up, the parts of the project, one chosen part, and a form only when asked for.

**Architecture:** `BrainProject.tsx` keeps loading, saving, rebasing and dismissing, moved into a hook `useProjectEditor`. Pure modules turn the report and the view into to-dos, flags, relation words and version controls. New components draw them; the old card components go once their behaviour has moved. The save, the merge, the download queue and the page format do not change.

**Tech Stack:** Electron, React, TypeScript, Vitest. Formatter oxfmt. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-21-brain-project-screen-design.md`. Mockups: `design/mockups/brain-project/`.

## Before Task 1

Start only when step 4 (`UnreliableWitness/project-step-4-settings`) is on `main`. Merge `origin/main`, run `npm install`, then read `docs/changes/2026-12-21-project-settings-in-the-brain.md` and `git log -p` of `src/renderer/components/brain/project/`. Correct this plan's names in Tasks 1, 3 and 6 where step 4 was built differently, and commit that correction first.

## Corrections after step 4 (#600) and the brain redesign (#599), 2026-12-22

The brain redesign (`docs/superpowers/specs/2026-12-21-brain-redesign-design.md`, approved by the owner after this screen's mockups) makes this
plan its step 1a: **a flat map of all parts in three columns replaces the parts list and the small picture.** The rest of this plan stands.
Its mockup: `design/mockups/brain-redesign/Project.dc.html` (and `ProjectDark`).

- **Map.** Columns "People use these", "These do the work behind them", "We look things up in these", from `partColumns(parts, lines?)` in
  `src/renderer/components/brain/sky/parts.ts` (the same rule as Home's cards; do not write a second one). With no relations known, the left column is headed
  "We work on these". Each card: name (`cardTitles` for middle cuts), one line, its flag. Lines between cards for relations, words on hover and in
  the screen-reader list; solid "needs it to work" (calls, depends on), dashed "only looks at it" (reference, sample). More than twelve parts: the
  columns scroll as one and only the chosen part's lines show. Cards are buttons; arrow keys move between them.
- **Header of the map:** "What <project> is made of", the lead "N parts that work together. Each part is a repository: a folder of code with its
  own history. Click one to see what it does.", buttons "Add a part" (today's add-repository screen) and "Work out how they fit" (the suggest pass;
  the redesign's word replaces "Suggest it for me", my call so Home and Project agree).
- **The chosen part beside the map:** name, what it does, Change, "Start a task on <part>" (today's New task with that repository), "What the brain
  knows about it" (pages from `BrainPageRow.repositories` of `pageRows`, when the screen already has them; otherwise left out and named in the
  change note), What we do, Needs, Here, Address; then today's actions (Use another folder, Leave out, Add for a found part) and step 4's
  `RepositorySettingsSection` folded as "How Shellie runs it".
- **Good to know** under the map: Work items, Accounts you need, Bots that help (as the mockup; "Where it runs" and "People" only if the screen
  already has that data).
- **A chosen part from outside:** `BrainProject` takes `part?: string` (a page path). Home's "See how it fits in" will pass it in a follow-up by the
  redesign session; this branch does not change Home. Tabs, `focus: 'project'` and "a remembered view never restores Project" stay.
- **Step 4 names:** Task 1's to-dos come from fixes `review-commands` ("api's commands changed", Review via `CommandsReviewPanel`) and `choose-file`
  ("api needs .env", Choose the file via `KeptLocalFiles`). Task 3 keeps `NewTaskComputerLine` and `CommandsWaitLine` working for New task.
  Tasks 4-5: "How Shellie runs it" is `RepositorySettingsSection` / `SettingsEditor` as they are, moved, not rewritten.
- **Task 4 files:** `PartMap.tsx` replaces `PartList.tsx` and `PartPicture.tsx`. Review Focus line 4 reads: fifteen parts with long names at
  960 × 600, the map scrolls, names cut in the middle, nothing hidden. Task 6 puts the suggest pass in the map's header and its state under it.

## Global Constraints

- Nothing the screen can do today is gone; no edit is lost. A today's test that is dropped is named with its reason in the change note.
- "Part" on this screen only. Settings, the join screen, the New task screen and the pages keep "repository". Page keys do not change.
- UI text: plain short sentences, no em-dashes, "Shellie" by name, no "you should".
- The app's tokens only (`src/renderer/styles/tokens.css`), light and dark. A state is always also in words.
- No max-width on the page body (PR #594, `docs/changes/2026-12-21-full-width-screens.md`): the layout holds from about 720 px to 1600 px of content width; on a wide window the space goes to the chosen part, and lines of prose stay readable.
- Works from 960 × 600. Two columns down to 680 px of content width (a container query), stacked below.
- Costs and tokens keep their information icon (owner's rule).
- Agents never write these pages. Nothing from a page reaches a shell or the browser; install links come from `KNOWN_TOOLS` by id.
- Telemetry: today's `trackBrain` names where the action is the same; new ones without names of parts; `docs/telemetry.md` in sync.
- Per task: `npm run typecheck`, `npm run lint`, touched tests. One full `npm test` at a time on this Mac.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- A person edits web, chooses api, a colleague's change arrives, and they return: the web form still holds the edit. Test in Task 4.
- A range the controls cannot say (`^20.1`, `>=17 <22`, `1.0-preview`) in a part where only the summary is changed: saved byte for byte as it was. Test in Tasks 2 and 5.
- The chosen part disappears (its page removed, or left out) while shown: the next part is chosen, no blank pane. Test in Task 4.
- Fifteen parts with long names at 960 × 600: the list scrolls with the page, names wrap, nothing is cut off. Checked in the Task 8 walk.
- First time with one refused repository (a bad address): nothing is saved, the sentence names it, ticks and choices stay. Test in Task 7.

---

### Task 1: Need lines carry their tool, and to-dos are made from the report

**Files:** Modify `src/shared/projectReport.ts`, `src/main/projects/projectReport.ts` (the need lines); create `src/renderer/components/brain/project/projectTodos.ts` (+ tests for both).

**Produces:**
```ts
// ReportLine gains, on every need line:
need?: { tool: string /* display name */; toolId: string | null; range: string /* as written */; found: string | null };
// projectTodos.ts (pure)
export type Todo = { id: string; title: string; why: string; lines: ReportLine[] }; // lines[0] gives the fix
export function todosOf(lines: readonly ReportLine[], fetches: Record<string, FetchState>): Todo[];
export function restOf(lines: readonly ReportLine[]): { fine: ReportLine[]; unchecked: ReportLine[]; yours: ReportLine[] };
export function heading(todos: number, lines: readonly ReportLine[]): string;
```
- A to-do is a problem line (`isProblemLine`), or a repository being fetched. Bots, self-checks and unchecked lines never are.
- Problem need lines with one `toolId` become one to-do, id `tool:<toolId>`. Same range: "Install Node 20 or newer", "api and web cannot run without it." Different ranges: "Install Node", "api needs 20 or newer. web needs 22 or newer." With an older version found the title starts "Update" and the text ends "This computer has 18.2.0."
- Order: sign-in, pages, repositories, tools, commands to accept, missing files, agent.
- Heading: 0 "This computer is ready"; 1 "1 thing left to set up on this computer"; n "3 things left to set up on this computer". While `checking` and no to-dos: "Checking this computer…". No to-dos but unchecked or self-check lines: "Almost ready: 2 things to check yourself" / "Some things could not be checked".
- Titles: `web` missing "Download web" / "This part is not on your computer yet."; signed out "Sign in to Azure DevOps" (or GitHub); fork "Is this the right folder for api?" with main's sentence; step 4's lines "api's commands changed" and "api needs .env".

- [ ] Write the tests: main gives `need` for ok, missing, too old and self-check lines; `todosOf` for each bullet above, using `src/renderer/test-helpers/projectReportFixture.ts`; the `missing` fixture gives exactly `Download web`, `Install Node 20 or newer`, `Install Go 1.22 or newer`; `allOk` gives none and "This computer is ready". See them fail.
- [ ] Implement; tests pass; commit.

### Task 2: Words, versions, relations and flags

**Files:** Create `partWords.ts`, `versionChoice.ts`, `partLinks.ts`, `partFlag.ts` in `src/renderer/components/brain/project/` (+ tests).

**Produces:**
```ts
// partWords.ts: exactly the spec's Words table
export const RELATION_PHRASE: Record<Relation, string>; // 'gets its data from', 'cannot work without', 'looks things up in', 'is an example of how to use'
export const ROLE_PHRASE: Record<RepositoryRole, { we: string; you: string; meaning: string }>;
// versionChoice.ts
export type VersionChoice = { kind: 'newer' | 'exactly'; version: string } | { kind: 'any' } | { kind: 'written'; text: string };
export function readVersion(range: string): VersionChoice;
export function writeVersion(c: VersionChoice): string; // '>=20', '=20', '*', text
// partLinks.ts
export type Link = { from: string; relation: Relation; to: string }; // page paths
export function linksOf(repos: readonly ProjectViewRepository[], path: string): { ins: Link[]; outs: Link[] };
// partFlag.ts: first that applies, in this order
export type Flag = 'broken' | 'unsaved' | 'downloading' | 'missing' | 'questions' | 'left-out' | 'found' | null;
export function flagOf(p: {...the seven facts as booleans}): Flag; export const FLAG_WORDS: Record<Exclude<Flag, null>, string>;
```
- `readVersion`: "22", ">=22" and ">= 22" are newer; "=22" exactly; "", "*" any; everything else written. The form writes a need back only when the person changed it, so "22" stays "22".

- [ ] Write the tests: each table row; versions round trip for `^20.1`, `>=17 <22`, `9.x`, `1.0-preview` as `written` unchanged (Review Focus); links both ways, a link to a page not in the view left out; flag order pairwise. See them fail, implement, pass, commit.

### Task 3: The top: `ComputerTodos`

**Files:** Create `ComputerTodos.tsx`; modify `ProjectComputerFix.tsx` (reuse `useLineFix`, give the card's button the primary look), `RepositoryFetch.tsx` (words), `src/renderer/styles/brain.css` (+ tests, moved from `ProjectComputer.test.tsx` and `ProjectComputerFix.test.tsx`).

**Consumes:** Task 1. **Produces:** `ComputerTodos({ connectionId, brainId, fetches })`; `ComputerSummary` stays exported for Settings and the join.

- Heading, lead, "Show what was checked", Check again, the card grid (`repeat(auto-fit, minmax(280px, 1fr))`), six then "Show all 9", the install terminal under the cards.
- Lead: with a part not downloaded "Shellie checks what a part needs once it is downloaded."; ready "You can start a task on <project>."
- Keep: old answers during Check again, the failed sentences, a grouped tool started once, Review and Choose the file from step 4.

- [ ] Port the tests to the new words; add: one Install for a tool two parts need; seven to-dos show six and "Show all 7"; a bots line is no card; focus stays in the section after a card is done. See them fail, implement, pass, commit.

### Task 4: The editor hook, the list and the chosen part

**Files:** Create `useProjectEditor.ts` (state and calls moved from `BrainProject.tsx`), `PartList.tsx`, `PartDetail.tsx`, `PartPicture.tsx`; rewrite `BrainProject.tsx` as layout; modify `brain.css` (+ tests).

**Consumes:** Tasks 2, 3. **Produces:**
```ts
export function useProjectEditor(o: { brainId; connectionId; ready; hidden; jobs; onView }): ProjectEditor;
// view, failed, reload, edits, projectEdit, editPart, undoPart, savePart, saveProject, saveAll, loadAgain, problems, notes, busy, relate, answers, answer, leave, leftOut
<PartPicture name ins outs nameOf onPick />
```
- Move the code first with today's tests green, in its own commit; then the new layout.
- Choice: the first part with a flag, else the first; kept while it exists; when it goes, the next in the list (Review Focus).
- The picture is a list of sentences for a screen reader ("web gets its data from api"), its boxes buttons. None: "Nothing written down yet."
- Detail also holds today's Use another folder, Let Shellie keep it, Leave out, Add for a found part, and step 4's folded "How Shellie runs it". A broken page shows its problems and Open its page.
- Bottom line "Good to know" with accounts, tracker, bots, "1 bot waits for you".

- [ ] Commit 1: the hook, no behaviour change. Tests: today's `BrainProject*.test.tsx` pass untouched.
- [ ] Commit 2: tests for choice, flags, picture, each detail action, unsaved form kept across parts and a new view (Review Focus). Then the components.

### Task 5: The forms and the questions

**Files:** Create `PartForm.tsx`, `ProjectForm.tsx`, `SuggestionQuestions.tsx`; modify `useProjectEditor.ts`; delete `ProjectRepository.tsx`, `ProjectCard.tsx` and what is unused of `ProjectSuggestions.tsx` (+ tests).

**Consumes:** Tasks 2, 4. **Produces:**
```ts
export type Question = { id: string; ask: string; reason: string; apply: (d: RepositoryDraft) => RepositoryDraft };
export function questionsOf(s: RepositorySuggestion, d: RepositoryDraft, targets: Targets, nameOf: (id: string) => string | null): Question[]; // what the draft already says is left out
```
- Suggestions are no longer laid into the draft. Yes applies one; No is kept in memory per file `at`, part and question id. All answered No: dismiss the part's suggestions. A save sends `suggestions.used` only when none of its questions is open.
- Relation lines: phrase and part; a line not finished blocks Save with "Choose what web gets, or remove the line."; the same line twice is one.
- Program list from `KNOWN_TOOLS` plus "Something else…" with a text field; `written` shows its text and "Written by hand".
- Step 4's settings are fields in the same form, folded under "How Shellie runs it".
- `ProjectForm`: accounts and bots with today's token refusal and unknown-bot rule.
- Focus: to the form's heading on open, to "Change this" on close.

- [ ] Write the tests: every rule above; saving with only the summary changed sends `needs` unchanged for `^20.1` (Review Focus); a refusal shows "Load their version, keep my changes" and keeps the edit. See them fail, implement, pass, commit.

### Task 6: Suggest it for me

**Files:** Create `SuggestPass.tsx` from `RelatePass`; modify `PartList.tsx` (+ tests).

- At the foot of the list: what it reads, the last cost with its information icon, running, refused or failed with `JobFailure`, `AgentSetupLine`, Dismiss all with its question. Button "Suggest it for me". Shown when a part is in the brain.

- [ ] Port today's `RelatePass` tests to the new words; see them fail, implement, pass, commit.

### Task 7: The first time

**Files:** Create `ProjectFirstTime.tsx`; modify `BrainProject.tsx`, `useProjectEditor.ts` (`saveAll`) (+ tests).

- Shown when the project page and every repository are `proposed`. Ticked unless left out here; the choice preset from `facts.role`.
- Button "Add 3 repositories to the project", off with "First say what you do with design-kit." or "Tick at least one."
- One `brain:project:save` with the project and all ticked; only after it succeeds are unticked ones left out here (and ticked ones that were left out taken back). A refusal keeps everything (Review Focus).
- `notProposed` listed under it. "Add a repository" opens today's add-repo screen and returns here.

- [ ] Write the tests: each rule; one invoke with all; after it the every-day screen. See them fail, implement, pass, commit.

### Task 8: Main's sentences, the walk and the change note

**Files:** Modify the sentences main sends to this screen that use a replaced word (`src/main/brain/project/accept.ts`, `src/main/projects/projectReport.ts`; those Settings or New task also show stay true there); `docs/telemetry.md`; create `docs/changes/2026-12-21-brain-project-screen.md`; delete unused CSS and components.

- [ ] Full `npm test`, typecheck, lint, format.
- [ ] Walk in the dev app on a separate data folder with stand-in tools, at 960 × 600, about 1600 px of content width and full screen, light and dark: the three mocked screens beside the mockups, fifteen parts with long names, a failed download, a broken page, a colleague's change, suggestions answered Yes and No, step 4's Review and missing file. Screenshots looked at, faults fixed.
- [ ] Change note: what changed, what was verified, tests dropped and why, known gaps. Commit.

## After the tasks

A whole-branch review, one fix wave with a re-review of the fixes, then the pull request; merge when the checks are green.
