# Ways of working, release 2a: measure — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every way gets a record: in which work it was followed, step by step, and how that work's pull request ended; the record decides what agents are given first, and a person sees it on the way's card.

**Architecture:** a task remembers which ways it was given. The look back at Finish (the existing `ways` job) also says which steps of those ways were followed, with the session lines that show it; Shellie checks those lines and writes one small "use" file per piece of work and computer into the brain. A pass on the computer that did the work later asks the tracker how the pull request ended and writes that into the same file. A way's record and state are counted from these files whenever ways are read. A bot's build is looked back at the same way, but nothing new is ever learned from it.

**Tech Stack:** Electron main (TypeScript), zod, Vitest, the existing brain job runner, trackers for Azure DevOps and GitHub, React for the tab.

**Spec:** `docs/superpowers/specs/2026-12-24-how-we-work-design.md` (sections Measure, Improve's state table, Offer) as changed by `docs/superpowers/specs/2026-12-24-ways-as-scenarios-design.md` (a way is a scenario with steps; states are `trying`, `pinned`, `removed`; "seen once" is gone). The weekly reflect run and reviewers' comments are release 2b and are **not** in this plan.

## Decisions of this plan (Claude's calls, listed for the owner)

- A way counts as **used** in a piece of work when at least one of its steps was followed there. The record is kept per step too: "followed in 5 of 6 uses".
- **How it ended:** `good` = every pull request of the work was merged and no change was asked; `mixed` = merged after a change was asked; `bad` = a pull request was closed without merging, or a person took a bot's work over. No pull request = no end, counted as a use without an end.
- **A change was asked** when someone other than the pull request's author, and not one of Shellie's bots, commented or voted "changes asked", "waiting" or "rejected", and a push came after it; or such a vote still stands when it is merged.
- **States:** `proven` = at least 3 uses ended good and the last 3 ended uses are not all bad. `doubtful` = the last 3 ended uses since the way last changed are all bad. `pinned` and `removed` (a person's word) go before both.
- **Given:** pinned first, then proven ("how work goes well here"), then trying ("worth trying"). A doubtful way is given to nobody until someone changes or pins it.
- Use files live in `sources/way-uses/`, a new folder, so a Shellie from before this release never rewrites them.
- A use is watched for an end for 60 days; after that it stays a use without an end.
- Records are counts, never a percentage, and never name a person.

## Global Constraints

- Checks and real runs use the owner's Claude subscription only: never an API key, never OpenCode's paid models. A real run refuses when any `ANTHROPIC_*` variable is set.
- Session text is private: never in logs, telemetry, commits, pull requests or the brain. Tests use made-up content only; never read real `~/.claude` transcripts or the real OpenCode database.
- A use file holds: the work's key and title (as sightings already do), way page paths, step numbers, counts, dates, the first 8 characters of the install id, `by: 'person' | 'bot'`. Nothing else: no session lines, no pull request address, no names.
- No bot ever learns a new way from a bot's session. From a bot's session only "which steps of the given ways were followed" is kept.
- Brain jobs other than `ways` never write under `sources/way-uses/`; a job that tries is refused like any edit of a Shellie-owned file. On a shared brain two sides of one use file settle without a note: the side with an end wins, else the newer `at`.
- Skills go to version 24. A brain on 23 keeps working as released: it learns ways and records no uses.
- Windows is the release target: no shell-dependent code; paths through `path`.
- Words on screen are plain; never "AI". A new figure gets a `HelpTip` that says what it counts. Page bodies fill the window.
- Azure DevOps and GitHub both work; a tracker call that fails leaves the use unended and is tried again later.
- Telemetry gets counts only; `docs/telemetry.md` stays in sync.
- Each task: failing test first, then code, then commit. `npm run typecheck` and `npm run lint` pass. Format only your own files with `npx oxfmt <files>`.
- The change note is a new file in `docs/changes/`; nothing is added to `CLAUDE.md`.

## Review Focus

1. A page was changed or removed between giving and Finish: its step numbers no longer fit. Expected: a use names steps only when the given step count equals the page's now; else the way is counted as used without steps.
2. Two computers work on the same item: both write a use for one work key. Expected: the record counts that work once (the file with an end wins; else the newest).
3. The model claims a step with lines that do not exist, or only cites what the person typed. Expected: a step needs at least one existing `Ran` line or agent line; a claimed way that was not given is dropped.
4. A task is finished with "Learn from how I worked" unticked, or its sessions are too short. Expected: no use, no error, nothing watched.
5. The pull request is opened after Finish, has several repositories, or the tracker is unreachable for days. Expected: the worst end of all its pull requests; unreachable = tried again; after 60 days it stops.

---

### Task 1: The record's model and the use files

**Files:**
- Modify: `src/shared/ways.ts`, `src/main/brain/ways/store.ts`, `src/main/brain/projectGuard.ts` (or where `sources/ways/` is denied to jobs), `src/main/brain/share/merge.ts`, `src/main/brain/templates.ts` (deny lines only if the denial lives there)
- Test: `src/shared/ways.test.ts`, `src/main/brain/ways/store.test.ts`, `src/main/brain/share/merge.test.ts`, the guard's test

**Interfaces — Produces:**

```ts
// src/shared/ways.ts
export const WAY_USES_DIR = 'sources/way-uses/';
export const isWayUseFile = (rel: string): boolean;
export const WAY_RECORD = { proven: 3, doubt: 3, watchDays: 60 } as const;
export type WayEnd = 'good' | 'mixed' | 'bad';
export const WayUseSchema; // z.object below
export type WayUse = {
  format: 1; work: string; title: string; at: string; install: string;
  by: 'person' | 'bot';
  /** steps: 1-based numbers of the steps followed; of: how many steps the way had; [] and of 0 when not known per step. */
  ways: { page: string; steps: number[]; of: number }[];
  end: WayEnd | null; endAt: string | null;
};
export const useFile = (work: string, install: string): string; // sources/way-uses/<work>-<install8>.json
export type WayRecord = {
  used: number; good: number; mixed: number; bad: number; open: number;
  /** One entry per step of the way as it is now: in how many uses it was followed, out of those that say steps. */
  steps: { followed: number; of: number }[];
};
export type WayState = 'trying' | 'proven' | 'doubtful' | 'pinned' | 'removed';
export const wayRecord = (page: string, stepCount: number, uses: readonly WayUse[]): WayRecord;
export const wayState = (set: 'pinned' | 'removed' | null, uses: readonly WayUse[], page: string, changed: string | null): WayState;
// WayRow gains: record: WayRecord; changed: string | null
```

```ts
// src/main/brain/ways/store.ts
export async function readUses(dir: string): Promise<WayUse[]>; // one per work: with an end first, else newest `at`
export async function keepUse(git: GitClient, dir: string, use: WayUse): Promise<boolean>; // commits under WAYS_USED_MESSAGE; false when nothing changed
export async function endUse(git: GitClient, dir: string, work: string, install: string, end: WayEnd, at: string): Promise<boolean>;
```

- `WAYS_USED_MESSAGE = 'Brain: ways used'` in `brainCommits.ts`: person-free, in `NOT_A_JOB`, in History as "recorded how work went" (treat everywhere `WAYS_LEARNED_MESSAGE` is treated).
- A way's page gets `changed: <ISO date>` in its front matter, written by `saveWay` and by an accepted proposed change; `readWays` returns it. A page without it has `changed: null`.
- `wayState`: `set` wins; else doubtful when the last `WAY_RECORD.doubt` ended uses with `at` after `changed` are all bad (fewer than 3 = not doubtful); else proven when `good >= WAY_RECORD.proven`; else trying.
- `wayRecord.steps[i]` counts only uses whose `of` equals `stepCount`.
- Every existing caller of `wayState(set)` and every `switch` over `WayState` is brought along (typecheck finds them); screens show the two new states with the words of Task 6, for now any plain label.

- [ ] **Step 1:** tests for `wayRecord` and `wayState`: 3 good → proven; 3 good then 3 bad → doubtful; 3 bad before `changed`, none after → trying; pinned with 3 bad → pinned; two files for one work counted once with the ended one; step counts skip a use whose `of` differs.
- [ ] **Step 2:** run them, see them fail.
- [ ] **Step 3:** implement the model in `src/shared/ways.ts`.
- [ ] **Step 4:** tests for `readUses`/`keepUse`/`endUse` on a scratch git brain (a bad file is skipped; `keepUse` twice with the same content commits once; `endUse` on a missing file returns false), for the guard (a job's edit under `sources/way-uses/` is refused; the `ways` job's own commit passes), and for the merge (ended side wins; else newer `at`; no note file).
- [ ] **Step 5:** implement; run `npx vitest run src/shared/ways.test.ts src/main/brain/ways src/main/brain/share src/main/brain/projectGuard.test.ts`; typecheck; lint.
- [ ] **Step 6:** commit "Ways of working: a record per way, from use files".

### Task 2: A task remembers the ways it was given

**Files:**
- Modify: `src/shared/types.ts` (or where `Task` is declared), `src/main/brain/context.ts`, `src/main/tasks/taskSetup.ts`, the task store's schema
- Test: `src/main/brain/context.test.ts`, `src/main/tasks/taskSetup.test.ts`

**Interfaces — Consumes:** `relatedFor(...)` already returns `given: GivenWay[]`. **Produces:** `Task.ways?: { page: string; steps: number }[]` (the ways given in full or by name, with the step count at that moment), saved when the brain's context is written into `task.md`; for a bot's build task too. `appendBrainContext` returns the given ways to its caller.

- [ ] **Step 1:** tests: a task set up with two fitting ways stores both with their step counts; a task whose brain answered too late stores none; an older stored task without the field still loads.
- [ ] **Step 2:** see them fail. **Step 3:** implement. **Step 4:** run the two test files, typecheck, lint. **Step 5:** commit "Ways of working: a task remembers the ways it was given".

### Task 3: The look back says which steps were followed

**Files:**
- Modify: `src/main/brain/templates.ts` (skill `WAYS`, `TEMPLATES_VERSION` 24, a `USES_TEMPLATES = 24` gate beside `WAYS_TEMPLATES` in `src/shared/brain.ts`), `src/main/brain/ways/waysAnswer.ts`, `src/main/brain/ways/waysHooks.ts`, `src/main/brain/ways/WaysQueue.ts`, `src/main/sessions/workDigest.ts`, `src/main/ipc/handlers.ts` (`learnAtFinish`), the Implementer's lane where a build ends (`src/main/bots/implement/`)
- Test: `templates.test.ts`, `waysAnswer.test.ts`, `waysHooks.test.ts`, `WaysQueue.test.ts`, `workDigest.test.ts`, the lane's test

**Interfaces — Consumes:** Task 1's `WayUse`, `keepUse`; Task 2's `Task.ways`. **Produces:**

```ts
// WorkToLearn gains (both optional, so today's queue file still parses):
given?: { page: string; steps: number }[]; by?: 'person' | 'bot';
// waysAnswer's result gains:
used: { page: string; steps: number[] }[];
// the job's answer gains, beside "ways":
// "used":[{"page":"wiki/way-….md","steps":[{"n":1,"lines":[3,4]}]}]
```

- The job's prompt lists the given ways (page, when, numbered steps) under "Ways this work was given". The skill says: for each, name the steps that were really carried out, each with the numbers of the lines that show it; leave out a step that was only talked about; an empty list is a good answer.
- Check: the page must be in `given`; `n` within the given step count; at least one cited line exists and is a `Ran` line or a line of the agent (never only a Developer line). A way with no step left is not a use.
- When the given step count differs from the page's now, the use is kept as `{ steps: [], of: 0 }`.
- The hook writes the use with `keepUse` in the job's commit step, only when the brain's skills are at 24 or later and `used` is not empty. Work with nothing given asks nothing extra.
- A bot's build: when it reaches `opened`, `taken-over` or `let-go` and its task has `ways`, queue its work with `by: 'bot'` and the bot's own sessions. For `by: 'bot'` the digest takes sessions without typed turns, the prompt asks for `used` only, and any `ways` in the answer are thrown away unread.
- The skill's example stays valid: it is run through the real check in `templates.test.ts`.

- [ ] **Step 1:** tests for each check above with made-up digests; a `by: 'bot'` answer that also names a new way stages nothing; a brain on 23 records nothing; an old queue file parses.
- [ ] **Step 2:** see them fail. **Step 3:** implement. **Step 4:** run `npx vitest run src/main/brain src/main/sessions src/main/bots/implement`, typecheck, lint. **Step 5:** commit "Ways of working: the look back says which steps were followed".

### Task 4: Was a change asked on a pull request

**Files:**
- Modify: `src/main/trackers/Tracker.ts`, `src/main/trackers/azure/pulls.ts`, `src/main/trackers/github/pulls.ts`, their clients (`AdoClient.ts`, `GitHubClient`)
- Test: the two `pulls` test files (fake HTTP answers, as the neighbouring tests do)

**Interfaces — Produces:**

```ts
// PullsPart
ended(repo: <as state() takes it>, pull: PullRequestRef): Promise<
  | { status: 'active' }
  | { status: 'completed'; asked: boolean }
  | { status: 'abandoned' }
>;
```

- `asked` by the rule in "Decisions of this plan". Azure: threads with their comments' author id, `publishedDate` and type (system threads never count), reviewers' final votes, and the pull request's iterations for push times. GitHub: reviews (`CHANGES_REQUESTED`, `submitted_at`), review comments and conversation comments (`user.type === 'Bot'` never counts), commits or `versions()` for push times.
- A comment by one of Shellie's bots (`isAnyBotComment(text)`) never counts.
- No comment text leaves the method.

- [ ] **Step 1:** tests per tracker: merged without comments → `asked: false`; a colleague's comment then a push → true; a colleague's comment and no push after → false; the author's own comment then a push → false; a Shellie bot's comment then a push → false; a standing "waiting" or "rejected" vote → true; abandoned; still active.
- [ ] **Step 2:** see them fail. **Step 3:** implement. **Step 4:** run `npx vitest run src/main/trackers`, typecheck, lint. **Step 5:** commit "Trackers: how a pull request ended, and whether a change was asked".

### Task 5: The end reaches the record

**Files:**
- Create: `src/main/brain/ways/ends.ts`, `src/main/brain/ways/ends.test.ts`
- Modify: `src/main/brain/ways/WaysQueue.ts` (a `watched` list in `ways.json`), `src/main/brain/ways/waysHooks.ts` (start watching when a use is kept), `src/main.ts` (run the pass), `docs/telemetry.md`

**Interfaces — Consumes:** `endUse`, `PullsPart.ended`, the task store, `BuildStore`. **Produces:**

```ts
// ends.ts
export type Watched = { brainId: string; work: string; taskId: string | null; buildId: string | null; since: string };
export function createEndsPass(d: {
  queue: WaysQueue; now: () => Date;
  task: (id: string) => Task | undefined;
  build: (id: string) => Build | undefined;
  ended: (task: Task, pull: PullRequestRef) => Promise<{ status: 'active' } | { status: 'completed'; asked: boolean } | { status: 'abandoned' }>;
  end: (brainId: string, work: string, end: WayEnd) => Promise<boolean>;
}): { run(): Promise<{ ended: number; left: number }> };
```

- The pass runs a few minutes after launch and then every hour while the app is open; one run at a time; a tracker failure leaves the use watched.
- The work's pull requests are the task's own and its extra workspaces', or the build's. All merged and none asked → `good`; all merged and one asked → `mixed`; one abandoned → `bad`; any still active → wait.
- A build in `taken-over` → `bad` at once, whatever its pull requests say. A task that was discarded (gone from the store), or done without any pull request for 7 days → stop watching, no end.
- After `WAY_RECORD.watchDays` → stop watching.
- Telemetry `brain.ways.end` with `{ end, by }` only.

- [ ] **Step 1:** tests for each rule with fakes, and that two runs never write an end twice.
- [ ] **Step 2:** see them fail. **Step 3:** implement and wire. **Step 4:** run `npx vitest run src/main/brain/ways`, typecheck, lint. **Step 5:** commit "Ways of working: how the work ended reaches the record".

### Task 6: What agents are given follows the record

**Files:**
- Modify: `src/main/brain/ways/offer.ts`, `src/main/brain/ontology/related.ts` if it ranks, `src/main/bots/brainFolder.ts` only if wording lives there
- Test: `offer.test.ts`, `context.test.ts`

- Order: pinned, proven, trying, each ranked among its own kind as today. Doubtful and removed are never given, to a person's agent or a bot.
- In the text: a pinned or proven way stands under "How work goes well here"; a trying one under "Worth trying"; the existing bot rules (outside steps, loose ways) stay untouched.
- The limits stay 3 in full and 5 by name.

- [ ] **Step 1:** tests: a proven way with a weaker match goes before a trying one; a doubtful way is left out for both a person's agent and a bot; a pinned way with 3 bad ends is still given.
- [ ] **Step 2:** see them fail. **Step 3:** implement. **Step 4:** run the tests, typecheck, lint. **Step 5:** commit "Ways of working: proven ways first, doubtful ones not at all".

### Task 7: The record on the tab, the real run, the note

**Files:**
- Modify: `src/renderer/components/brain/ways/WayCard.tsx`, `BrainWays.tsx`, `src/renderer/brain.css`, `src/main/brain/ways/realWays.test.ts`, `docs/telemetry.md`
- Create: `docs/changes/2026-12-24-ways-measure.md`
- Test: `BrainWays.test.tsx`

- A card shows its state in words: "Worth trying", "Proven", "Doubtful: not given to agents until someone changes it", "Pinned", "Removed".
- Under the steps one line with a `HelpTip`: "Used in 6 tasks: 4 accepted as they were, 1 after changes, 1 not accepted, 0 still open." The tip: "A task counts when at least one step was followed in it. How it ended is how its pull request ended: merged with no change asked, merged after a change was asked, or closed without merging. A bot's work that a person took over counts as not accepted. This is a hint, not proof: the whole task's end is counted for every way followed in it."
- Beside each step, when the way was used: "followed 5 of 6". No figure when it was never used; never a percentage.
- The list is ordered pinned, proven, trying, doubtful, removed.
- The real run (`SHELLIE_REAL_WAYS=claude-code:haiku`, made-up session) gets a second case: the work was given the invoice way; the session carries out three of its four steps and only talks about the fourth; the use names the three. Run it up to three times and report each run, seconds and tokens.
- Screenshots of the tab at 1280 wide, light and dark, on made-up data with every state, looked at before the task is called done.
- The change note: how it works, what was verified with exact counts, what was not (Windows, OpenCode, the real app, real pull requests on both trackers), known gaps.

- [ ] **Step 1:** tests for the card's line, the step figures and the order. **Step 2:** see them fail. **Step 3:** implement. **Step 4:** `npm test` beside typecheck and lint; the real run; the screenshots. **Step 5:** commit "Ways of working: the record on the tab", then the note.
