# Brain Tidy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Shellie fixes a brain's mechanical findings (page headers, broken links, stale pages) by itself with a
background job, and Health shows in plain words what it does and only what needs a person.

**Architecture:** A new job kind `tidy` with a skill `/tidy` (skills v11). Its hooks (`tidyHooks.ts`, like
`settleHooks.ts` and `bookPass.ts`) work out the job's input when it starts and count what it left standing when it
ends, in `brain/tidy.json`. The brain scheduler queues it. Health gets the findings already sorted (to tidy, needs
you, left as they are) and the renderer only words them.

**Tech Stack:** Electron main (TypeScript, zod, git through `GitClient`), React renderer, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-brain-tidy-design.md`

## Global Constraints

- Fixable kinds: `frontmatter`, `broken-link`, `stale`. Nothing else goes to a tidy.
- At most 25 findings per job (`TIDY_BATCH`); a finding is set aside after 2 runs that left it standing
  (`MAX_TIDY_ATTEMPTS`); a failed, timed-out or stopped run counts for every finding in its input.
- Automatic runs: only `isAutomatic` brains (local, or shared and kept here), not archived, skills v11, option
  `tidyByItself` on (default true), nothing queued or running, from the scheduler's second check on.
- No word "frontmatter", "lint" or a file path with `wiki/` and `.md` in what Health shows.
- No "Resolve in terminal" anywhere.
- The commit subject of a tidy is `Brain: tidy` (`jobSubject`); of a take back `Brain: tidy taken back`.
- `brain/tidy.json` is Shellie's only: the agent may not edit it (both permission lists in `templates.ts`).
- Each change adds `docs/changes/2026-12-10-brain-tidy.md`; new telemetry goes in `docs/telemetry.md`.

## Review Focus

- A tidy that fails every run (agent missing, cap, timeout): it must stop after two runs, not requeue each 15 min.
- A brain on skills older than v11: nothing queues, nothing throws; Health offers "Update skills and tidy".
- A shared brain on a member's computer: nothing runs by itself; "Tidy now" still works.
- Take back when a page changed since the tidy: nothing changes and the person is told.
- More than 25 fixable findings: the second run takes the rest; the count in Health is the whole number.

---

### Task 1: Shared types, the finding key, and an empty sources list

**Files:** Modify `src/shared/brain.ts`, `src/main/brain/check.ts`; Test `src/main/brain/check.test.ts`,
`src/shared/brain.test.ts` (or the file that tests `settleReady`).

**Produces:**
- `BRAIN_JOB_KINDS` gains `'tidy'`; `BrainOptions` gains `tidyByItself: z.boolean().default(true)`.
- `export const TIDY_TEMPLATES = 11; export const tidyReady(brain)`.
- `export const TIDY_KINDS: ReadonlySet<BrainFinding['kind']>` = frontmatter, broken-link, stale.
- `export const findingKey = (f: Pick<BrainFinding,'kind'|'page'|'detail'>) => string` (`kind\x01page\x01detail`).
- `BrainHealth.tidy: BrainTidy` with
  `type BrainTidy = { fixable: BrainFinding[]; setAside: BrainFinding[]; last: { commit: string; at: string } | null }`.

- [ ] Test: a page with `sources: []` gives no `missing sources` finding; a page without the field still does.
- [ ] Test: `findingKey` differs when only the detail differs.
- [ ] Implement; `check.ts` reports `sources` only when `p.sources === null`.
- [ ] `npx vitest run src/main/brain/check.test.ts src/shared` passes; commit.

### Task 2: `brain/tidy.json`

**Files:** Create `src/main/brain/tidy.ts`, `src/main/brain/tidy.test.ts`; Modify
`src/main/brain/share/jsonMerge.ts`, `src/main/brain/share/merge.ts`, `src/main/brain/templates.ts` (deny rules).

**Produces:**
- `type TidyFile = { version: 1; findings: Record<string, { attempts: number; takenBack?: boolean }> }`
- `readTidy(dir): Promise<TidyFile>` (missing or unreadable reads as empty), `updateTidy(dir, change): Promise<TidyFile>`
  (atomic, one at a time per folder, as `updateConflicts`).
- `sortFindings(findings: BrainFinding[], file: TidyFile): { fixable: BrainFinding[]; setAside: BrainFinding[] }`:
  only `TIDY_KINDS`; set aside when `takenBack` or `attempts >= MAX_TIDY_ATTEMPTS`.
- `countAttempt(file, keys: string[], standing: Set<string>): TidyFile`: +1 for each key still standing; a key no
  longer standing is removed.
- `prune(file, standing: Set<string>): TidyFile`: drops keys whose finding is gone.
- `mergeTidy(ours, theirs)`: per key the higher `attempts`, `takenBack` when either has it.

- [ ] Tests for each of the above (two attempts set aside; taken back set aside at once; a fixed finding leaves the
  file; merge takes the higher count).
- [ ] Implement; merge wires `brain/tidy.json` where `brain/conflicts.json` is merged.
- [ ] Run the tests; commit.

### Task 3: The `/tidy` skill, skills v11

**Files:** Modify `src/main/brain/templates.ts`, `src/main/brain/templates.test.ts`, `src/main/brain/jobs.ts`
(OpenCode args and titles where kinds are listed), `src/main/brain/brainCommits.test.ts`.

- [ ] Test: `TEMPLATES_VERSION` is 11 and the skills written include `tidy` for both agents; `parseJobSubject('Brain: tidy')`
  gives `{ kind: 'tidy', source: null, target: null }`.
- [ ] Write `TIDY`: the input is a JSON list of `{kind, page, detail}`; the rules per kind from the spec's "What
  `/tidy` does"; never touch `sources/`, `index.md`, `brain/*.json`; never change a page's text except for a stale
  page, and there only where the source says something else; end with one line `tidied: <n>`; add the usual log line.
- [ ] Run the tests; commit.

### Task 4: The tidy hooks and the scheduler

**Files:** Create `src/main/brain/tidyHooks.ts`, `src/main/brain/tidyHooks.test.ts`; Modify
`src/main/brain/scheduler.ts` (+ test), `src/main.ts`.

**Consumes:** Task 1, 2. **Produces:**

```ts
createTidyHooks(d: {
  brains: { get(id: string): Brain | undefined };
  runner: () => Pick<BrainJobRunner, 'enqueue' | 'jobs' | 'running'>;
  /** Shellie's own findings of the brain, computed now (checkBrain over its pages and sources). */
  findings: (brain: Brain) => Promise<BrainFinding[]>;
  update?: (dir, change, message) => Promise<TidyFile>;   // main commits the file
  changed: (brainId: string) => void;
}): {
  promptFor(job): Promise<string | null | undefined>;  // undefined: not a tidy; null: nothing to tidy
  afterJob(job): Promise<void>;
  tidyPass(id: string): Promise<void>;                 // the scheduler's
  passRunning(id: string): boolean;
  sorted(brain: Brain, findings: BrainFinding[]): Promise<{ fixable; setAside }>;
}
```

- `promptFor`: the first 25 fixable findings as `/tidy <JSON>`; remembers their keys by job id.
- `afterJob` (done, failed, stopped): reads the findings again and `countAttempt`s the remembered keys; a job whose
  keys are not remembered (a rerun after a restart) counts nothing.
- `tidyPass`: skips unless the brain is `tidyReady`, `options.tidyByItself`, not archived, and at least one fixable
  finding; queues `enqueue(id, 'tidy', null, { background: true })` unless a tidy is pending.
- Scheduler: `tidyPass` and `tidyPassRunning` deps, called as `readsPass` is (not at the launch check, only when
  `!running(id)` and `automatic(id)`).

- [ ] Tests: the prompt holds at most 25; a finding left standing twice is not in the third prompt; a failed job
  counts; nothing queues on skills v10, with the option off, or while a tidy is pending; a brain with no fixable
  finding queues nothing.
- [ ] Scheduler test: no tidy at the first check; one at the second; none for a brain that is not automatic.
- [ ] Implement and wire in `src/main.ts` (`promptFor`, `afterJob`, scheduler deps); run; commit.

### Task 5: Health data, Tidy now, Try again, Take back

**Files:** Modify `src/main/brain/health.ts`, `src/main/brain/brainHandlers.ts`, the IPC channel types and preload
list where `brain:settle` is declared; Create `src/main/brain/takeBack.ts` (+ test); tests in `health.test.ts`,
`brainHandlers.test.ts`.

**Produces (channels):**
- `brain:tidy(id)`: updates the skills first when the brain is not `tidyReady` (the same path as
  `brain:updateTemplates`), then queues a tidy (not background).
- `brain:tidyRetry(id)`: clears every set-aside key from `brain/tidy.json`.
- `brain:tidyTakeBack(id, commit)`: `takeBackTidy(git, dir, commit)`.
- `health.tidy` filled; `health.findings` keeps only what is not in `tidy.fixable` or `tidy.setAside`.

`takeBackTidy(git, dir, commit): Promise<{ ok: true } | { ok: false; reason: string }>`:
the commit's subject must be `Brain: tidy`; for each `wiki/` file it changed, the file now must equal the file at
`commit` (else `{ ok: false, reason: 'These pages changed since: …' }` and nothing is written); then each is written
back as at `commit^`, committed as `Brain: tidy taken back`, and the findings the files have again are marked
`takenBack` in `brain/tidy.json`. `health.tidy.last` is the newest `Brain: tidy` commit of the last 24 h that has no
later take back.

- [ ] Tests: take back restores the pages and leaves `log.md`; a changed page refuses and writes nothing; a commit
  that is not a tidy refuses; the taken-back findings are set aside; `brain:tidy` on v10 updates then queues.
- [ ] Implement; run; commit.

### Task 6: Health in plain words

**Files:** Create `src/renderer/components/brain/findingWords.ts` (+ test); Modify
`src/renderer/components/brain/BrainHealth.tsx` (+ the tests that name "Resolve in terminal"),
`src/renderer/components/brain/AutoRuns.tsx`, the Add badge count, `history/BrainHistory.tsx`,
`src/renderer/styles/brain.css`.

**Produces:** `findingSentence(f: BrainFinding, title?: string): string`, e.g.
`component-canonical-order-model has no title or summary`, `order-flow links to a page that does not exist
(ax-mapping.md)`, `order-flow is older than a source it rests on`.

- The card: the facts (the label "Last lint" becomes "Last check"), then **Tidying** (running with Stop; waiting
  "Shellie does this by itself"; off or a member "Tidy now"; skills older than v11 "Update skills and tidy"; after a
  run "Tidied today, 14:22" with What changed and Take back), a folded "Show them" list, **Needs you** (conflicts
  with Settle, uncaptured with Capture, pictures as today), the folded "Shellie left n things as they are" with
  Try again, or "Nothing to do".
- `AutoRuns`: a toggle "Tidy by itself" when `tidyReady`.
- The Add badge also counts open conflicts.
- History: a `Brain: tidy` entry has Take back.

- [ ] Tests: no "Resolve in terminal" and no "frontmatter" in the card; each state of Tidying; Take back calls the
  channel; the badge; the sentences.
- [ ] Implement; run the renderer tests; commit.

### Task 7: The terminal never covers the page

**Files:** `src/renderer/styles/brain.css`, `src/renderer/screens/BrainScreen.tsx`.

- [ ] Reproduce in the dev app at 1366 × 768 with zoom 150 %: Open terminal, then try to reach Read and Close.
- [ ] Fix what is found; in any case `.brain-terminal` gets `max-height: 50%` and its bar stays in view.
- [ ] Commit.

### Task 8: Seen working, notes

- [ ] Dev app on a fresh data folder with a seeded brain (pages without a header, a broken link) and the fake
  agent of the settle note: the tidy queues by itself at the second check, Health shows each state, Take back works.
- [ ] `docs/changes/2026-12-10-brain-tidy.md`, `docs/telemetry.md`; `npm test`, `npm run typecheck`, `npm run lint`.
- [ ] Pull request, CI green on macOS and Windows, merge.
