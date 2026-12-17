# Brain ontology Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A brain gets an explicit ontology (YAML modules of types, records, relations and rules) that the skills follow, Shellie validates, Shellie proposes by itself, and a person sees as a map.

**Architecture:** Pure code in `src/main/brain/ontology/` parses modules and validates pages; its result feeds the existing Health check and a new `brain:ontology:map` read that the Ontology tab draws with the System map's own rendering. A new `/ontology` skill (`propose`, `apply`) runs through the existing job runner; a scheduler pass starts it, and accepting a proposal is plain code that writes the module file.

**Tech Stack:** TypeScript, Zod, the `yaml` package, React, Vitest. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-14-brain-ontology-design.md`. Mock: `design/mockups/brain-ontology/` (`Main.dc.html` the tab, `Proposal.dc.html` the proposal). Build the approved mock, not a reinterpretation.

## Global Constraints

- No domain word in Shellie's code. Type, relation and field names appear only in `ontology/*.yaml`, in test fixtures and in the core module's template text.
- An existing brain that receives `ontology/core.yaml` shows no new finding and no page is changed.
- Ontology findings are report only and never in `TIDY_KINDS`.
- Nothing of a proposal reaches `wiki/` or `ontology/` before Accept.
- People are roles, as `SCHEMA.md` says: no `person` type; `raisedBy` and `ownedBy` hold text.
- Paths in front matter and findings are brain-relative with forward slashes (`wiki/x.md`); a record is addressed `wiki/x.md#<id>`.
- Shell, path and spawn logic stays behind `Platform`; jobs go through `BrainJobRunner`; every commit goes through `withBrainGit`.
- Windows is the release target: no test may depend on `/` as the native separator or on LF from disk.
- New telemetry events are listed in `docs/telemetry.md`, counts and kinds only (no type names, no page names).
- A screen that shows counts says what they are made of (the owner's information-icon rule): the legend line and the details bar do this, as in the mock.
- The change gets its own note `docs/changes/2026-12-14-brain-ontology.md`; `CLAUDE.md` is not edited.
- This branch is stacked on `UnreliableWitness/brain-system-map` (PR #524), whose `src/renderer/components/brain/system/` it reuses.
- For how a background pass, its job kind, its hooks and its Take back are wired, read `docs/changes/2026-12-10-brain-tidy.md`, `src/main/brain/tidy.ts` and `src/main/brain/tidyHooks.ts` first and follow that shape.

## Review Focus

1. A module file a person half-wrote (invalid YAML, a relation naming an unknown type): the brain still opens, the other modules still apply, the file is the one finding. Test in Task 1 and Task 3.
2. A page whose front matter has a record list that is not a list, or items that are not objects: reported once on the page, never a throw. Test in Task 3.
3. A brain with hundreds of pages and a module with `incoming`: the check stays linear in pages plus relation values (one index of targets), and Health does not slow. Test in Task 3 (2,000 generated pages under 200 ms).
4. A proposal accepted on one machine while another member dismisses it: after the merge there is either a module or none, never a module plus a waiting proposal for the same candidates. Test in Task 9.
5. A back-fill job that changes a page's prose, or touches a page outside its list: the job's output is refused and nothing is committed. Test in Task 8.

---

### Task 1: Module format and loading

**Files:**
- Create: `src/shared/brainOntology.ts`, `src/main/brain/ontology/modules.ts`
- Test: `src/main/brain/ontology/modules.test.ts`

**Interfaces:**
- Produces, in `src/shared/brainOntology.ts`:
  - `ModuleSchema` (Zod) for the spec's module shape: `module`, `version` (int ≥ 1), `types` (record of `{ kind: 'page'|'record', description, file?, list?, in?, fields?: Record<string,{required?: boolean, values?: string[]}>, required?: string[], incoming?: string[] }`), `relations` (record of `{ from: string[]|'page'|'record'|'any', to: string[]|'page'|'record'|'any'|'text', cardinality?: 'one'|'many' }`), `questions?: { text: string, rule: QuestionRule }[]`.
  - `QuestionRule = { type: string, missing: string } | { type: string, incoming: string }`.
  - `type OntologyType`, `type OntologyRelation` (each with `name` and `module` added), `type Ontology = { modules: {name: string, version: number, file: string}[], types: Record<string, OntologyType>, relations: Record<string, OntologyRelation>, questions: {text: string, rule: QuestionRule, module: string}[] }`.
  - `OWNED_KEYS = ['title','summary','sources','last_updated','confidence','verified','type']`.
- Produces, in `modules.ts`:
  - `loadOntology(brainDir: string): Promise<{ ontology: Ontology, problems: { file: string, detail: string }[] }>` reads every `ontology/*.yaml` (not subfolders), sorted by name.
  - `typeOfPage(o: Ontology, page: { path: string, type: string | null }): string | null`.
  - `filePattern(pattern: string): (wikiRel: string) => boolean` (`*` = any run without `/`; matched against the path under `wiki/` without `.md`).

- [ ] **Step 1: Write the failing tests** in `modules.test.ts` (temp folders, as `scaffold.test.ts` does):
  - `loads two modules into one ontology`: types and relations of both present, each with its `module`.
  - `a name defined in two modules is a problem on the later file and the first definition stays`.
  - `invalid YAML is a problem on that file and the other module still loads`.
  - `module name must equal the file name`: `ontology/a.yaml` holding `module: b` is a problem.
  - `a relation or "in" naming an unknown type is a problem on its file`; `page`, `record`, `any`, `text` are accepted words.
  - `a record type without list is a problem`; `a list key in OWNED_KEYS is a problem`.
  - `typeOfPage`: `type: x` wins when declared; else the longest matching `file` pattern (`meeting-*` vs `meeting-notes-*`); `account` matches only `wiki/account.md`, not `wiki/accounting.md`; `digests/*` matches `wiki/digests/2026-w46.md`; nothing matches gives null; `type:` naming no type gives null (the validator reports it).
  - `no ontology folder gives an empty ontology and no problem`.
- [ ] **Step 2: Run** `npx vitest run src/main/brain/ontology/modules.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** both files. Read with `readTextIfExists`; parse with `yaml` then `ModuleSchema.safeParse`; a problem's `detail` is one plain sentence.
- [ ] **Step 4: Run** the test file. Expected: PASS.
- [ ] **Step 5: Commit** `Brain ontology: module format and loading`.

### Task 2: Core module, schema text, templates v18

**Files:**
- Modify: `src/main/brain/templates.ts`, `src/main/brain/share/merge.ts` (`isSkillsPath`), `src/shared/brain.ts` (an `ontologyReady` helper beside `tidyReady`: templates ≥ 18)
- Test: `src/main/brain/templates.test.ts`, `src/main/brain/share/merge.test.ts`

**Interfaces:**
- Consumes: `ModuleSchema`.
- Produces: template file `ontology/core.yaml` (managed); `TEMPLATES_VERSION = 18`; `ontologyReady(brain)`.

- [ ] **Step 1: Write the failing tests**
  - `core.yaml parses as a module named core, version 1`.
  - `core declares exactly the page types account, subject, scope, component, decision, meeting, lesson, glossary, digest` with `file` patterns `account`, `subject-*`, `scope-*`, `component-*`, `decision-*`, `meeting-*`, `lesson-*`, `glossary`, `digests/*`.
  - `core declares the record types action, risk, question, request` with lists `actions`, `risks`, `questions`, `requests`, each with `text` required and the `status` values of the spec, no `in`, no `required` beyond `text`.
  - `core declares decidedIn (decision → meeting, one), about (any → page, many), supersedes (decision → decision, many), raisedBy and ownedBy (record → text, one)`.
  - `SCHEMA.md has an "## Ontology" section and its "Page types" section points to ontology/core.yaml`.
  - `the Claude settings deny Edit, Write, MultiEdit and NotebookEdit of ontology/core.yaml`, and `brainOpencodePermission()` denies the same file.
  - merge: `a clash on ontology/core.yaml is resolved like SCHEMA.md` (skills winner); `a clash on ontology/other.yaml takes theirs`.
- [ ] **Step 2: Run** both test files. Expected: FAIL.
- [ ] **Step 3: Implement.** The `## Ontology` section of `SCHEMA.md` carries the spec's "What the skills do" rules, in the schema's voice, plus one worked front matter example (the spec's steering-committee page). In the skills: `/capture`, `/sync`, `/settle`, `/tidy`, `/lessons`, `/pictures` get one step "Read every `ontology/*.yaml` and follow the schema's Ontology section"; `/tidy` also gets "never change a page to satisfy the ontology"; `/ask` gets "for a question about how things relate, read the modules and Grep front matter under `wiki/`". Descriptions of the core types are the sentences `SCHEMA.md` has today; remove them from "Page types", keep the file-naming rule.
- [ ] **Step 4: Run** `npx vitest run src/main/brain/templates.test.ts src/main/brain/share/merge.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `Brain ontology: core module and schema, templates v18`.

### Task 3: The validator

**Files:**
- Modify: `src/main/brain/pages.ts` (`WikiPage` gains `data: Record<string, unknown> | null`, the parsed front matter; `type: string | null`)
- Create: `src/main/brain/ontology/validate.ts`
- Test: `src/main/brain/ontology/validate.test.ts`, `src/main/brain/pages.test.ts`

**Interfaces:**
- Consumes: `Ontology`, `typeOfPage`, `WikiPage`.
- Produces:
  ```ts
  export type OntologyIssue = { page: string; record: string | null; detail: string };
  export type TypeCount = { type: string; count: number; pages: string[]; missing: number;
    /** page path -> { count, missing } of this type on that page */ byPage: Record<string, { count: number; missing: number }> };
  export type OntologyCheck = { issues: OntologyIssue[]; counts: Record<string, TypeCount>;
    /** rule answers keyed by JSON.stringify(rule) */ answers: Record<string, { total: number; failing: string[] }> };
  export function validateOntology(o: Ontology, problems: { file: string; detail: string }[], pages: WikiPage[]): OntologyCheck;
  ```
  `record` is the record's `id`, else `<list>[<index>]`. `failing` holds instance addresses (`wiki/x.md` or `wiki/x.md#id`).

