# Brain Run Log Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record every finished run that feeds or works on a brain (per computer, 90 days), and serve it with per-run tokens, so the Sources and Settings pages (later plans) have data that survives a restart.

**Architecture:** An append-only JSON-lines file per brain in Shellie's data folder, written from the few places a run ends (job runner, wiki refresh, Azure read, sync, dreams, keeper, Ask). Pure functions in `src/shared` turn runs into 14-day strips and week figures. Tokens are not stored: they are worked out from the cost ledger when asked, by the run's agent session first and its time window second. One IPC call serves it. Nothing is visible in the app after this plan.

**Tech Stack:** TypeScript, Electron main, zod, Vitest. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-13-brain-sources-and-settings-design.md` (section "What has to be recorded first: the run log"). This plan is step 1 of its three; steps 2 (Sources page) and 3 (Settings page) get their own plans after this one is built.

## Global Constraints

- The log lives in Shellie's data folder (`<userData>/brain-runs/<brainId>.jsonl`), never in the brain's folder: it must make no commit.
- Channels, exactly: `wiki`, `files`, `dreams`, `team`, `sessions`, `keeper`, `azure`, `tidy`, `longreads`, `digest`, `pictures`, `ask`, `settle`, `other`.
- Outcomes, exactly: `changed`, `nothing`, `failed`, `waited` (stopped at the daily budget), `stopped` (by the person).
- Kept 90 days; older lines are dropped when the file is next written.
- The cost ledger's records, files and what is sent to the cost server do not change. Day totals elsewhere keep coming from `ledgerToday`.
- Logging never breaks the thing it logs: every write is caught and reported with `console.error`, never thrown into the job, refresh, read or sync.
- No new AI cost, no new telemetry event, no renderer change.
- Each run is logged once. A second line with the same `id` replaces the first when read (a job turned to failed after it finished).
- Platform: file paths through `path.join` only; no shell. Windows is the release target.
- Checks: `npm test`, `npm run typecheck`, `npm run lint` (oxfmt). The change note goes in `docs/changes/2026-12-13-brain-run-log.md`; nothing is added to `CLAUDE.md`.
- Commits end with the Co-Authored-By line of the model that wrote them.

## Review Focus

- A crash or power loss mid-append leaves a half line: reading skips a line that does not parse and keeps the rest.
- Two runs ending in the same tick (a job's end and a sync's end) append at once: lines must not interleave (one lock per file).
- A brain is deleted while a run is ending: the late append must not recreate the file after `remove`.
- A run that spans midnight belongs to the day it ended (local time), the same day rule `ledgerToday` uses.
- The clock moves backwards or a line has a future `at`: readers must not crash or loop; such a run counts on its own stated day.

---

### Task 1: Run types and the pure readers

**Files:**
- Create: `src/shared/brainRuns.ts`
- Test: `src/shared/brainRuns.test.ts`

**Interfaces:**
- Consumes: `BrainJobKind` from `src/shared/brain.ts`.
- Produces:
  - `BRAIN_RUN_CHANNELS` (the tuple above), `type BrainRunChannel`, `type BrainRunOutcome`.
  - `BrainRunSchema` (zod) and `type BrainRun = { id: string; brainId: string; channel: BrainRunChannel; outcome: BrainRunOutcome; startedAt: string | null; at: string; sessionId: string | null; byHand: boolean; counts: Record<string, number> }`.
  - `type BrainRunView = BrainRun & { tokens: number; costEur: number }` and `type BrainRunsView = { since: string | null; runs: BrainRunView[] }` (`since`: the oldest run's `at`, null when empty).
  - `channelOfJob(kind: BrainJobKind, afterRefresh: boolean): BrainRunChannel`.
  - `type DayMark = 'none' | 'nothing' | 'changed' | 'failed'`; `dayStrip(runs: BrainRun[], channel: BrainRunChannel, now: Date, days = 14): DayMark[]` (oldest first, last entry is today, local days).
  - `weekRuns(runs: T[], now: Date): T[]` (the last 7 local days including today).
  - `sumCounts(runs: BrainRun[]): Record<string, number>`.

- [ ] **Step 1: Write the failing tests**

```ts
describe('channelOfJob', () => {
  it.each([
    ['capture', false, 'files'], ['sync', false, 'files'], ['sync', true, 'wiki'],
    ['lessons', false, 'sessions'], ['tidy', false, 'tidy'], ['lint', false, 'tidy'],
    ['write', false, 'longreads'], ['digest', false, 'digest'], ['pictures', false, 'pictures'],
    ['settle', false, 'settle'], ['retract', false, 'other'],
  ] as const)('%s (after refresh %s) is %s', (kind, after, channel) =>
    expect(channelOfJob(kind, after)).toBe(channel));
});

