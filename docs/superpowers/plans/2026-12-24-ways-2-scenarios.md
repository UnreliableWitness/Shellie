# Ways as scenarios with steps. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A way of working becomes a scenario with ordered steps, each with what it needs, learned from what really
ran in a task's sessions, looked at by a person before it enters the brain, and given to agents in full.

**Architecture:** Reworks what branch `ways-observe-offer` already holds (unreleased). The `ways` job keeps its shape
(no tools, a digest in, JSON out, Shellie checks and writes); the digest gets numbered lines so each step can name its
backing; every new way and every change of steps is staged in the queue file for a person's look, also from Finish;
only a plain sighting of a known way is committed by itself.

**Tech Stack:** as the first plan (Electron main, TypeScript, zod, React, Vitest, oxfmt).

**Spec:** `docs/superpowers/specs/2026-12-24-ways-as-scenarios-design.md`, which changes
`docs/superpowers/specs/2026-12-24-how-we-work-design.md`. The first plan,
`docs/superpowers/plans/2026-12-24-ways-1-observe-and-offer.md`, and its change note
`docs/changes/2026-12-24-ways-observe-and-offer.md` describe what is built.

## Global Constraints

- Everything in the first plan's Global Constraints holds unless a line here changes it.
- Nothing was released: no migration, no reading of the old one-line shape, skills stay at version **23**
  (`TEMPLATES_VERSION`, `WAYS_TEMPLATES`). Remove the old shape; do not keep both.
- Limits, in `WAY_LIMITS` (`src/shared/ways.ts`): `learned: 3`, `full: 3`, `named: 5`, `steps: 8`, `when: 200`,
  `step: 200`, `needs: 300`, `ends: 200`, `title: 80`, `quoteMin: 12`. `do` and `given` go.
- States: `trying`, `pinned`, `removed`. `new` goes: `wayState(set) = set ?? 'trying'`.
- A step: `WayStep = { do: string; needs: string; outside: boolean }` (`needs` may be `''`).
- A way's page keeps `type: shellieWay`; front matter gains `ends` (omitted when empty). The text is
  `stepsText(steps)`: one line `N. <do>` per step, ` *(reaches another system)*` at its end when `outside`, and, when it
  has needs, a next line `   Needs: <needs>`. `stepsOf(text)` reads it back; text it cannot read as steps is one step
  holding the text on one line, clipped to `WAY_LIMITS.step`.
- Nothing with words of its own enters the brain without a person's look: a new way and a change of steps are staged;
  a sighting of a known page with no change is committed by itself (`WAYS_LEARNED_MESSAGE`).
- The person's quote is never stored, as before. Session text never reaches a log, telemetry, a commit or a test
  fixture taken from a real session.
- Backticks: between backticks in `needs` stands a command, path or address. Where text goes to OpenCode as a command
  argument the existing `asPlainWords` still applies; compare with `comparable`.
- Words on screen: "Ways of working", "Needs", "Ends well when", "Reaches another system", "Worth trying", "Pinned",
  "Removed", "New", "Proposed changes". No "scenario" on screen: a way is still called a way.
- The change gets its own note: `docs/changes/2026-12-24-ways-as-scenarios.md`. The first note stays, with one line at
  its top pointing to the new one for what changed before release.
- Commit with `git commit --only … -- <paths>`; format only your own files with `npx oxfmt <files>`.

## Review Focus

1. **A step the agent only talked about.** Expected: it is not in the way; a way left without steps is dropped. Test
   in Task 3.
2. **A real id inside a command** (`curl …/invoices/48213`). Expected: the way may hold `…/invoices/{id}`; a `needs`
   holding a fragment that matches no backing line loses its needs. A fragment equal to the line with the real id is
   allowed by the check (it ran), which is why the look exists; the skill asks for placeholders. Test in Task 3.
3. **Finish learns a new way on a shared brain.** Expected: nothing is committed or synced for it until the person
   ticks it; the sighting of a way already in the brain is committed at once. Test in Task 4.
4. **A way whose page a colleague changed or removed while a proposed change waits.** Expected: removed → the proposal
   is dropped on accept; changed → the form shows the page as it is now beside the proposal. Tests in Tasks 4 and 6.
5. **A hand-edited page Shellie cannot read as steps.** Expected: shown and given as one step, never dropped, never
   rewritten until a person saves it. Test in Task 1.

---

### Task 1: The model and the page