- [ ] **Step 1: Write the failing tests**, one per row of the spec's validation table, each asserting the issue's `page`, `record` and that `detail` names the field, relation or type involved:
  module problem reported on the module file; `type:` naming no type; missing required field; missing required relation; value outside `values`; relation target that does not exist; target of a type the relation does not allow; two values for `one`; relation on a page whose type is not in `from`; record list on a page type not in `in`; the same on an untyped page (reported); record id used twice; `incoming` instance nothing points at; record list that is a string, and a list item that is a string (one issue, no throw); a relation to a record `wiki/x.md#id` resolves, and `#unknown` is "does not exist".
  And: `a page with no type and no declared keys has no issue`; `an undeclared front matter key is ignored`; `counts`: a page type counts pages, a record type counts items and lists its pages, `missing` counts instances with at least one issue; `answers` for `{type, missing}` and `{type, incoming}` rules of `o.questions`; `the core module over the existing-style fixture pages gives no issue` (fixture: the page shapes in `src/main/brain/check.test.ts`); `2,000 generated pages with an incoming rule validate in under 200 ms`.
- [ ] **Step 2: Run** `npx vitest run src/main/brain/ontology/validate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** One pass builds instances (address → type), a second checks them; `incoming` uses a set of targeted addresses per relation.
- [ ] **Step 4: Run** the two test files. Expected: PASS.
- [ ] **Step 5: Commit** `Brain ontology: validator`.

### Task 4: Findings on Health

**Files:**
- Modify: `src/shared/brain.ts` (`BrainFindingSchema.kind` gains `'ontology'`; `BrainHealth` gains `ontology: BrainFinding[]`), `src/main/brain/check.ts`, `src/main/brain/health.ts`, `src/renderer/components/brain/findingWords.ts`, `src/renderer/components/brain/BrainHealth.tsx`
- Test: `src/main/brain/check.test.ts`, `src/main/brain/health.test.ts`, `src/renderer/components/brain/BrainHealth.test.tsx`, `src/renderer/components/brain/findingWords.test.ts`

**Interfaces:**
- Consumes: `loadOntology`, `validateOntology`.
- Produces: `checkBrain` input gains optional `ontology?: OntologyCheck`; each issue becomes a finding `{ kind: 'ontology', page, detail, at }` (detail prefixed with the record when there is one). `brainHealth` returns them in `ontology`, not in `findings`.

- [ ] **Step 1: Write the failing tests**: `checkBrain` returns one `ontology` finding per issue; `brainHealth().findings` holds none of kind `ontology` and `brainHealth().ontology` holds them; `TIDY_KINDS.has('ontology')` is false and `sortFindings` leaves them out; Health renders a section headed `Doesn't fit the ontology · 3` with one row per page and its details under it, a click on the row opens the page, and no section when there are none; a brain below templates 18 renders no section.
- [ ] **Step 2: Run** the four test files. Expected: FAIL.
- [ ] **Step 3: Implement.** `ownFindings` and `brainHealth` load the ontology beside `readPages`; a load that throws counts as no ontology.
- [ ] **Step 4: Run** the four test files, then `npm run typecheck`. Expected: PASS, no errors.
- [ ] **Step 5: Commit** `Brain ontology: findings on Health`.

