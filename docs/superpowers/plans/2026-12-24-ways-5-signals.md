# Ways of working: more signals for the loop — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every finished piece of work that was given ways leaves a record with cost, days and rounds; cost and speed become part of "proven"; a way that is never followed is noticed; what a person leaves out teaches the next proposals; anonymous counts show where ways get lost.

**Architecture:** The use file (`sources/way-uses/`) gains optional fields and is written for every finished work that was given ways. The ends pass, which already asks the tracker how the work ended, also writes the figures. Pure functions in `src/shared/ways.ts` turn uses into ratios and the new state `costly`; `offer.ts`, the tab and the weekly look read them. Left-out lines live in the local `ways.json` only.

**Tech Stack:** Electron main process (TypeScript, zod), React renderer, Vitest. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-24-ways-signals-design.md` (approved by the owner 2026-12-24: "Cool"). Under it: `docs/changes/2026-12-24-ways-measure.md`, `docs/changes/2026-12-24-ways-improve.md`.

## Global Constraints

- No record names a person. A use file holds no hours worked: speed is calendar `days` only.
- Session text and reviewers' comments stay on the computer; nothing here adds a path for them.
- Left-out lines (a proposed way's `when`) stay in `<userData>/ways.json`; never in the brain, telemetry or a commit.
- Telemetry: counts and bands only. Never a way's words, a page, a work key, a title, a name, an exact euro amount. `docs/telemetry.md` lists every new property.
- Nothing with words of its own enters the brain without a person's look.
- An end, and the figures written with it, are written once and never changed.
- Unknown is never zero: no ledger records → no `cost`; not merged → no `days`.
- Skills version 26 (`TEMPLATES_VERSION`). A brain on 25 behaves as released; every new behaviour is gated on 26 where the released version could not read what is written.
- New fields in files are optional; a file written by the released version parses, and the released version parses a new file (check its schema at `947650c5`: if it is strict, say so and stop).
- Thresholds, exact: `WAY_FIGURES = { uses: 5, comparables: 5, ratio: 1.5, days: 180, neverFollowed: 5, leftOut: 10 }`.
- Every new figure on screen has an information tip (`HelpTip`); plain words, never a percentage.
- Windows is the release target: no shell, no path assumptions.
- Tests use made-up content. Never read real transcripts, the real ledger or anything under `~/.claude`.

## Review Focus

1. Work nobody looked back at must not make a way "never followed" (`looked: false`).
2. One expensive task must not make a way costly: medians, 5 uses, 5 comparables per group.
3. A pinned way is never costly; a changed way starts its figures again.
4. Two computers did parts of one work: figures are summed per work, the work counts once.
5. A brain with no sizes at all (nobody triaged): everything compares within "no size" and still works.

---

### Task 1: The use file carries what was given and what the work cost

**Files:**
- Modify: `src/shared/ways.ts` (`WayUse`, `WayUseSchema`, `WAY_FIGURES`)
- Modify: `src/main/brain/ways/store.ts` (`keepUse`, `endUse`, the merge rule for two sides of a use file)
- Test: `src/shared/ways.test.ts`, `src/main/brain/ways/store.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type WayUse = { /* as today */ 
    given?: string[];            // pages given in full
    looked?: boolean;            // false: written without a look back
    size?: 's' | 'm' | 'l' | null;
    cost?: { tokens: number; eur: number } | null;
    days?: number | null;        // one decimal
    rounds?: number | null;
  };
  type WorkFigures = Pick<WayUse, 'size' | 'cost' | 'days' | 'rounds'>;
  endUse(git, dir, work, install, end, at, figures?: WorkFigures): Promise<…as today>
  ```
- A use with `ways: []` is valid when `given` is not empty.

- [ ] **Step 1:** Failing tests: a file without the new fields parses; a use with `ways: []` and `given: ['wiki/way-a.md']` is kept by `keepUse`; `endUse` writes the figures with the end and a second `endUse` changes nothing; two sides of a use file, one ended with figures, merge to the ended side.
- [ ] **Step 2:** Run them, see them fail.
- [ ] **Step 3:** Implement. `readUses` consumers that assume `ways.length > 0` keep working (`wayRecord` ignores a use for a page it does not list).
- [ ] **Step 4:** `npx vitest run src/shared src/main/brain/ways` passes.
- [ ] **Step 5:** Commit.

### Task 2: A use for every finished work that was given ways, with its figures at the end

**Files:**
- Modify: `src/main/brain/ways/waysHooks.ts` (`keepUsed`: writes `given` and `looked: true`, also when no step was followed)
- Modify: `src/main/brain/ways/ends.ts` (when the watched work has no use yet at its end: write one with `looked: false`; gather figures; pass them to `endUse`)
- Create: `src/main/brain/ways/figures.ts`
- Modify: `src/main/trackers/Tracker.ts` + `azure/pulls.ts`, `github/pulls.ts`, `changeAsked.ts` (`ended` also returns `rounds` and `mergedAt`)
- Modify: `src/main.ts` (wiring)
- Test: `figures.test.ts`, `ends.test.ts`, `waysHooks.test.ts`, tracker tests

**Interfaces:**
- Consumes: Task 1.
- Produces:
  ```ts
  // figures.ts
  workCost(records: Iterable<LedgerRecord>, work: { organization; project; workItemId }): { tokens: number; eur: number } | null
  workDays(firstSessionAt: string | null, mergedAt: string | null): number | null
  sizeOfTags(tags: readonly string[]): 's' | 'm' | 'l' | null   // via sizeOf in src/shared/botTags.ts
  // Tracker
  ended(...) → { status: 'completed'; asked: boolean; rounds: number; mergedAt: string } | …as today
  ```
- `workCost`: sum over ledger records attributed to that work item whose kind (`kindOf` in `src/main/ledger/report.ts`) is a person's or a bot build's work; brain jobs and dreams are left out; no record → null. `eur` rounded to cents; a record with `costEur` null counts its tokens only, and when every record has it null `eur` is 0 only if tokens are 0, else the use gets `cost: null`.
- `rounds`: the number of distinct "change asked, then a push" moments (the existing rule, counted instead of any-of).
- First session: the earliest session start among the task's sessions (what the watch already knows, or the task's creation time when no session is known).
- The task must be watched from its setup when it was given ways (today the watch starts at the look back): find where `watched` is filled and start it at task setup too, without a second entry for one work.

- [ ] **Step 1:** Failing tests for `workCost` (two kinds, another work item's records ignored, no records → null), `workDays` (one decimal; not merged → null), `rounds` per tracker from made-up answers (0, 1, 3).
- [ ] **Step 2:** Failing tests in `ends.test.ts`: a watched work with no use gets one with `looked: false`, `given`, the end and figures; a work with a looked-at use gets figures added with its end; skills 25 → as released, no new use.
- [ ] **Step 3:** Failing test in `waysHooks.test.ts`: a look back where no step was followed writes a use with `ways: []`, `given`, `looked: true`.
- [ ] **Step 4:** Implement; run `npx vitest run src/main/brain/ways src/main/trackers src/main/ledger`.
- [ ] **Step 5:** Commit.

### Task 3: Ratios and the costly state (pure)

**Files:**
- Modify: `src/shared/ways.ts`
- Test: `src/shared/ways.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type WayState = 'trying' | 'proven' | 'costly' | 'doubtful' | 'pinned' | 'removed';
  type WayFigures = {
    cost: number | null;          // ratio, 2 decimals, null unknown
    time: number | null;
    rounds: number | null;        // median rounds of its ended uses
    given: number; followed: number;   // looked-at ended uses only
    neverFollowed: boolean;
  };
  wayFigures(page: string, merged: readonly string[], uses: readonly WayUse[], changed: string | null, now: Date): WayFigures
  wayState(set, uses, page, changed, merged?, now?) // gains 'costly'
  ```
- Ratio: group the way's own ended uses (since `changed`, last 180 days, with the figure known) by `size` and `by`; for each group with at least 5 comparable uses (same group, same window, figure known, this page and its merged pages not in their `ways`), group ratio = median(own) ÷ median(comparables); the way's ratio is the median of the group ratios weighted by nothing (plain median); fewer than 5 own uses in all → null. A comparables median of 0 → that group is skipped.
- `costly`: would be proven and `cost > 1.5 || time > 1.5`. Pinned, removed and doubtful go before it, as today.
- `neverFollowed`: at least 5 looked-at ended uses have the page in `given`, none has it in `ways`.
- `WayRow` gains `figures: WayFigures`; `readWaysAndRecords` fills it.

- [ ] **Step 1:** Failing tests, one per Review Focus line 1-5, plus: ratio exactly 1.5 is not costly; 4 own uses → unknown; one use of 10× cost among 5 does not move the median past 1.5; a bot's uses are compared with bots' only.
- [ ] **Step 2:** Implement; `npx vitest run src/shared src/main/brain/ways`.
- [ ] **Step 3:** Commit.

### Task 4: The offer and the tab

**Files:**
- Modify: `src/main/brain/ways/offer.ts` (order)
- Modify: `src/renderer/components/brain/ways/WayCard.tsx`, `wayWords.ts`, `BrainWays.tsx`, `src/renderer/styles/brain.css`
- Test: `offer.test.ts`, `BrainWays.test.tsx`

**Interfaces:**
- Consumes: Task 3.
- Order in `waysFor`: pinned; proven by cost ratio ascending (known ratios ≤ 1.0, then unknown, then known > 1.0); trying; costly. Doubtful and removed to nobody.
- A costly way keeps its heading "How work goes well here" only when given in full; the text an agent gets says nothing about cost.
- Tab: a group "Costly" after "Proven"; the state reads "Accepted, but dear", "Accepted, but slow" or "Accepted, but dear and slow"; one line of figures in words with a tip, e.g. "Costs about twice what similar work costs. Takes about as long." (words for a ratio: below 0.8 "less than", 0.8-1.2 "about what", 1.2-1.75 "about one and a half times", 1.75-2.5 "about twice", above "more than twice"); unknown → no line. "Given to 6 tasks, followed in none." with a tip when `neverFollowed`. Tip texts say what is compared: tasks of the same size, done by a person or by a bot, in the last 180 days, in AI cost and in days to merge.

- [ ] **Step 1:** Failing tests for the order (six ways, one of each case) and that a costly way is last.
- [ ] **Step 2:** Failing renderer tests for the three state wordings, each ratio word, the never-followed line.
- [ ] **Step 3:** Implement; screenshots at 1280 light and dark with the existing harness (`ways-view-4` in the session scratchpad); look at them.
- [ ] **Step 4:** `npx vitest run src/renderer/components/brain src/main/brain/ways`; commit.

### Task 5: The weekly look sees the figures

**Files:**
- Modify: `src/main/brain/ways/reflect.ts` (`reflectPrompt`), `src/main/brain/templates.ts` (the reflect section; `TEMPLATES_VERSION` 26), `src/shared/brain.ts` (gate)
- Test: `reflect.test.ts`, `templates.test.ts`

**Interfaces:**
- Each shown way gains `figures`: `{ cost: 'about twice' | … | null, time: …, rounds: number | null, given: number, followed: number }` (the words of Task 4, not numbers) and the state `costly`.
- The skill is told: a way given and never followed has a `when` that draws work it does not fit: propose a sharper `when`; of two ways for the same situation keep the cheaper and faster. No new kind of proposal; `reflectAnswer` is unchanged.

- [ ] **Step 1:** Failing tests: the prompt holds the figures in words; stays under the size limit with 100 ways; the skill's example still passes `reflectAnswer`.
- [ ] **Step 2:** Implement; commit.

### Task 6: What was left out teaches the next proposals

**Files:**
- Modify: `src/main/brain/ways/WaysQueue.ts` (`notWanted: string[]` per brain, newest 10, optional field), `training.ts` (accept: every left-out NEW way's `when` goes in, whatever its source), `waysHooks.ts` (prompt of the session and review modes), `templates.ts`
- Test: `WaysQueue.test.ts`, `training.test.ts`, `waysHooks.test.ts`, `templates.test.ts`

**Interfaces:**
- The job input gains nothing stored: the lines are added when the prompt is built, as `"notWanted": ["When …", …]`.
- The skill: "A person did not want these. Do not propose a way for the same situation." A way whose `whenKey` equals a left-out one is dropped by `waysAnswer`/`reviewAnswer` as well.
- A left-out proposed change or merge is not a "not wanted" line (weekly proposals keep their own memory).

- [ ] **Step 1:** Failing tests: left out → in the list; 11th pushes the oldest out; an old `ways.json` parses; the prompt holds the lines; an answer with the same `when` is dropped; the lines are in no job record, brain file or telemetry.
- [ ] **Step 2:** Implement; commit.

### Task 7: Anonymous counts

**Files:**
- Modify: `src/main/brain/ways/waysAnswer.ts` (return why each way or step was dropped, as counts), `waysHooks.ts`, `training.ts`, `ends.ts`, `src/main/tasks/taskSetup.ts`, `docs/telemetry.md`
- Test: beside each

**Interfaces:**
- `brain.ways.job`: measurements `held`, `noBacking`, `copied`, `limits`, `notWhen`, `notWanted`, `staged`, `seenAgain`; property `mode` (`session`, `review`, `reflect`).
- `brain.ways` `accepted` gains `ticked`, `leftOut`, `reworded` per `source` (one event per source present).
- `brain.ways.given`: measurements `full`, `named`.
- `brain.ways.end` gains `figures` (`yes`/`no`), `size` (`s`/`m`/`l`/`none`), `costBand` (`<1`, `1-5`, `5-20`, `>20`, `unknown`), `daysBand` (`<1`, `1-3`, `3-7`, `>7`, `unknown`).
- `brain.ways.state`: `from`, `to`, sent by the ends pass when a way's state after an end differs from before it.

- [ ] **Step 1:** Failing tests per event with made-up data, each asserting no free text leaves.
- [ ] **Step 2:** Implement; update `docs/telemetry.md`; commit.

### Finish (the controller)

- [ ] Change note `docs/changes/2026-12-24-ways-signals.md`.
- [ ] `npm test`, `npm run typecheck`, `npm run lint` on the final code.
- [ ] Real run: the weekly look on Haiku with four made-up ways, one costly and one never followed, proposes for at least one of them (extend `realWays.test.ts`).