describe('dayStrip', () => {
  const now = new Date(2026, 11, 13, 15, 0);
  const run = (daysAgo: number, outcome: BrainRunOutcome, channel: BrainRunChannel = 'wiki'): BrainRun => ({
    id: `${daysAgo}-${outcome}`, brainId: 'b', channel, outcome, startedAt: null,
    at: new Date(2026, 11, 13 - daysAgo, 9, 0).toISOString(), sessionId: null, byHand: false, counts: {},
  });
  it('has one mark per day, today last', () => {
    const s = dayStrip([run(0, 'changed'), run(2, 'nothing')], 'wiki', now);
    expect(s).toHaveLength(14);
    expect(s.slice(-3)).toEqual(['nothing', 'none', 'changed']);
  });
  it('a day shows its worst news first: failed over changed over nothing', () =>
    expect(dayStrip([run(1, 'nothing'), run(1, 'changed'), run(1, 'failed')], 'wiki', now).at(-2)).toBe('failed'));
  it('waited counts as failed, stopped as nothing', () => {
    expect(dayStrip([run(0, 'waited')], 'wiki', now).at(-1)).toBe('failed');
    expect(dayStrip([run(0, 'stopped')], 'wiki', now).at(-1)).toBe('nothing');
  });
  it('ignores other channels, runs older than the strip and runs dated in the future', () =>
    expect(dayStrip([run(0, 'changed', 'azure'), run(20, 'changed'), run(-3, 'changed')], 'wiki', now)
      .every((m) => m === 'none')).toBe(true));
  it('a run just after midnight belongs to the new day', () => {
    const r = { ...run(0, 'changed'), at: new Date(2026, 11, 13, 0, 1).toISOString() };
    expect(dayStrip([r], 'wiki', now).slice(-2)).toEqual(['none', 'changed']);
  });
});