### Task 5: The map's data

**Files:**
- Create: `src/shared/brainOntologyMap.ts`, `src/main/brain/ontology/map.ts`
- Modify: `src/shared/ipc.ts`, `src/main/brain/brainHandlers.ts`, `src/preload.ts` if channels are listed there
- Test: `src/main/brain/ontology/map.test.ts`, `src/main/brain/brainHandlers.test.ts`

**Interfaces:**
- Consumes: `Ontology`, `OntologyCheck`, `OntologyProposal` (Task 7; until then `null`).
- Produces:
  ```ts
  export type OntologyKind = { name: string; kind: 'page' | 'record'; module: string; own: boolean; proposed: boolean;
    description: string; count: number; pages: number; missing: number;
    inside: { page: string; title: string; count: number; missing: number }[];
    issues: string[]; /** up to 3 */ examples: { page: string; text: string }[]; sameAs: string | null };
  export type OntologyLine = { name: string; from: string; to: string; proposed: boolean };
  export type OntologyQuestion = { text: string; kinds: string[]; lines: string[]; total: number; failing: number };
  export type OntologyMap = { kinds: OntologyKind[]; lines: OntologyLine[]; questions: OntologyQuestion[];
    proposal: { at: string; pagesRead: number } | null; hiddenCoreKinds: string[] };
  export function buildOntologyMap(o: Ontology, check: OntologyCheck, pages: WikiPage[], proposal: OntologyProposal | null): OntologyMap;
  ```
  IPC `'brain:ontology:map': { args: [brainId: string]; result: OntologyMap }`.
