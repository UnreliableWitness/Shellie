# The ontology for working agents: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A task's agent and every bot that reads the brain are told the ontology exists and get a prepared list of the pages closest to their work and what is connected to them.

**Architecture:** The ontology validator already resolves every connection; it now also returns them as a graph. One pure function turns that graph and a set of starting pages into a short text. The task brief and the three bot folders call it through one never-throwing entry point.

**Tech Stack:** TypeScript, Vitest, oxfmt. Main process only; no renderer, no brain template change.

**Spec:** `docs/superpowers/specs/2026-12-15-brain-ontology-for-agents-design.md`

## Global Constraints

- No domain word in code: kinds, relation names and field names come from modules and pages only. Tests may use core names as data.
- No change to `src/main/brain/templates.ts`, the skills version, `SCHEMA.md` text or the core module.
- No renderer change, no new IPC channel, no new telemetry event.
- Making the list never fails or blocks a task setup or a bot run: `relatedFor` never throws; on any error it logs with `console.error('[brain] related pages not made', e)` and returns `{ text: '', pages: 0 }`.
- Brain text printed into the list is one plain line per value: use `pageTitle` and the same link-reducing as the index (`src/main/brain/indexPage.ts`); a value is cut at 120 characters with `clip` from `src/shared/text`.
- Checks before every commit: `npm run typecheck`, `npm run lint`, and the tests of the files touched. Format with oxfmt (`npm run format` if the repo has it, else `npx oxfmt` on the files).
- Commit trailers on every commit:
  `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` and
  `Claude-Session: https://claude.ai/code/session_0187XrpFnHBtcCY5GbeDwACR`
- Do not edit `CLAUDE.md`. The change note is Task 5's.

## Review Focus

1. A brain with no `ontology/` folder (skills from before v18): the brief still gets "Closest to this work" with plain page lines, and no "How the brain's pages connect" paragraph. Test in Task 2 and Task 3.
2. A module file that does not parse, or a page with broken front matter: the task setup and the bot run go on as today, without the list. Test in Task 2 (`relatedFor` on a brain with a broken module returns a list from the modules that load, or `''`, and never throws).
3. A page title, summary or record value holding a newline, a Markdown link or 5,000 characters: one line, cut. Test in Task 2.
4. A page that is the target of 40 connections: 8 are shown and the rest counted; the whole list stays within 80 lines. Test in Task 2.
5. `withoutContext(taskMd)` still removes everything Shellie added, so the Brain tab and a brain capture never read the list back as the task's own text. Test in Task 3.

---

### Task 1: The validator returns the graph

**Files:**
- Modify: `src/main/brain/ontology/validate.ts`
- Modify: `src/main/brain/ontology/map.ts` (`EMPTY_CHECK`) and any test helper that builds an `OntologyCheck` by hand
- Test: `src/main/brain/ontology/validate.test.ts`

**Interfaces:**
- Produces:

```ts
/** A page or a record, as the ontology addresses it. */
export type OntologyNode = {
  /** `wiki/x.md`, `wiki/x.md#id`, or `wiki/x.md#<list>[<index>]` for a record without an id. */
  address: string;
  /** The page it is (or is on). */
  page: string;
  type: string | null;
  record: boolean;
  /** The record's id, else `<list>[<index>]`; null for a page. */
  label: string | null;
  /** The front matter (page) or the list item (record). */
  data: Record<string, unknown>;
};
export type OntologyEdge = { relation: string; from: string; to: string };
// OntologyCheck gains:
nodes: Record<string, OntologyNode>;
edges: OntologyEdge[];
```

- [ ] **Step 1: Write the failing tests** in `validate.test.ts`, in a new `describe('graph')`:
  - a typed page `wiki/decision-a.md` with `about: wiki/component-x.md` gives the edge `{ relation: 'about', from: 'wiki/decision-a.md', to: 'wiki/component-x.md' }`, and both pages are in `nodes` with their types;
  - a record with id `r-1` in `risks` on `wiki/meeting-m.md` with `about: wiki/component-x.md` gives an edge from `wiki/meeting-m.md#r-1`; the node has `record: true`, `label: 'r-1'`, `page: 'wiki/meeting-m.md'`;
  - the same record without an id: the edge's `from` and the node's address are `wiki/meeting-m.md#risks[0]`;
  - a relation value naming a page that does not exist gives no edge (and still its issue);
  - a relation whose target is not allowed at that end gives no edge;
  - a relation to `text` (`ownedBy: architect`) gives no edge;
  - an untyped page is in `nodes` with `type: null`;
  - the same value written twice gives one edge;
  - two records with the same id on a page: `nodes` keeps the first.