describe('sumCounts and weekRuns', () => {
  it('adds counts by key', () =>
    expect(sumCounts([{ ...base, counts: { added: 2 } }, { ...base, counts: { added: 1, removed: 4 } }]))
      .toEqual({ added: 3, removed: 4 }));
  it('weekRuns keeps today and the six days before it', () => { /* runs 0, 6 and 7 days ago: the first two stay */ });
});
```

Also: `BrainRunSchema` rejects an unknown channel and a `counts` value that is not a finite number, and fills `counts: {}`, `byHand: false`, `startedAt: null`, `sessionId: null` when absent.

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/shared/brainRuns.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `src/shared/brainRuns.ts`** with the exports above. Local-day arithmetic as `ledgerToday` in `src/main/brain/health.ts:227` does it (build the day's bounds from `getFullYear/getMonth/getDate`), not by dividing milliseconds, so daylight-saving days hold.

- [ ] **Step 4: Run the tests** — `npx vitest run src/shared/brainRuns.test.ts`, expected PASS.

- [ ] **Step 5: Commit** — `git commit -m "Run log: run types and day strips"`

---

### Task 2: The log file

**Files:**
- Create: `src/main/brain/runLog.ts`
- Test: `src/main/brain/runLog.test.ts`

**Interfaces:**
- Consumes: `BrainRun`, `BrainRunSchema` (Task 1).
- Produces:
  - `const RUN_LOG_DAYS = 90`.
  - `class RunLog { constructor(d: { dir: string; now?: () => Date }) ; append(run: BrainRun): Promise<void>; read(brainId: string): Promise<BrainRun[]>; remove(brainId: string): Promise<void> }`.
  - `append` never rejects (errors go to `console.error('[brain] run log', e)`); `read` returns runs oldest first, the last line winning for a repeated `id`, lines that do not parse skipped, runs older than 90 days left out.

- [ ] **Step 1: Write the failing tests** (a temp dir per test, as `src/main/brain/BrainStore.test.ts` does)

```ts
it('appends and reads back, oldest first', async () => { /* two appends → read has both in order */ });
it('keeps one file per brain under the dir', async () => { /* files a.jsonl and b.jsonl; read('a') has only a's */ });
it('a later line with the same id replaces the earlier one', async () => { /* done then failed → one run, failed */ });
it('skips a half-written or foreign line and keeps the rest', async () => {
  // write 'good line\n{"id":"x","brai' by hand, then append: read returns the good ones
});
it('twenty appends at once all land as whole lines', async () => {
  await Promise.all(Array.from({ length: 20 }, (_, i) => log.append(run(`r${i}`))));
  expect((await log.read('b')).map((r) => r.id).sort()).toEqual(/* r0..r19 sorted */);
});
it('leaves out runs older than 90 days and drops them from the file on the next append', async () => {
  // now = fixed; a line dated 91 days ago written by hand; append one → file has one line
});
it('read of a brain with no file is empty', async () => expect(await log.read('none')).toEqual([]));
it('remove deletes the file, and an append that was already waiting does not bring it back', async () => {
  const late = log.append(run('late')); await log.remove('b'); await late;
  // then: a fresh append after remove is allowed again only for a new RunLog instance or after `forget` is cleared
});
it('append does not reject when the dir cannot be written', async () => { /* dir is a file → resolves, console.error called */ });
it('refuses a brain id that is not a plain file name', async () => { /* '../x' → nothing written outside dir */ });
```

- [ ] **Step 2: Run them and see them fail** — `npx vitest run src/main/brain/runLog.test.ts`, expected FAIL.

- [ ] **Step 3: Implement `RunLog`.** One promise chain per brain id serialises `append`, the prune and `remove` (the pattern of `withBrainGit` in `src/main/brain/gitMutex.ts`, without git). `append` writes with `fs.appendFile` one `JSON.stringify(run) + '\n'`; it prunes (rewrite through a temp file and rename) at most once a day per brain. `remove` marks the id removed so appends queued behind it are dropped; the mark is cleared by the next `append` made after `remove` resolved. A brain id must match `/^[\w-]+$/`.

- [ ] **Step 4: Run the tests** — expected PASS.

- [ ] **Step 5: Commit** — `git commit -m "Run log: the file per brain"`

---

### Task 3: A run's tokens from the ledger

**Files:**
- Create: `src/main/brain/runTokens.ts`
- Test: `src/main/brain/runTokens.test.ts`

**Interfaces:**
- Consumes: `CostRecord` (`src/shared/ledger.ts`), `BrainRun`, `BrainRunView` (Task 1); the shape of `LedgerService.lookup()` (`src/main/ledger/LedgerService.ts:204`): `{ sessionOf: (recordId: string) => string | null }`.
- Produces: `withTokens(runs: BrainRun[], records: Iterable<CostRecord>, sessionOf: (recordId: string) => string | null): BrainRunView[]`.

Rules, in this order, each ledger record counted for at most one run:
1. Only records with `attribution.level === 'brain'` and the run's `brainId`.
2. A run with a `sessionId` gets every such record whose `sessionOf(record.id)` equals it.
3. A run with `startedAt` and no record from rule 2 gets the records not taken by rule 2 whose `at` lies in `[startedAt, at + 2 minutes]`; when two runs' windows overlap, the record goes to the run that started last.
4. A run with neither gets 0.
`tokens` is the same sum `ledgerToday` uses (all token fields, cache included); `costEur` adds the non-null `costEur`.

- [ ] **Step 1: Write the failing tests**

```ts
it('matches by session when the ledger knows the session', () => { /* two runs, records s1,s1,s2 → sums per run */ });
it('falls back to the time window when no record carries the session', () => { /* sessionOf → null */ });
it('counts a record that arrived up to two minutes after the run ended', () => { /* at = end + 90 s → counted; end + 3 min → not */ });
it('never counts a record twice when windows overlap', () => { /* total of all runs' tokens === total of records in range */ });
it("ignores another brain's records and task-level records", () => {});
it('a run with no agent has 0 tokens and 0 cost', () => {});
it('uses the same token sum as ledgerToday', () => {
  // one record with input, output, cache read and cache write: withTokens(...)[0].tokens === ledgerToday([r], 'b', day).tokens
});
```

- [ ] **Step 2: Run and see them fail.**

- [ ] **Step 3: Implement `withTokens`.** Take the token sum from `health.ts` by exporting its per-record sum as `recordTokens(r: CostRecord): number` and using it in both places (one definition of "tokens").

- [ ] **Step 4: Run** `npx vitest run src/main/brain/runTokens.test.ts src/main/brain/health.test.ts` — expected PASS.

- [ ] **Step 5: Commit** — `git commit -m "Run log: a run's tokens from the ledger"`

---

### Task 4: Jobs write their runs

**Files:**
- Modify: `src/main/brain/jobs.ts` (the paused exit at ~491; `BrainRunnerDeps`)
- Create: `src/main/brain/runRecorder.ts`
- Modify: `src/main.ts` (~1454-1492, where `BrainJobRunner` is built and `afterJob` fans out)
- Modify: `src/main/brain/brainHandlers.ts` (~818, where a refresh enqueues `sync`)
- Test: `src/main/brain/runRecorder.test.ts`, `src/main/brain/jobs.test.ts`

**Interfaces:**
- Consumes: `RunLog` (Task 2), `channelOfJob` (Task 1), `BrainJob` (`src/shared/brain.ts:439`: `id, brainId, kind, source, status, startedAt, endedAt, sessionId, result, background`).
- Produces:
  - `BrainRunnerDeps.waited?: (job: BrainJob) => void`, called once each time a job is paused at the budget.
  - `createRunRecorder(d: { log: RunLog; now?: () => Date }): { job(j: BrainJob): void; waited(j: BrainJob): void; record(run: Omit<BrainRun, 'at'> & { at?: string }): void }`. `record` is what Task 5's hooks call; all three return at once and never throw.
  - `AFTER_REFRESH_SOURCE = 'after-refresh'`: the `source` a refresh passes when it enqueues `sync`, so the recorder can tell (`channelOfJob(j.kind, j.source === AFTER_REFRESH_SOURCE)`). Check first that `sync`'s prompt does not read `source`; if it does, add an optional `BrainJob.cause?: 'refresh'` instead and say so in the report.

Mapping of a finished job to a run: `id` = job id; `outcome`: `failed` for status `failed`; `stopped` for `stopped`; for `done`, `nothing` when `result` is exactly `'Nothing to tidy'` (`jobs.ts:547`) and `changed` otherwise; `byHand` = `!job.background`; `counts` `{}`; `startedAt`, `sessionId` from the job; `at` = `endedAt`. A job with status `paused` passed to `waited` gives outcome `waited` with id `<jobId>-waited-<yyyy-mm-dd>` (one per job per day).

- [ ] **Step 1: Write the failing tests**

```ts
// runRecorder.test.ts
it.each([
  ['done', 'Captured 2 sources', 'changed'], ['done', 'Nothing to tidy', 'nothing'],
  ['failed', null, 'failed'], ['stopped', null, 'stopped'],
])('a %s job (%s) is logged as %s', async (status, result, outcome) => {});
it('a background job is not by hand, one the person started is', async () => {});
it('a sync queued by a wiki refresh lands on the wiki channel, another on files', async () => {});
it('a job turned to failed after it finished ends as one failed run', async () => { /* job(done) then job(failed) → read: one, failed */ });
it('waited is logged once per job per day however often the queue is pumped', async () => {});
it('a log that cannot be written does not throw into the caller', () => {});