- A relation with a wildcard or several types in `from` or `to` gives a line only between kinds that have at least one instance using it (so `about` is not drawn from everything to everything); `to: text` gives no line. Core page kinds with no instance and no line go to `hiddenCoreKinds`.

- [ ] **Step 1: Write the failing tests**: kinds carry counts from the check; `own` is true for every module but `core`; a wildcard relation yields only used lines; `hiddenCoreKinds` holds empty core kinds; a question lists the kinds and lines of its rule with `total` and `failing`; proposal candidates appear with `proposed: true` and their examples; the handler returns the map for a brain and an empty map for a brain without `ontology/`.
- [ ] **Step 2: Run** `npx vitest run src/main/brain/ontology/map.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `buildOntologyMap` (pure) and the handler.
- [ ] **Step 4: Run** both test files. Expected: PASS.
- [ ] **Step 5: Commit** `Brain ontology: map data`.

### Task 6: The Ontology tab

**Files:**
- Create: `src/renderer/components/brain/map/MapCanvas.tsx` (moved out of `system/BrainSystem.tsx`), `src/renderer/components/brain/ontology/BrainOntology.tsx`, `ontologyLayout.ts`, `OntologyDetails.tsx`, `useOntologyMap.ts`, `ontologyIcons.ts`
- Modify: `src/renderer/components/brain/system/BrainSystem.tsx` (renders through `MapCanvas`), `src/renderer/components/brain/useBrainNav.ts` and the Brain's tab list (an `ontology` view after `system`), `src/renderer/telemetry` screen name `brain.ontology`, `docs/telemetry.md`
- Test: `src/renderer/components/brain/ontology/ontologyLayout.test.ts`, `BrainOntology.test.tsx`, existing `system/BrainSystem.test.tsx` unchanged and green

**Interfaces:**
- Consumes: `OntologyMap`, `MapLayout`/`MapCard`/`MapFrame`/`MapArrow` from `system/systemLayout.ts`.
- Produces: `MapCanvas({ layout, selected, onPick, onOpen, legend }: …)`: the cards, frames, arrows, labels and legend line that `BrainSystem` draws today, with no knowledge of Azure. `layoutOntology(map: OntologyMap, level: { inside: string | null }, selected: string | null, question: number | null, decisions: Record<string,'keep'|'drop'|'same'>): MapLayout`.

- [ ] **Step 1: Extract `MapCanvas`** from `BrainSystem.tsx` without changing what it renders. Run `npx vitest run src/renderer/components/brain/system`. Expected: PASS with no test edited.
- [ ] **Step 2: Write the failing tests**
  - layout: three frames in the mock's order with the mock's labels (`PAGES · CORE, IN EVERY BRAIN`, `FACTS INSIDE PAGES · CORE`, `THIS BRAIN'S OWN · <MODULE>`); no third frame when the brain has no own module and no proposal; a kind's card says `8 pages` or `23 on 3 pages` and `3 missing` in the warning colour; arrows run in lanes and no arrow segment crosses a card (assert against card boxes, as `systemLayout.test.ts` does); a selected kind's arrows are lit and labelled; a chosen question lights its kinds and lines and fades the rest; inside a kind, one card per page of `inside`, four to a row.
  - tab: the questions row renders one button per question and the answer text `15 of 23 …` when chosen; a second click on a selected kind with `inside` goes inside, the trail shows `Ontology ›`, "Back one level" returns; a page card shows "Open in the brain" and opens it; the details bar shows the module file (`ontology/core.yaml`), the relations in words and `Missing: …` in the warning colour or `Everything of this kind fits.`; hidden core kinds are named in the first frame's label; a brain below templates 18 shows "Update skills to get the ontology" instead of a map.