- [ ] **Step 2: Run** `npx vitest run src/main/brain/ontology/validate.test.ts` — the new tests fail.
- [ ] **Step 3: Implement.** Fill `nodes` where instances are made (first one wins for an address) and push an edge at the place `targeted` is filled (same condition: target found, `to` end allowed, `fromOk`), de-duplicated. Return both. Give `EMPTY_CHECK` and hand-built checks `nodes: {}` and `edges: []`.
- [ ] **Step 4: Run** the ontology and health tests: `npx vitest run src/main/brain/ontology src/main/brain/health.test.ts src/main/brain/check.test.ts` — pass. Typecheck and lint.
- [ ] **Step 5: Commit** `Brain ontology: the check returns the pages' connections as a graph`.

---

### Task 2: The list of related pages

**Files:**
- Create: `src/main/brain/ontology/related.ts`
- Test: `src/main/brain/ontology/related.test.ts`
- Modify if needed: `src/main/brain/indexPage.ts` (export the one-line helper), `src/main/brain/browse.ts` (let `relevantPages` take `Pick<BrainPageRow, 'path' | 'title' | 'summary'>[]`)

**Interfaces:**
- Consumes: `OntologyCheck['nodes' | 'edges']` (Task 1), `WikiPage`, `pageTitle`, `pageSummary`, `taskWords`, `relevantPages`, `loadOntology`, `readPages`, `validateOntology`.
- Produces:

```ts
export const RELATED_LIMITS = { records: 6, connections: 8, also: 3, value: 120, lines: 80 };

/** The text for an agent: '' when there is nothing to say. Pure. */
export function relatedText(o: {
  /** The brain has at least one module. */
  modules: boolean;
  nodes: OntologyCheck['nodes'];
  edges: OntologyCheck['edges'];
  pages: WikiPage[];
  /** The starting pages, closest first (`wiki/x.md`). */
  starts: string[];
  /** Put before every brain path: '' or a path ending in '/'. */
  prefix: string;
}): string;

/** The text for work described by `texts`; never throws. `pages` is how many starting pages it lists. */
export function relatedFor(
  brainDir: string,
  texts: string[],
  prefix: string,
): Promise<{ text: string; pages: number }>;
```

**The text, exactly** (`P` is the prefix; a blank line between blocks; the text ends with one newline):