**Files:**
- Modify: `src/shared/ways.ts`, `src/shared/ways.test.ts`, `src/main/brain/ways/store.ts`, `store.test.ts`,
  `src/main/brain/templates.ts` (`SHELLIE_WAYS_MODULE` only), and every caller the type change breaks (make them
  compile with the smallest change; later tasks own their behaviour).

**Interfaces — produces:**
```ts
export type WayStep = { do: string; needs: string; outside: boolean };
export const WayStepSchema: z.ZodType<WayStep>;
export type WayState = 'trying' | 'pinned' | 'removed';
export const wayState: (set: 'pinned' | 'removed' | null) => WayState;
export const stepsText: (steps: readonly WayStep[]) => string;
export const stepsOf: (text: string) => WayStep[];
export const sameSteps: (a: readonly WayStep[], b: readonly WayStep[]) => boolean; // case, spacing, end marks ignored
export type WayRow = { page; title; when; steps: WayStep[]; ends: string; state; setByPerson; seenIn };
// store.ts
wayPageText(w: { title; when; steps: WayStep[]; ends: string; today; set?; setBy? }): string
saveWay(git, dir, page, w: { when: string; steps: WayStep[]; ends: string }, today): Promise<void>
```

- [ ] Tests first: `stepsOf(stepsText(x))` gives `x` for steps with and without needs and the outside mark; a step's
  text holding a line break or a leading `3.` is put on one line and read back as one step; `stepsOf('free words\nmore')`
  is one step; more than 8 steps are cut to 8 on write; `wayState(null) === 'trying'`; `readWays` gives `steps` and
  `ends`; a saved way keeps `setBy: person`.
- [ ] Implement. `saveWay` refuses a way with no step that has words. Clip each field to its limit, strip hidden
  characters (`withoutHidden`).
- [ ] In `SHELLIE_WAYS_MODULE` remove the `file: way-*` line of the type (a brain's own untyped `way-*.md` page must
  not get the kind); the description becomes "How a kind of work went well here: when it applies, the steps in
  order, and what each needs." Test: `typeOfPage` of an untyped `wiki/way-of-working.md` is not `shellieWay`.
- [ ] `npx vitest run src/shared src/main/brain/ways src/main/brain/ontology`, `npm run typecheck`. Commit.

### Task 2: The digest names its lines and shows more of what ran

**Files:** `src/main/sessions/workDigest.ts` (+ test), `src/main/budget/openCode.ts` (`sessionWork`, + test),
`src/main/brain/ways/workTurns.ts`.

**Interfaces — produces:**
```ts
/** `Bash: <command>`; `WebFetch: <address without query and fragment>`; a read or search inside `cwd`:
 *  `Read: <path relative to cwd>`; anything else, a connected server's tool included: its name alone. */
export const ranText: (tool: string, input: unknown, cwd: string | null) => string;
export type DigestLine = { n: number; who: WorkTurn['who']; text: string }; // text as masked and clipped in the digest
export function workDigest(title, sessions, mask): { text: string; lines: DigestLine[] } | null;
```
Each kept line of the text starts `[n] `, counted from 1 across sessions; a "left out" line has no number.

- [ ] Tests first: numbers are stable when lines are dropped for size (a dropped line's number is skipped, not reused);
  a fetch keeps host and path, loses `?token=…`; a read outside `cwd`, or with `..`, is the name alone; an input that
  is not the expected shape is the name alone; the same for OpenCode's tool names (`bash`, `webfetch`, `read`, `grep`,
  `glob`); masking still applies to the added text.
- [ ] Implement for both readers; where a transcript does not give the session's folder, `cwd` is null.
- [ ] `npx vitest run src/main/sessions src/main/budget`. Commit.

### Task 3: The skill and the check of its answer

**Files:** `src/main/brain/templates.ts` (skill `WAYS`, + `templates.test.ts`), `src/main/brain/ways/waysAnswer.ts`
(+ test).

**The answer:**
```json
{"ways":[{"known":null,"title":"…","when":"…","ends":"…","quote":"…",
  "steps":[{"do":"…","needs":"… `GET /invoices/{id}` …","outside":true,"lines":[12,14]}]}]}
```

**Interfaces — produces:**
```ts
export type LearnedWay = { known: string | null; title: string; when: string; ends: string;
  /** Empty for a known way walked as the brain has it. */ steps: WayStep[] };
export function waysAnswer(raw, o: { known: ReadonlyMap<string, readonly WayStep[] | null>; // null: a waiting way
  lines: readonly DigestLine[] }): { ways: LearnedWay[]; dropped: number } | null;
```