- [ ] **Step 3: Run** the two new test files. Expected: FAIL.
- [ ] **Step 4: Implement** from `design/mockups/brain-ontology/Main.dc.html`: positions, sizes, copy and the legend come from the mock; colours from `tokens.css` (add tokens there, as the System map did), icons in `ontologyIcons.ts` keyed by family (page, record, own) with the mock's per-kind icons for the core kinds and the family's icon for any other.
- [ ] **Step 5: Run** `npx vitest run src/renderer/components/brain`, `npm run typecheck`, `npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** `Brain ontology: the Ontology tab`.

### Task 7: The `/ontology` skill and the proposal file

**Files:**
- Modify: `src/main/brain/templates.ts` (skill `ontology`, its OpenCode command, deny rules), `src/shared/brain.ts` (`BRAIN_JOB_KINDS` gains `'ontology'`), `src/shared/brainOntology.ts`
- Create: `src/main/brain/ontology/proposal.ts`
- Test: `src/main/brain/templates.test.ts`, `src/main/brain/ontology/proposal.test.ts`

**Interfaces:**
- Produces, in `brainOntology.ts`:
  ```ts
  export const OntologyProposalSchema = z.object({ format: z.literal(1), at: z.string(), pagesRead: z.number().int(),
    questions: z.array(z.object({ text: z.string(), rule: QuestionRuleSchema.nullable() })),
    candidates: z.array(z.object({ name, kind, description, list?, in?, fields?, required?, incoming?,
      count: z.number().int(), pages: z.array(z.string()), examples: z.array(z.object({ page, text })).max(3), sameAs: z.string().nullable() })),
    relations: z.array(z.object({ name, from: z.array(z.string()), to: z.union([z.array(z.string()), z.literal('text')]), cardinality, count })) });
  export const OntologyRecordSchema /* brain/ontology.json */ = z.object({ format: z.literal(1),
    lastProposalAt: z.string().nullable(), pagesAtLastProposal: z.number().int(), dismissedAt: z.string().nullable(),
    offered: z.array(z.string()), unsure: z.array(z.object({ page: z.string(), reason: z.string() })) });
  ```
- Produces, in `proposal.ts`: `readProposal(dir)`, `readRecord(dir)`, `writeRecord(dir, r)`, `moduleFromProposal(p: OntologyProposal, decisions: Record<string,'keep'|'drop'|'same'>, name: string, existing: Module | null): Module` (kept candidates become types; a relation is kept when every named end is a kept candidate or an existing type; questions with a rule whose type was kept become `questions`; `version` is `existing.version + 1` or 1), `moduleYaml(m: Module): string`.
- The skill: `/ontology propose [questions as a JSON array]` writes only `brain/ontology-proposal.json`; `/ontology apply <JSON array of page paths>` edits only front matter of the listed pages and ends its output with a line `UNSURE: <JSON array of {page, reason}>`.

- [ ] **Step 1: Write the failing tests**: the skill template exists for Claude Code and OpenCode and names both arguments; its text carries the spec's rules (only what recurs, a dozen solid kinds, nothing already declared, with questions only what they need, examples quoted from pages, `apply` changes no prose and guesses nothing); `brain/ontology.json` is denied to agents; `readProposal` returns null for a missing or invalid file; `moduleFromProposal` drops `drop` and `same` candidates and every relation that names one; extends an existing module without removing its types; `moduleYaml` output parses back with `ModuleSchema` to the same module.
- [ ] **Step 2: Run** both test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both test files. Expected: PASS.
- [ ] **Step 5: Commit** `Brain ontology: the /ontology skill and the proposal file`.

### Task 8: Running propose and apply

**Files:**
- Create: `src/main/brain/ontology/hooks.ts`, `src/main/brain/ontology/pass.ts`
- Modify: `src/main/brain/jobs.ts`, `src/main/brain/scheduler.ts`, `src/shared/brain.ts` (`BrainOptionsSchema.proposeOntology: z.boolean().default(true)`), `src/main/brain/brainCommits.ts`, the Settings brain switches (label `Propose an ontology`), wherever `tidyPass` is constructed
- Test: `src/main/brain/ontology/pass.test.ts`, `hooks.test.ts`, `src/main/brain/scheduler.test.ts`, `src/main/brain/jobs.test.ts`

**Interfaces:**
- Consumes: `readRecord`, `writeRecord`, `readProposal`, `ontologyReady`, `loadOntology`, the keeper check the tidy pass uses.
- Produces: `shouldPropose(input: { pages: number; changedSince: number; hasOwnModule: boolean; proposalWaiting: boolean; record: OntologyRecord | null; option: boolean; ready: boolean; keeper: boolean }): boolean` with the spec's numbers (`FIRST_AT = 20` pages, `AGAIN_AFTER = 15` pages created or changed by jobs since `lastProposalAt` or `dismissedAt`); scheduler deps `ontologyPass(id)` and `ontologyPassRunning(id)`; job `{ kind: 'ontology', target: 'propose' | 'apply', source: null, input }`; commit subjects `Brain: ontology proposal`, `Brain: ontology apply (<n> pages)`; `APPLY_BATCH = 15` pages.

- [ ] **Step 1: Write the failing tests**
  - `shouldPropose`: false under 20 pages; true at 20 with no module; false with a proposal waiting; false when the option is off, the templates are old, or this is not the keeper; with a module, false until 15 pages changed since the last proposal, then true; after a dismissal the same 15.
  - hooks, propose: the job's commit contains only `brain/ontology-proposal.json` and `brain/ontology.json`; a run that wrote anything under `wiki/` or `ontology/` is refused and nothing is committed; a proposal with no candidate and no relation is removed and nothing is shown.
  - hooks, apply (Review Focus 5): a run that changed a listed page's body (text after the front matter differs) is refused; a run that touched a page outside its list is refused; a good run is committed, its pages added to `offered`, its `UNSURE` entries stored.
  - scheduler: the pass is asked once per brain per tick and not while one runs, as for tidy.
  - back-fill queueing: after an accept (Task 9 calls `queueBackfill(brainId)`), pages not in `offered` are queued in batches of 15 until none is left.
- [ ] **Step 2: Run** the four test files. Expected: FAIL.
- [ ] **Step 3: Implement**, following the tidy pass's wiring; "changed by jobs" is counted from `git log` subjects starting with `Brain:` over `wiki/`, through `GitClient`.
- [ ] **Step 4: Run** the four test files. Expected: PASS.
- [ ] **Step 5: Commit** `Brain ontology: Shellie proposes and back-fills by itself`.

### Task 9: Accept, dismiss, propose again, take back, sharing

**Files:**
- Create: `src/main/brain/ontology/accept.ts`
- Modify: `src/shared/ipc.ts`, `src/main/brain/brainHandlers.ts`, `src/main/brain/share/merge.ts`, `src/main/brain/takeBack.ts`, `src/main/brain/brainTelemetry.ts`, `docs/telemetry.md`
- Test: `src/main/brain/ontology/accept.test.ts`, `src/main/brain/share/merge.test.ts`, `src/main/brain/takeBack.test.ts`

**Interfaces:**
- Consumes: `moduleFromProposal`, `moduleYaml`, `loadOntology`, `queueBackfill`.
- Produces: IPC `'brain:ontology:accept': { args: [brainId, decisions: Record<string,'keep'|'drop'|'same'>]; result: void }`, `'brain:ontology:dismiss': { args: [brainId]; result: void }`, `'brain:ontology:proposeAgain': { args: [brainId, questions: string[]]; result: void }`, `'brain:ontology:takeBack': { args: [brainId]; result: void }`. `acceptProposal(dir, git, brainName, decisions, now)` writes `ontology/<slug of brain name>.yaml`, removes the proposal file, resets `offered` and `unsure`, commits `Brain: ontology accepted` and returns the module. Telemetry `brain.ontology` with `action` (`proposed`, `accepted`, `dismissed`, `takenBack`, `applied`) and counts `kept`, `dropped`, `pages`.

- [ ] **Step 1: Write the failing tests**: accept with nothing kept is refused; accept writes a module that `loadOntology` reads without a problem, removes the proposal and commits exactly the module, the proposal's removal and the record; a second accept extends the module and raises `version`; dismiss removes the proposal and stamps `dismissedAt`; take back reverts the accept commit and every `Brain: ontology apply` commit after it with one commit `Brain: ontology taken back`, and is refused when a later non-ontology commit changed the same pages (as tidy's take back is); merge (Review Focus 4): one side accepted and the other dismissed gives the module and no proposal file; both sides hold a proposal gives theirs; `brain/ontology.json` merges `offered` as a union.
- [ ] **Step 2: Run** the three test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the three test files. Expected: PASS.
- [ ] **Step 5: Commit** `Brain ontology: accept, dismiss, take back, merge rules`.

### Task 10: The proposal on the map

**Files:**
- Modify: `src/renderer/components/brain/ontology/BrainOntology.tsx`, `ontologyLayout.ts`, `OntologyDetails.tsx`, the Brain navigation's mark for waiting work, `BrainHealth.tsx` (the unsure pages listed in the ontology section, and "Take back" on the last accept)
- Test: `BrainOntology.test.tsx`, `ontologyLayout.test.ts`, `BrainHealth.test.tsx`

**Interfaces:**
- Consumes: `OntologyMap.proposal`, the four IPC calls of Task 9.

- [ ] **Step 1: Write the failing tests** from `design/mockups/brain-ontology/Proposal.dc.html`: with a proposal, the line `Shellie read 21 pages and proposes 3 kinds of its own for this brain.` and `Nothing changes until you accept.` replace the questions row; proposed kinds are dashed cards in a dashed frame labelled `PROPOSED FOR THIS BRAIN`, their line `about 23 found`; the details bar shows `Shellie found: …` with the examples and the buttons `Keep`, `Drop`, `Same as <sameAs>` (the third only when `sameAs` is set); Drop fades the card and its arrows and the header's button reads `Accept 2`; Accept is disabled at 0; Accept calls `brain:ontology:accept` with the decisions, Dismiss calls dismiss; an "Questions this brain should answer" editor (one per line) with `Propose again` calls `brain:ontology:proposeAgain`; while a propose or apply job runs the tab shows the Brain's usual busy bar with `Reading the pages…` or `Tagging pages, 30 of 120`; the navigation marks the Ontology tab when a proposal waits; Health lists unsure pages with their reason.
- [ ] **Step 2: Run** the three test files. Expected: FAIL.
- [ ] **Step 3: Implement.** Decisions are local state until Accept.
- [ ] **Step 4: Run** `npx vitest run src/renderer/components/brain`, `npm run typecheck`, `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `Brain ontology: review a proposal on the map`.