```
### How the brain's pages connect

Pages carry a kind and named connections in their front matter (the block between the `---` lines at the top). What each kind and connection means is in `Pontology/*.yaml`. A connection's value is a page's path; `#id` points at one record on that page. To find everything that bears on a page, search the front matter under `Pwiki/` for its path.

### Closest to this work

Found by the work's words, then by following the connections. Read `x → page` as "this page points at it" and `x ← page` as "that page points here". Only what the pages' front matter records is here: a missing connection does not mean there is none.

- Pwiki/component-billing.md (component): Billing. Takes payments and writes invoices.
  - risk r-2: text: "Rate limits of the payment provider are unknown", status: "open"
  - about ← Pwiki/decision-2026-11-04-invoice-run.md (decision): Invoices run nightly
    - also: supersedes → Pwiki/decision-2026-09-12-invoice-run.md
  - about ← Pwiki/meeting-2026-11-20-steerco.md#a-3 (action): text: "Ask the provider for limits", status: "open"
```

Rules:
- First block only when `modules`. Second block only when at least one of `starts` is a page that exists. Neither: `''`.
- Start line: `- P<path>[ (<type>)]: <title>[. <summary>]`; no summary part when the page has none (`pageSummary` gives `(no summary)`).
- Record line (records on the start page, in page order, at most `records`): `  - <type>[ <id>]: <values>`. The id only when the record has one (not the `<list>[<n>]` label). `<values>`: the item's entries in their own order, without `id`, whose value is a non-empty text or a list of texts, as `key: "<one line, cut at value>"` (`JSON.stringify` of the cut text; a list is joined with `, ` first), joined with `, `. A record with no such value prints `  - <type>[ <id>]`.
- Connection lines (at most `connections`): edges whose `from` is the start page's address, in edge order, as `  - <relation> → <end>`; then edges whose `to` is it, as `  - <relation> ← <end>`. An edge whose other end is on the start page itself is left out. `<end>` for a page: `P<path>[ (<type>)]: <title>`; for a record: `P<address>[ (<type>)]: <values>` (no colon part when it has no values).
- Also line, only under a connection whose other end is a page, only when that page has other edges: `    - also: <rel> → P<address>; <rel> ← P<address>`, its outgoing then incoming edges without the one to or from the start page, at most `also`, then `; … <n> more` when cut.
- Cut records: `  - … <n> more records on this page`. Cut connections: `  - … <n> more connections: search the front matter under \`Pwiki/\` for <path>` (the path without prefix).
- The list part (the `- ` lines of all starts together) is at most `lines` lines; when cut, the last line is `- … <n> more lines left out`.

`relatedFor`: `loadOntology` and `readPages` (a failing `loadOntology` counts as no modules and no edges, pages still read); starting pages are `relevantPages(rows, taskWords(texts))` over the pages' `pageTitle` and `pageSummary` (an empty summary where there is none); `modules` is `ontology.modules.length > 0`. `pages` in the result is the number of start lines printed.

- [ ] **Step 1: Write the failing tests** for `relatedText`:
  - the example above, character for character, with `prefix: ''` and with `prefix: 'brain/'` (every path and both `ontology/*.yaml` and `wiki/` carry it);
  - `modules: false` and one existing start: only the second block, plain page line;
  - `modules: true`, no start that exists: only the first block; `modules: false` and none: `''`;
  - a start page with no type, no records, no edges: its one line;
  - 9 records on the start page: 6 lines and `… 3 more records on this page`;
  - 40 incoming edges: 8 connection lines and `… 32 more connections: search the front matter under \`wiki/\` for wiki/component-x.md`;
  - five starts with 8 connections each and also lines: the list is 80 lines and ends with `- … <n> more lines left out`;
  - a title with a newline and a Markdown link, and a record value of 5,000 characters: one line each, the link reduced to its text, the value cut at 120;
  - a record on the start page that is `about` its own page: not listed as a connection;
  - a connected page with 5 other edges: `also:` with 3 and `; … 2 more`;
  - a record without an id: `  - risk: text: "…"` and, as a connection end, its `#risks[0]` address.
- [ ] **Step 2: Write the failing tests** for `relatedFor` on a temp brain folder (look at how `map.test.ts` or `health.test.ts` build one):
  - a brain with the core module file, three pages and a work text naming one of them: the text holds that page and its connection; `pages` is 1;
  - a brain with no `ontology/` folder: only "Closest to this work"; 
  - `ontology/own.yaml` that is not YAML: no throw; the result is a string;
  - a brain folder that does not exist: `{ text: '', pages: 0 }`;
  - words that match nothing and no module: `{ text: '', pages: 0 }`.
- [ ] **Step 3: Run** `npx vitest run src/main/brain/ontology/related.test.ts` — fail.
- [ ] **Step 4: Implement** `related.ts`.
- [ ] **Step 5: Run** the tests, typecheck, lint — pass.
- [ ] **Step 6: Commit** `Brain ontology: the pages closest to a piece of work and what is connected to them, as text`.

---

### Task 3: The task brief

**Files:**
- Modify: `src/main/brain/context.ts` (`contextSection`)
- Modify: `src/main/ipc/handlers.ts` (`brainContext`, about line 2436)
- Test: `src/main/brain/context.test.ts`, and the handlers test that covers the brain step of a task setup (find it with `grep -rn "context from" src/main`)

**Interfaces:**
- Consumes: `relatedFor(brainDir, texts, prefix)` (Task 2).
- Produces: `contextSection(brainName, brainPath, indexMd, related = '')`: `related` (the text of Task 2, or `''`) goes after the opening paragraph's blank line and before the index lines, followed by a blank line and the line `### Index`, only when `related` is not empty. With `''` the output is byte for byte what it is today.

`brainContext`: before `appendContext`, read `task.md` from the worktree; `texts` are the first 200 lines of `withoutContext(taskMd)` (the same text `brain:relevant` in `src/main/brain/brainHandlers.ts` uses; the work item's title and the task's name are in it); call `relatedFor(b.path, texts, prefix)` with the prefix `` `${b.path}/` ``, `b.path` as it is (the brief already prints `b.path` that way). When `pages > 0` the step's detail is `context from <name>, <n> related page(s)` (`plural` from `src/shared/text`); a refresh warning keeps its own detail.

- [ ] **Step 1: Write the failing tests:**
  - `contextSection` with a `related` text: it comes before the first index line, `### Index` is there, and `withoutContext(before + section)` is `before`;
  - `contextSection` without `related`: equal to the current output (keep the existing tests unchanged);
  - the setup's brain step on a brain with a page whose title holds a word of the task's work item title: `task.md` holds `### Closest to this work` and that page's path under the brain's folder, and the step's detail ends in `, 1 related page`;
  - the same with `relatedFor` finding nothing: `task.md` and the detail are as today.
- [ ] **Step 2: Run** them — fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run src/main/brain/context.test.ts` and the handlers test file touched; typecheck; lint.
- [ ] **Step 5: Commit** `Tasks: the brief names the brain pages closest to the work and what is connected to them`.

---

### Task 4: The bots

**Files:**
- Create: `src/main/bots/brainFolder.ts`, `src/main/bots/brainFolder.test.ts`
- Modify: `src/main/bots/prepare.ts`, `src/main/bots/pr/prepare.ts`, `src/main/bots/fix/prepare.ts` (each replaces its "copy index.md and wiki" lines)
- Modify: `src/main/bots/prompt.ts`, `src/main/bots/custom/prompt.ts`, `src/main/bots/keeper/prompt.ts`, `src/main/bots/pr/prompt.ts`, `src/main/bots/fix/prompt.ts`, and their callers that pass the folder's facts to the prompt
- Test: the test files beside each of those

**Interfaces:**
- Consumes: `relatedFor` (Task 2), `copyMarkdown` (`src/main/bots/prepare.ts`).
- Produces:

```ts
/** What of the brain a run folder holds beyond `index.md` and `wiki/`. */
export type BrainFiles = { ontology: boolean; related: boolean };

