# The ontology as text, step 1: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the brain's Ontology map with one page: the ontology as plain sentences a person edits, the kinds in one list, what the text means for the pages, and the Describe / Check / Tag steps.

**Architecture:** `ontology/<brain>.yaml` stays the source. A pure shared module renders a module as sentences and parses sentences back (`toSentences` / `fromSentences`), tested as a round trip. Main gains an in-memory ontology builder so a draft is validated against the pages without being written, a save that is a new generation (Take back works on it), and tagging on request. The renderer's tab is rebuilt on those; the map components go.

**Tech Stack:** Electron, React, TypeScript, Zod, Monaco (already in the app, `src/renderer/review/loadMonaco.ts`), Vitest, oxfmt.

**Spec:** `docs/superpowers/specs/2026-12-16-brain-ontology-as-text-design.md` (step 1 of its "Steps"; steps 2 and 3 are later plans). Mocks: `design/mockups/brain-ontology-text/Main.dc.html`, `Reason.dc.html`.

## Global Constraints

- No domain word in `src/` outside fixtures and the core template: kind names live only in module files, fixtures and `CORE_MODULE`.
- A sentence Shellie does not know is refused with a hint, never guessed. Save is off while a problem stands.
- `module → toSentences → fromSentences` gives the same module (deep equal after `ModuleSchema.parse`), for `CORE_MODULE`, the fixtures and generated modules.
- Colour literals only in `src/renderer/styles/tokens.css` (`tokens.test.ts`); every figure on the page has a `HelpTip` saying what it counts (`src/renderer/components/ui/HelpTip.tsx`).
- The page works at 960 × 600 and 1440 × 900, dark and light.
- Format with oxfmt, not prettier. Checks: `npm run typecheck`, `npm run lint`, full `npm test`.
- The change note is a new file `docs/changes/2026-12-16-brain-ontology-as-text.md`; never CLAUDE.md. `docs/telemetry.md` stays in sync with events.
- Commit messages of a hand edit: `Brain: ontology edited` exactly.
- Build the mock (`Main.dc.html`), not a reinterpretation; every departure is listed in the change note.

## Review Focus

1. A module the sentences cannot say in full (a key or shape outside the table): the page must open it under "Show the file" as editable YAML with a notice, never drop the part silently. Test in Task 2 (`sayable` false) and Task 7.
2. Names that collide with the grammar: a field called `status and note`, a kind called `page`, a relation whose words start with "is". Parse one way or refuse with a hint. Tests in Task 2.
3. Save while the module file has an uncommitted change, while a job runs, or while a proposal waits: refuse with words, write nothing. Tests in Task 4.
4. A brain with no own module yet: the own text is empty, the first save creates `ontology/<slug>.yaml`; saving an empty text over an existing module keeps the file with no kinds (it is not deleted). Tests in Task 4.
5. A shared brain: a hand edit is a person's commit, not Shellie's own, in a sync clash (`isPersonFree`), and History shows it. Tests in Task 4.

---

### Task 1: Sentences from a module

**Files:**
- Create: `src/shared/ontologySentences.ts`, `src/shared/ontologySentences.test.ts`

**Interfaces:**
- Produces:
  - `nameWords(name: string): string` (`fieldMapping` → `field mapping`) and `wordsName(words: string): string` (inverse).
  - `plural(words: string): string` (adds `s`, `es` after s, x, z, ch, sh, or `ies` for a final consonant + `y`).
  - `relationPhrase(name: string): string`: the name's words, with a leading `is ` when the first word ends in `ed` or the name's last word is one of `by, of, in, to, on, for, about, with, from, at` and the first word is not a verb ending in `s` (`decidedBy` → `is decided by`, `about` → `is about`, `supersedes` → `supersedes`, `mapsTo` → `maps to`).
  - `kindSentences(type: OntologyType, o: Ontology): string`: one block for a kind, lines as in the spec's table (first line, the description indented two spaces, fields, relations that start at it, incoming, `Icon:`).
  - `toSentences(module: OntologyModule, o: Ontology): { text: string; sayable: boolean }`: every kind's block, then relation sentences with a written-out subject for relations that start at a kind of another module or at `page` / `record` / `any` (`A meeting …`, `Any page …`, `Any fact …`, `Anything …`), then `Question:` lines; blocks separated by one blank line. `sayable` is false when rendering had to leave something out.