### Task 11: The real app, the change note

**Files:**
- Create: `docs/changes/2026-12-14-brain-ontology.md`
- Modify: `design/README.md` (the canvas link and the two screens)

- [ ] **Step 1: Run** `npm test`, `npm run typecheck`, `npm run lint`. Expected: all green (on a loaded Mac the full `npm test` can time out; then run it in parts and say so in the note).
- [ ] **Step 2: Drive a dev app** on a fresh data folder with its own CDP port (`SHELLIE_USER_DATA=<scratch> npm start -- -- --remote-debugging-port=<own port> --use-mock-keychain`; recipes in `docs/changes/2026-12-14-brain-system-map.md` and `2026-12-10-brain-tidy.md`) on a brain made from the six sample sources of the spec's session, or any brain of 20 pages. See, with the real agent: the proposal arriving by itself; the tab at 1440 × 900 and at 960 × 600; Keep, Drop and Accept; the back-fill commits and the unsure list; a `/capture` of a new source writing `type:`, a relation and records; `/ask` answering a structural question; Take back. Screenshot each.
- [ ] **Step 3: Write the change note**: the spec it followed, how it works, what was verified in Step 2 and what was not (Windows, a shared brain with two machines, OpenCode), known gaps (the spec's Known limits).
- [ ] **Step 4: Commit** `Brain ontology: change note`.