// jobs.test.ts (with the file's existing fakes)
it('calls waited when the daily budget is reached, and not afterJob', async () => {});
it('does not call waited for a job held back for skills', async () => {});
```

- [ ] **Step 2: Run and see them fail.**

- [ ] **Step 3: Implement.** In `jobs.ts` add the `waited` dep and call it inside the paused branch, wrapped like `finished()` wraps `afterJob`. Write `runRecorder.ts`. In `src/main.ts` build `const runLog = new RunLog({ dir: path.join(userData, 'brain-runs') })` and `const runs = createRunRecorder({ log: runLog })` before the runner, add `runs.job(j)` as the first line of `afterJob` and `waited: (j) => runs.waited(j)` to the runner's deps.

- [ ] **Step 4: Run** `npx vitest run src/main/brain` and `npm run typecheck` — expected PASS.

- [ ] **Step 5: Commit** — `git commit -m "Run log: jobs write their runs"`

---

### Task 5: The other channels write their runs

**Files:**
- Modify: `src/main/brain/brainHandlers.ts` (`refresh`, ~791-830; `BrainHandlerDeps` gets `runs?: { record: RunRecorder['record'] }`)
- Modify: `src/main/brain/azure/service.ts` (~309, where `azureLast` is saved)
- Modify: `src/main/brain/share/BrainSync.ts` (`pullNow` ~259, `pushNow` ~439)
- Modify: `src/main/brain/ask.ts` (where an ask ends, ~352-362)
- Modify: the dreams service where a dream's brain part is closed (find `closed.brain` / `DreamBrainPart.done` under `src/main/dreams/`) and `src/main/bots/botHandlers.ts` where a keeper proposal's `state` becomes `accepted` or `declined`
- Modify: `src/main.ts` (pass `runs` to each)
- Test: the test file beside each modified file

**Interfaces:**
- Consumes: `record` from Task 4.
- Produces: runs on these channels, with these outcomes and counts:

| Where | Channel | Outcome | Counts | byHand |
|---|---|---|---|---|
| `refresh()` after `mirror` returns | `wiki` | `failed` when `!r.ok`; `changed` when `added+changed+removed > 0`; else `nothing` | `added, changed, removed, pictures` (= `attachments`) | true from `brain:refresh`, false from the scheduler |
| `refresh()` early returns (archived, busy) | none | not a run | | |
| `refresh()` lock error | `wiki` | `failed` | | |
| Azure read finished | `azure` | `failed` when `!ok`; `changed` when `committed`; else `nothing` | `changed, added, removed` summed over environments | as the read was started |
| A pull that brought commits in, or failed | `team` | `changed` / `failed` | `received` | false |
| A push that sent commits, or failed | `team` | `changed` / `failed` | `sent` | false |
| A pull or push with nothing to move | none | not a run | | |
| A dream's brain part closed | `dreams` | `changed` when `added > 0`, else `nothing` | `added, skipped` | true |
| A keeper proposal accepted / declined | `keeper` | `changed` / `nothing` | `accepted: 1` or `declined: 1` | true |
| An Ask answered / failed (not refused) | `ask` | `nothing` / `failed` | | true |
| An Ask refused at the budget | `ask` | `waited` | | true |

Each call passes `startedAt` and, for Ask, the agent `sessionId` when the code has it at that point; `id` is a fresh `randomUUID()` except Azure (`azure-<at>`), so a retry of the same save does not double.

- [ ] **Step 1: Write the failing tests**, one per row above in the test file of the module, using the module's existing fakes and a `record` spy. For `BrainSync`, also: "a pull with nothing new records nothing". For `refresh`: "busy records nothing". For each module: "a `record` that throws does not fail the refresh / read / sync / ask" (wrap the call).

- [ ] **Step 2: Run and see them fail.**

- [ ] **Step 3: Implement the calls.** `runs` is optional in every deps type (tests and the harness in `src/main/ipc/handlersHarness.ts` keep working without it). The scheduler's refresh and the button's must be told apart: add a second parameter `byHand = false` to `refresh(id, byHand)` and pass `true` from the `brain:refresh` handler. If the pull or push code cannot tell how many commits moved without a new git call, record `received: 1`/`sent: 1` as "something moved" and say so in the report rather than adding git work to every sync.

- [ ] **Step 4: Run** `npx vitest run src/main/brain src/main/bots src/main/dreams src/main/ipc` and `npm run typecheck` — expected PASS.

- [ ] **Step 5: Commit** — `git commit -m "Run log: wiki, Azure, colleagues, dreams, keeper and Ask write their runs"`

---

### Task 6: Serve it, clean up after a deleted brain, change note

**Files:**
- Modify: `src/shared/ipc.ts` (channel list ~147-180 and the typed map ~1006)
- Modify: `src/main/brain/brainHandlers.ts` (handler; `deleteBrain`)
- Modify: `src/main.ts` (deps: `runLog`, `ledgerStore.values()`, `ledger.lookup().sessionOf`)
- Modify: the preload allow-list if channels are listed there (grep `'brain:activity'` to find every place a brain channel is named)
- Create: `docs/changes/2026-12-13-brain-run-log.md`
- Test: `src/main/brain/brainHandlers.test.ts`

**Interfaces:**
- Consumes: `RunLog.read/remove` (Task 2), `withTokens` (Task 3), `BrainRunsView` (Task 1).
- Produces: IPC `'brain:runs': { args: [brainId: string]; result: BrainRunsView }`: the brain's runs of the last 90 days, oldest first, each with `tokens` and `costEur`; `since` = the first run's `at` or null. `deleteBrain` calls `runLog.remove(id)` after the brain is gone from the store; archiving keeps the log.

- [ ] **Step 1: Write the failing tests**

```ts
it('brain:runs gives the runs with their tokens and since', async () => {});
it('brain:runs of an unknown brain throws like the other brain calls', async () => {});
it('brain:runs is empty with since null for a brain that never ran', async () => {});
it('deleting a brain removes its run log, archiving does not', async () => {});
```

- [ ] **Step 2: Run and see them fail.**

- [ ] **Step 3: Implement** the channel, the handler and the delete hook.

- [ ] **Step 4: Run everything** — `npm test`, `npm run typecheck`, `npm run lint`. Expected: all pass (a loaded Mac can time the full run out: then run `npx vitest run src/main src/shared` and say exactly what ran).

- [ ] **Step 5: See it for real in the dev app.** Start it on a fresh data folder with its own CDP port (recipe: memory notes `theme-polish.md` and `dev-app-and-merge-gotchas.md`; stop it by pid). Create a brain with a wiki on the Azure DevOps test project, press the wiki refresh twice, then over CDP call `brain:runs` and confirm: two `wiki` runs, the first `changed`, the second `nothing`, both `byHand`, and the file `<data folder>/brain-runs/<id>.jsonl` holds two lines while the brain's `git log` gained no commit from the log. Delete the brain and confirm the file is gone. Run no agent job (owner's rule: no extra AI cost); say in the note that job, Azure, sync, dream, keeper and Ask runs were not seen for real.

- [ ] **Step 6: Write the change note** `docs/changes/2026-12-13-brain-run-log.md` in the style of its neighbours: the spec, how it works, what was verified, and known gaps (per computer only; strips start empty; capture and tidy carry no counts; tokens by time window are approximate when the ledger no longer knows a record's session; sync counts if they ended as "something moved").

- [ ] **Step 7: Commit** — `git commit -m "Run log: brain:runs, cleanup on delete, change note"`