- Consumes: `OntologyModule`, `OntologyType`, `Ontology` from `src/shared/brainOntology.ts`.

- [ ] **Step 1: Write failing tests** in `ontologySentences.test.ts` (fixture module names are fixtures):
  - `nameWords('fieldMapping')` is `'field mapping'`; `wordsName('field mapping')` is `'fieldMapping'`.
  - `relationPhrase` for `decidedBy`, `about`, `supersedes`, `mapsTo`, `partOf`, `ownedBy` gives `is decided by`, `is about`, `supersedes`, `maps to`, `is part of`, `is owned by`.
  - A page kind with `file: mapping-*`, required fields `source`, `target`, a field `status` with values, renders exactly:
    ```
    A mapping is a page, in files named mapping-*.
      How one field becomes another.
      It must have a source and a target.
      It may have a status: draft, agreed or live.
    ```
  - A record kind with `list: actions` and `in: [meeting, decision]` renders `An action is a fact inside meeting or decision pages, in its actions list.`; without `in`, `… a fact inside any page, in its actions list.`
  - Cardinality and required give the four phrases: `exactly one`, `at most one`, `one or more`, `any number of`; `to: text` ends `role (plain text)`; `to: page` says `pages`.
  - `incoming: [about]` renders `At least one page is about it.` (the relation's `from` words).
  - A question with `{ type, missing }` renders `Question: <text> Counts <plural kind> that are not <relation words without "is"> anything.`; with `{ type, incoming }`, `Counts <plural kind> that nothing <relation phrase>.`
  - `toSentences` of `CORE_MODULE` (import from `src/main/brain/templates.ts` is not allowed in shared tests: copy the parsed module through a test helper in `src/main/brain/ontology/sentences.core.test.ts` instead) has `sayable: true`.
- [ ] **Step 2: Run** `npx vitest run src/shared/ontologySentences.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the functions above. Article is `An` before a vowel letter, else `A`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Ontology: sentences from a module`.

### Task 2: A module from sentences, and the round trip

**Files:**
- Modify: `src/shared/ontologySentences.ts`, `src/shared/ontologySentences.test.ts`
- Create: `src/main/brain/ontology/sentences.core.test.ts`

**Interfaces:**
- Consumes: Task 1's helpers.
- Produces:
  - `type SentenceProblem = { line: number; text: string; hint: string }` (line counted from 1).
  - `fromSentences(text: string, moduleName: string, version: number, others: Ontology): { module: OntologyModule } | { problems: SentenceProblem[] }`. `others` is the merged ontology of every other module (for built-in relations and kinds). Lines starting with `#` and blank lines are skipped.

- [ ] **Step 1: Write failing tests:**
  - Each sentence of the spec's table parses to the module fragment the table names (one test per row).
  - Round trip: for a fixture module with two page kinds, one record kind, a shared relation, a relation from a built-in kind, a text role, an incoming and both question rules, `fromSentences(toSentences(m, o).text, m.module, m.version, others)` deep-equals `ModuleSchema.parse(m)`.
  - Round trip over 200 generated modules (a small seeded generator in the test: 1-4 kinds, 0-3 fields each, 0-4 relations with random ends among own kinds, `page`, `record`, `text`).
  - `sentences.core.test.ts`: the parsed `CORE_MODULE` round-trips, with `others` an empty ontology.
  - Refusals, each with the exact line number and a hint that names what to write instead:
    - `It usually has an owner.` → hint contains `may have` and `must have`.
    - `It is decided by one decision.` → hint lists the four counts.
    - A relation sentence naming an unknown kind → hint names the kind.
    - The same relation given two different counts in two blocks → two problems, each naming the other line.
    - A built-in relation used with another count or from a kind it may not start at → hint `is built in and starts at … ; give yours another name`.
    - A built-in relation restated with `at most one` / `any number of` → hint that it says nothing new.
    - A second block for a kind already defined (in the text or in `others`) → hint names where.
    - An `It …` line before any block.
  - Review Focus 2: `It must have a status and note.` (one field of three words, no article before `note`) parses as the single field `statusAndNote`; `It must have a status and a note.` as two fields. A kind named `page`, `fact` or `role` is refused: those words mean every page, every fact and plain text.
  - Review Focus 1: a module is not sayable, and `toSentences` returns `sayable: false`, when a name is not letters and digits in camel case (`decided_by`, `field-2`), a description has a line break, or a value contains a comma or the word `or`. One test per case; for each, `fromSentences` of the returned text does not equal the module, which is why the page edits such a module as YAML.
  - A page kind with no `file` is sayable: `A note is a page.`
  - Plurals: rendering adds `s`, `es` (after s, x, z, ch, sh) or turns a final consonant + `y` into `ies`; parsing matches a word against the known kind names by undoing those three, so `policies`, `policys` and `policy` all name the kind `policy`. No plural is stored.
- [ ] **Step 2: Run** `npx vitest run src/shared/ontologySentences.test.ts src/main/brain/ontology/sentences.core.test.ts`. Expected: FAIL (`fromSentences` not exported).
- [ ] **Step 3: Implement `fromSentences`.** A line-by-line recogniser, one regular shape per table row, no backtracking across lines; every unrecognised line is a problem whose hint comes from the nearest shape (same first two words). Collect all problems, do not stop at the first.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Ontology: a module from sentences, round trip`.

### Task 3: An ontology from modules in memory

**Files:**
- Modify: `src/main/brain/ontology/modules.ts`, `src/main/brain/ontology/modules.test.ts`

**Interfaces:**
- Produces: `buildOntology(modules: { file: string; module: OntologyModule }[], problems?: OntologyProblem[]): { ontology: Ontology; problems: OntologyProblem[] }`, holding the merge, conflict and reference checks now inline in `loadOntology` (lines 96-187); `loadOntology` reads the files and calls it. Behaviour of `loadOntology` unchanged.

- [ ] **Step 1: Write a failing test:** `buildOntology` over two module objects gives the same ontology and problems as `loadOntology` over the same two written to a scaffolded brain; a duplicate kind name gives the "already defined" problem.
- [ ] **Step 2: Run** `npx vitest run src/main/brain/ontology/modules.test.ts`. Expected: FAIL.
- [ ] **Step 3: Extract** the function; no behaviour change.
- [ ] **Step 4: Run** `npx vitest run src/main/brain/ontology`. Expected: PASS (every existing test too).
- [ ] **Step 5: Commit** `Ontology: build from modules in memory`.

### Task 4: Read the text, check a draft, save, tag

**Files:**
- Create: `src/main/brain/ontology/edit.ts`, `src/main/brain/ontology/edit.test.ts`
- Modify: `src/main/brain/brainCommits.ts`, `src/main/brain/takeBack.ts` (+ test), `src/main/brain/activity.ts` (+ test), `src/shared/brainShare.ts`, `src/main/brain/ontology/pass.ts` (+ test), `src/main/brain/ontology/map.ts` (+ test), `src/shared/brainOntologyMap.ts`

**Interfaces:**
- Consumes: Tasks 1-3; `validateOntology`, `readPages`, `commitWithRecord`, `withBrainGit`, `ownModuleName`, `moduleYaml`, `moduleFromProposal`.
- Produces:
  - `ONTOLOGY_EDITED_MESSAGE = 'Brain: ontology edited'` in `brainCommits.ts`; `isPersonFree` is false for it.
  - `OntologyText` in `src/shared/brainOntologyMap.ts`: `{ own: string; ownFile: string; builtIn: string; yaml: string; sayable: boolean; version: number }`.
  - `ontologyTextOf(brainDir: string, brainName: string): Promise<OntologyText>` (`own` is `''` when the brain has no module of its own).
  - `checkDraft(brainDir: string, brainName: string, text: string, state: MapState): Promise<{ problems: SentenceProblem[] } | { map: OntologyMap; stopFitting: number }>`: parses, builds the ontology with the draft in place of the own module, validates against the pages, returns the map for the draft and how many pages fit now and would not.
  - `saveOntologyText(dir: string, git: BrainGit, brainName: string, text: string, now: string): Promise<void>`; and `saveOntologyYaml(...)` with the same checks for a module that is not sayable. Throws an `Error` with a sentence for a person on: problems in the text, an uncommitted change to the module file, a proposal waiting, a new loader problem after writing (the file is put back). Writes `moduleYaml`, version + 1, and commits with the record `{ offered: [], unsure: [], failed: [], failedAt: null, backfill: false, acceptedAt: now }`.
  - `queueTagging(id: string, which: 'unfit' | 'all')` on the pass: `all` is `queueBackfill`; `unfit` first sets the record's `offered` to every wiki page that has no finding, then `queueBackfill`, so only the pages that do not fit are offered.
  - `OntologyKind` gains `sentences: string` (its block; for a proposed kind, rendered from the candidate) and `used: boolean`; `OntologyMap` gains `relations: { name: string; sentence: string; own: boolean }[]`, and loses `lines`, `hiddenCoreKinds`; `OntologyQuestion` loses `kinds` and `lines`. `ontologyMapOf` no longer filters unused built-in kinds (the list folds them by `used`).
  - Take back: `acceptToTakeBack` finds `accepted`, `edited` or `taken back`; an edited commit is the generation to undo, and its pages are those tagged after it.
  - Activity kind `ontology-edited`, label `edited the ontology`.

- [ ] **Step 1: Write failing tests** in `edit.test.ts` on a scaffolded brain with a few backdated pages (`last_updated` in the past):
  - `ontologyTextOf` of a fresh brain: `own` empty, `builtIn` starts with a kind's first line, `sayable` true.
  - `checkDraft` with a refused line returns its problem; with a draft that requires a field two pages lack, `stopFitting` is 2 and the map's kind has `missing: 2`.
  - `saveOntologyText` creates `ontology/<slug>.yaml`, commits `Brain: ontology edited`, sets `acceptedAt` to `now`, leaves `backfill` false; a second save bumps `version`.
  - Review Focus 3: with the module file changed and not committed, with `brain/ontology-proposal.json` present, and with a text that has a problem: each throws its sentence and the tree is unchanged (`git status --porcelain` empty apart from what was there).
  - Review Focus 4: saving `''` over an existing module keeps the file, with no types.
  - `takeBackOntology` after an edit and one apply commit restores the module and the tagged pages (in `takeBack.test.ts`).
  - Review Focus 5: `isPersonFree('Brain: ontology edited')` is false; `activity` maps it to `ontology-edited`.
  - `queueTagging(id, 'unfit')` enqueues one apply job whose input is exactly the pages with findings (in `pass.test.ts`).
  - `map.test.ts`: a kind carries its `sentences`; an unused built-in kind is present with `used: false`.
- [ ] **Step 2: Run** `npx vitest run src/main/brain/ontology src/main/brain/takeBack.test.ts src/main/brain/activity.test.ts`. Expected: FAIL on the new tests only.
- [ ] **Step 3: Implement.** `saveOntologyText` follows `acceptProposal`'s order (check, write, reload, put back on a new problem, commit with record) under `withBrainGit`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Ontology: read, check, save and tag the text`.

### Task 5: Channels

**Files:**
- Modify: `src/shared/ipc.ts`, `src/main/brain/brainHandlers.ts`, `src/main/brain/brainHandlers.test.ts`, `src/main/brain/brainTelemetry.ts`, `docs/telemetry.md`, the renderer's fake api used in tests

**Interfaces:**
- Produces:
  - `'brain:ontology:text': { args: [brainId: string]; result: OntologyText }`
  - `'brain:ontology:check': { args: [brainId: string, text: string]; result: { problems: SentenceProblem[] } | { map: OntologyMap; stopFitting: number } }`
  - `'brain:ontology:save': { args: [brainId: string, text: string, asYaml: boolean]; result: void }`
  - `'brain:ontology:tag': { args: [brainId: string, which: 'unfit' | 'all']; result: void }`
  - Telemetry `brain.ontology` actions `edited` (counts: kinds, relations) and `tagAsked` (which, pages); no names.

- [ ] **Step 1: Write failing handler tests:** each channel calls its function with the brain's directory; `save` and `tag` are refused with the existing sentence when this computer may not change the brain (same rule as `accept`); a failed `save` reason is hidden from telemetry (`privateOntologyErrors`).
- [ ] **Step 2: Run** `npx vitest run src/main/brain/brainHandlers.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the handlers beside `brain:ontology:accept` (line 1120).
- [ ] **Step 4: Run** it again, then `npm run typecheck`. Expected: PASS, clean.
- [ ] **Step 5: Commit** `Ontology: channels for the text`.

### Task 6: The sentence editor

**Files:**
- Create: `src/renderer/components/brain/ontology/SentenceEditor.tsx`, `SentenceEditor.test.tsx`

**Interfaces:**
- Produces: `SentenceEditor(props: { value: string; onChange?: (text: string) => void; readOnly?: boolean; problems: SentenceProblem[]; revealLine?: number; label: string; language?: 'plaintext' | 'yaml' })`. Monaco through `loadMonaco()` with the app's themes (`monacoTheme`), word wrap on, no minimap, line numbers on; problems as markers (`monaco.editor.setModelMarkers`, severity warning, message = hint) and listed under the editor as `Line n: hint` buttons that reveal the line. Until Monaco loads, and in tests, a `<textarea aria-label={label}>` with the same value and the same list.

- [ ] **Step 1: Write failing tests** (Monaco mocked as never resolving, as `MarkdownEditor.test.tsx` does): the textarea shows the value and reports changes; `readOnly` makes it read only; two problems render two `Line n: …` buttons; with a fake monaco (as `DiffView.test.tsx:78-135`) `setModelMarkers` is called with the two lines.
- [ ] **Step 2: Run** `npx vitest run src/renderer/components/brain/ontology/SentenceEditor.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it again. Expected: PASS.
- [ ] **Step 5: Commit** `Ontology: the sentence editor`.

### Task 7: The page

**Files:**
- Rewrite: `src/renderer/components/brain/ontology/BrainOntology.tsx`, `BrainOntology.test.tsx`
- Create: `src/renderer/components/brain/ontology/OntologySteps.tsx`, `OntologyKinds.tsx`, `OntologyMeaning.tsx`, `OntologyProposal.tsx`, `useOntologyText.ts`, `ontologyInfo.tsx` (the HelpTip texts)
- Modify: `src/renderer/test-helpers/ontologySample.ts`, `src/renderer/screens/BrainScreen.tsx` (+ test), `src/renderer/components/brain/BrainHealth.tsx` (+ test), `src/renderer/components/brain/brainActions.ts`, `src/renderer/styles/brain.css`, `docs/telemetry.md`

**Interfaces:**
- Consumes: Task 5's channels, Task 6's editor, `OntologyMap` as reshaped in Task 4, `useOntologyMap`, `useOntologyStatus`.
- Produces: `BrainOntology` keeps its props and gains `kind?: string` (the kind to open on). Health's `onOntology(kind?: string)` passes the kind of a page row's finding; `BrainScreen` hands it on.

Behaviour, each a test in `BrainOntology.test.tsx` (fake api, sample from `ontologySample.ts`):

- [ ] **Step 1: Write failing tests:**
  - Steps: three named steps always render; step 2 says `2 pages don't fit` or `All pages fit`; step 3 says `19 of 21 pages done`, `Waiting for the daily token cap`, or nothing to tag; each has a HelpTip (`what Describe does`, `what Check does`, `what Tag does and costs`).
  - Kinds: one list, used kinds first with tag `built in` / `yours` / `fact in a page` and count, an amber `n don't fit` when `missing > 0`; unused built-in kinds under a closed `Built in, not used here yet · n`; relations under a closed `Relations · n` as sentences. Choosing a kind sets `revealLine` to its block's first line (own or built-in tab as fits) and fills the right column.
  - Text: tabs `This brain's own` (editable) and `Built in` (read only). Typing calls `brain:ontology:check` after 400 ms of quiet; problems reach the editor; `Save` is disabled with problems or no change.
  - Right column `What Shellie makes of it`: for the chosen kind `In this brain now`, the count sentence, and rows from `inside` (page title, `fits` or the issue in words), each a button that calls `onOpenPage`; it shows the draft's result while the text is unsaved, with the line `As it would be after saving`.
  - Save: with `stopFitting: 3` it first shows `3 pages will stop fitting. Save anyway?` with Save and Cancel in place; then calls `brain:ontology:save`, reloads text and map, shows `Saved`. A thrown sentence is shown under the buttons.
  - Tag: after a save with pages that do not fit, step 3 offers `Tag pages` opening two choices `The 3 pages that don't fit` and `All 21 pages`, each with a HelpTip on what it reads; choosing calls `brain:ontology:tag`. Hidden where this computer does not keep the brain (`keptHere` false) with the words the tab uses today.
  - Show the file: a toggle shows the YAML read only; with `sayable: false` the page opens on the YAML, editable, with `Some of this file cannot be written as sentences yet, so it is edited as it is.`, and Save sends `asYaml: true`.
  - Proposal: with `map.proposal`, the header shows the sentence `Shellie read n pages and proposes these kinds`, Dismiss, Accept n and Propose again as today; each proposed kind is a block of its `sentences` under the own text with Keep / Drop (and `Same as …`), its examples in the right column when chosen; the own text is read only while a proposal waits, with `Accept or dismiss the proposal to edit`. Accept calls `brain:ontology:accept` with the decisions and the proposal id.
  - Questions row and its answers as today, above the text.
  - Opening with `kind="decision"` chooses that kind.
  - `BrainHealth.test.tsx`: a page row under "Doesn't fit the ontology" has `Open its kind` calling `onOntology` with the kind.
  - At a container width under 1100 px the right column renders below the text (class `brain-ontology--narrow` set from a `ResizeObserver` width; test by setting the width through the existing observer mock).
- [ ] **Step 2: Run** `npx vitest run src/renderer/components/brain/ontology src/renderer/components/brain/BrainHealth.test.tsx src/renderer/screens/BrainScreen.test.tsx`. Expected: FAIL on the new tests.
- [ ] **Step 3: Implement** to `Main.dc.html`: layout, wording and order from the mock; colours through tokens. New telemetry actions `ontology-edit-save`, `ontology-tag`, `ontology-show-file`, `ontology-kind` replace `ontology-look-inside`; update `brainActions.ts` and `docs/telemetry.md`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Ontology: the page`.

### Task 8: The map goes

**Files:**
- Delete: `src/renderer/components/brain/map/` (all four files), `src/renderer/components/brain/ontology/OntologyDetails.tsx`, `ontologyLayout.ts`, `ontologyLayout.test.ts`, `ontologyIcons.ts`, `ontologyIcons.test.ts`
- Modify: `src/renderer/styles/brain.css`, `src/renderer/styles/tokens.css`, `src/main/brain/ontology/map.ts` (drop `moduleLines` and what only cards used)

- [ ] **Step 1:** Move any word helper the page still uses (`relationWords`, `countWords`) into `ontologyInfo.tsx` or drop it in favour of `ontologySentences`; delete the files.
- [ ] **Step 2:** Remove `brain-system-*` rules and `--system-*` tokens nothing uses any more.
- [ ] **Step 3: Run** `git grep -n "MapCanvas\|ontologyLayout\|brain-system-\|--system-" -- src`. Expected: no output.
- [ ] **Step 4: Run** `npm run typecheck && npm run lint` and the full `npm test` (output to a file, read the tail). Expected: clean, all pass.
- [ ] **Step 5: Commit** `Ontology: the map goes`.

### Task 9: The real app, and the change note

**Files:**
- Create: `docs/changes/2026-12-16-brain-ontology-as-text.md`

- [ ] **Step 1:** Run the dev app on a scratch data folder (`SHELLIE_USER_DATA=<scratch> SHELLIE_TELEMETRY=0 npm start -- -- --remote-debugging-port=<own port> --use-mock-keychain`) with a sample brain of about 20 backdated pages and an own module; drive it over CDP.
- [ ] **Step 2:** See, at 1440 × 900 and 960 × 600, dark and light: the steps, the list, a kind chosen, a refused sentence with its hint, a draft that makes pages stop fitting, Save with the question, History's `edited the ontology`, Take back in Health, Show the file, a hand-written `brain/ontology-proposal.json` as text with Keep / Drop and Accept. Tagging with a stand-in agent on PATH (`Tag pages`, the pages that don't fit).
- [ ] **Step 3:** Fix what the check finds, each with a test first.
- [ ] **Step 4:** Write the change note: the spec, how it works, departures from the mocks, what was verified, what was never run for real, known gaps.
- [ ] **Step 5:** Full `npm test`, `npm run typecheck`, `npm run lint`. Expected: all pass. Commit `Ontology as text: app check and change note`.