/**
 * Lays the brain in `dest` for a bot: `index.md`, `wiki/**.md`, `ontology/*.yaml`, and `related.md` (the pages
 * closest to the work described by `texts`). `prefix` is how the agent names `dest` from where it stands (`brain/`).
 */
export function placeBrain(o: {
  brainDir: string;
  dest: string;
  texts: string[];
  prefix: string;
}): Promise<BrainFiles>;

/** The prompt's line(s) about the brain, as one list item starting with `- `. */
export function brainReading(prefix: string, files: BrainFiles): string;
```

`placeBrain`: makes `dest`; copies as today; copies each `ontology/*.yaml` (`ontologyFiles`) into `dest/ontology/` (`ontology: true` when at least one was copied); writes `dest/related.md` as `# The brain pages closest to this work\n\n<text>` when `relatedFor(brainDir, texts, prefix).text` is not empty (`related: true`). A copy that fails is skipped as `index.md` is today.

`brainReading('brain/', files)`:
- neither: today's line, unchanged: ``- `brain/index.md` and `brain/wiki/`: what the team knows and decided. Start at the index.``
- `related`: ``- `brain/index.md` and `brain/wiki/`: what the team knows and decided. Start at `brain/related.md`: the pages closest to this work and what is connected to them. Then the index.``
- `ontology`: one more sentence at the end: `` The pages' front matter carries kinds and named connections; `brain/ontology/` says what each means.``
The CI fixer's line today has no "Start at the index." and uses its own prefix: pass its prefix; its line may gain that sentence.

Texts for the starting pages: work item bots, the first 200 lines of the `item.md` text they write; the pull request reviewer, the first 200 lines of its `pull-request.md` text; the CI fixer, its `build.md` text.

Each folder type (`RunFolder`, `PrFolder`, `FixFolder`) gains `brain: BrainFiles` (`{ ontology: false, related: false }` when the bot does not read the brain), and each prompt builder takes it and prints `brainReading(...)` where its brain line is. The Brain keeper's rule "Never touch frontmatter" stays.

- [ ] **Step 1: Write the failing tests:**
  - `placeBrain` on a temp brain with the core module and a matching page: `index.md`, the wiki page, `ontology/core.yaml` and `related.md` are in `dest`; the result is `{ ontology: true, related: true }`; `related.md` names the page as `brain/wiki/…`;
  - a brain without `ontology/` and with no matching page: `{ ontology: false, related: false }`, no `related.md`, no `ontology/` folder;
  - `brainReading` for the four combinations, as above;
  - `prepareRun`: the folder has `brain/ontology/core.yaml`; with `noBrain` it has neither and `brain` is all false;
  - `preparePr` and `prepareFix` with `reads` holding `brain`: the same files under their brain folder; without: none;
  - each prompt with `related` and `ontology` true holds `related.md` and `ontology/`; with both false it is what it is today (existing tests unchanged).
- [ ] **Step 2: Run** `npx vitest run src/main/bots` — the new ones fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run src/main/bots`, typecheck, lint — pass.
- [ ] **Step 5: Commit** `Bots: the run folder holds the brain's ontology and the pages closest to the work`.

---

### Task 5: Change note and whole run

**Files:**
- Create: `docs/changes/2026-12-15-brain-ontology-for-agents.md`

- [ ] **Step 1:** Write the note in the form of `docs/changes/2026-12-14-brain-ontology.md`: the spec it followed, how it works (the graph, the starting pages, the list, where a task and a bot get it), what was verified, what was not, known gaps (starting pages are found by words; no link from a page to a repository; nothing measured about agent quality). Leave a "Verified in the app" heading with the line `To be filled in by the app check.`
- [ ] **Step 2: Run** `npm test`, `npm run typecheck`, `npm run lint` — all pass. Report the counts.
- [ ] **Step 3: Commit** `Brain ontology for working agents: change note`.