Rules of the check, each with a test:
- The quote: as now, against the `Developer` lines.
- A step is kept when one of its `lines` is a `Developer` or `Ran` line of the digest; numbers that do not exist are
  ignored. A way with `known: null` and no kept step is dropped.
- `needs`: every fragment between backticks must match one of the step's own lines, where `{…}` in the fragment stands
  for one or more characters; one miss empties the step's `needs`.
- Copied words: 8 in a row (`COPIED_WORDS = 8`) of anything typed, judged on the words outside backticks of `title`,
  `when`, `ends` (the way is dropped) and of a step's `do` and `needs` (the step is dropped).
- A known page: when its steps in the answer are `sameSteps` as the page's, or none are given, `steps` is `[]` and no
  words are checked (a sighting). Otherwise it is a proposed change and its steps are checked as above; with no kept
  step it falls back to a sighting.
- At most 3 ways, 8 steps.

Skill text: rewrite rules 3–7 for this shape, saying in plain words: a way is the route this task walked for a kind of
situation that will come back; a step is something the person asked for or a command that ran, in the order it
happened, and names its lines; `needs` says what the step used (the system, the call or command between backticks,
where the data is, the name of a sign-in), with `{id}`, `{customer}`, `{date}` for what belongs to this one case; never
a value, a person or a customer; say it in your own words, never the person's sentence; `outside` is true when the
step reaches a system outside the repositories; for a known way give `steps` only when the route differed. Keep the
example in the skill consistent with the JSON above.

- [ ] Tests, implement, `npx vitest run src/main/brain`. Commit.

### Task 4: Everything with words waits for a look

**Files:** `src/shared/ways.ts` (`StagedSchema`, `WaysView`), `src/main/brain/ways/WaysQueue.ts`, `waysHooks.ts`,
`training.ts`, `store.ts` (`keepLearnedMany`), `src/shared/ipc.ts`, `src/preload.ts` if it lists channels,
`src/main/ipc/handlers.ts` only where types force it; tests beside each.

**Interfaces — produces:**
```ts
StagedWay = { id; known: string | null; title; when; steps: WayStep[]; ends: string }   // known page ⇒ proposed change
WaysView['training']['state']: 'idle' | 'running' | 'paused'      // 'review' goes; `staged` says what waits
'brain:ways:accept': { args: [brainId, keep: { id: string; way?: { when: string; steps: WayStep[]; ends: string } }[],
                              drop: string[]]; result: { ways: number; changes: number } }
'brain:ways:save':   { args: [brainId, page, way: { when; steps; ends }]; result: void }
```

- [ ] `commit` in `waysHooks.ts`, for Finish and training alike: ways with a known page and `steps: []` are kept at
  once (`keepLearned`, sighting only); every other way is staged (`stageDone`). A queue file written before this change
  whose staged ways do not parse is read as holding none (developers' machines only).
- [ ] The job's result sentence: "1 way seen again. 2 wait for your look on the Ways of working tab." (parts left out
  when zero; "Nothing to learn from this task." when both are).
- [ ] `accept` works whenever something is staged, also while a training runs or is paused, and takes only the ids
  given. For `keep`: a new way becomes a page (`way` given: with those words, `setBy: person`); a proposed change
  replaces the page's steps, when and ends with `way ?? staged` (subject `WAY_CHANGED_MESSAGE`), unless the page is
  removed or gone (dropped); each kept way's work is added to that work's sighting file, joined with what it already
  names. Chains through `staged:<id>` as now.
- [ ] `view`: `ways` with steps; `staged` as kept; a proposed change whose page is gone is left out.
- [ ] Tests: Review Focus 3 and 4; a work with one sighting and one new way commits the sighting only; accept while a
  training runs; edited words are what the page holds; the quote is in no file. `npx vitest run src/main/brain/ways
  src/main/ipc`. Commit.

### Task 5: What agents and bots are given

**Files:** `src/main/brain/ways/offer.ts` (+ test), its callers (`ontology/related.ts`, `context.ts`,
`src/main/bots/brainFolder.ts`, `src/main/bots/implement/buildPrompts.ts`), tests beside each.

**Interfaces — produces:**
```ts
export type GivenWay = { page; title; when; steps: WayStep[]; ends: string; as: 'how' | 'try'; full: boolean };
export function waysFor(ways: WayRow[], texts: string[]): GivenWay[];        // ≤ 3 full, then ≤ 5 named; pinned first
export function waysText(given: GivenWay[], o?: { pages?: boolean; bot?: boolean }): string;
```

- [ ] Ranking also counts the steps' words. Text: the intro "How this kind of work went well on this project. Walk the
  steps in order unless the person you work for says otherwise, and say which step you left out and why."; a full way
  as `#### When <when>` (` (worth trying)` when `try`), its steps numbered with `Needs:` lines, `Ends well when <ends>.`;
  the named ones under "Also, when you find yourself there:" as `- When <when>: <title> (\`<page>\`)`.
- [ ] `bot: true`: an outside step reads `N. (Not yours to do: it reaches another system.) <do>` without its needs. The
  builder's sentence in `buildPrompts.ts` now points at that mark.
- [ ] Tests: three full and five named at most; hidden characters gone; a bot's `ways.md` marks the outside step and a
  task's `task.md` does not; a way with one unreadable step is still given. `npx vitest run src/main/brain src/main/bots`.
  Commit.

### Task 6: The tab

**Files:** `src/renderer/components/brain/ways/` (`WayCard.tsx`, new `WayForm.tsx`, new `Look.tsx` taking the review
out of `Training.tsx`, `reviewRows.ts`, `BrainWays.tsx`, `useWays.ts`, tests), `src/renderer/brain.css`,
`brainActions.ts`, `BrainScreen.tsx` (badge).

- [ ] **Card:** heading "When <when>"; the steps as an ordered list, a step's needs under it in smaller words, text
  between backticks as code; "Reaches another system" as a small mark with a `HelpTip` ("This step uses something
  outside the project's repositories. A bot leaves it out and says so."); "Ends well when <ends>"; "Seen in N tasks" with
  its tip. Sections: Pinned, Worth trying, Removed (closed).
- [ ] **WayForm** (used by Change and by the look): When; one row per step (what to do, what it needs, tick "Reaches
  another system") with Add step, Remove, Move up, Move down, all reachable by keyboard and named for screen readers
  with the step's number; Ends well when; Save refuses a way without a step. Drafts are held by page (or staged id) in
  `BrainWays`, as now.
- [ ] **Look** (shown whenever something is staged, whatever the training does): "New" rows (one per way, grouped
  through `staged:` as now, with its steps and "Seen in N tasks: …") and "Proposed changes" rows showing the way as the
  brain has it beside the steps as proposed. Each row: a tick, and "Change the words" opening `WayForm`; ticked rows
  send their edited words. Above the list: "Check that no step names a customer, a person or a real record. What you
  tick is shared with everyone who uses this brain." The badge and "N of M ticked" count rows.
- [ ] `ways-*` actions tracked as before; add `ways-look-edit`.
- [ ] Tests for each of the above; screenshots (1280, light and dark) of the tab with ways, the form and the look into
  the scratch folder given in the dispatch. `npx vitest run src/renderer`, typecheck, lint. Commit.

### Task 7: A real run, the documents, the whole suite

**Files:** `src/main/brain/ways/realWays.test.ts`, `docs/telemetry.md`, `docs/changes/2026-12-24-ways-as-scenarios.md`,
`docs/changes/2026-12-24-ways-observe-and-offer.md` (one line at its top), telemetry props where counts changed.

- [ ] The real-run test (still only with `SHELLIE_REAL_WAYS=claude-code:haiku`, the owner's Claude subscription, a
  made-up transcript in a temp folder, every `ANTHROPIC_*` variable asserted unset): a session in which the person asks
  for four things in turn, two of them answered by a made-up `curl` to `https://billing.example/invoices/48213` and a
  test command, and one thing the agent only talks about. Expect: one staged way and nothing committed to the brain;
  its steps in the session's order; the address in a `needs`; no step for the talked-about thing; no typed sentence in
  the queue file, the brain or the job's result. Then accept it and expect the page and the sighting. Run it once;
  write the token count and seconds to the file named by `SHELLIE_REAL_WAYS_OUT` and put them in the note.
- [ ] `docs/telemetry.md` matches what is sent (`accepted` gains `changes`; `ways-look-edit`).
- [ ] The change note: what changed against the first note and why (the owner's words in the spec), how it works, what
  was verified and what was not, known gaps (carry over those of the first note that still hold; add: a real value
  inside a command passes the check when it ran; a declined way can come back; needs lose everything on one miss).
- [ ] `npm test`, `npm run typecheck`, `npm run lint`; exact counts in the note. Commit.
