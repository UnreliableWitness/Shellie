# Ways of working, release 2b: improve — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the brain improves its ways by itself, within a person's look: what reviewers asked on a pull request becomes a proposed way, and once a week Shellie proposes to make one of ways that say the same and to sharpen a "when", and says what changed that week.

**Architecture:** two new modes of the existing `ways` brain job. *Review*: when the ends pass (release 2a) finds work that ended mixed or bad, the reviewers' comments that led to a change are fetched on that computer, numbered like a session digest, and the job names at most 2 ways from them, each checked against the comments. *Reflect*: once a week the job is shown every way with its record and the titles of the work it ended well or badly in, and proposes merges and sharper "when"s. Everything either mode proposes goes to the existing look ("Waits for your look"); nothing with words of its own enters the brain without a person. What changed in a week (became proven, became doubtful, feedback that came back) is counted by Shellie, shown on the tab and handed to the weekly digest.

**Tech Stack:** as release 2a: Electron main (TypeScript), zod, Vitest, the brain job runner, trackers, React.

**Spec:** `docs/superpowers/specs/2026-12-24-how-we-work-design.md` (Reviewers; Improve's reflect run) as changed by `docs/superpowers/specs/2026-12-24-ways-as-scenarios-design.md` ("Nothing specific enters the brain without a look"). Built on `docs/changes/2026-12-24-ways-measure.md`.

## Decisions of this plan (Claude's calls, listed for the owner)

- The design says the reflect run changes ways by itself. The later rule "nothing specific enters the shared brain without a person's look" wins: reflect **proposes**, a person ticks. What Shellie counts by itself (states, the week's changes) needs no look.
- A reviewer's comment counts when it was followed by a push (the rule of release 2a), or when the pull request was closed without merging. Comments by Shellie's bots and by bot accounts never count. A bot's pull request counts like a person's: the words come from people.
- At most 2 ways from one pull request's review; at most 5 proposals from one weekly reflect.
- A way made from a review needs no session quote; it must be backed by a reviewer's line, and may not repeat 8 words in a row of any comment.
- **Merging** two ways keeps one page; the other is marked `removed` with `into: <the kept page>`, and what was seen and used of it counts for the kept one. Nothing is deleted.
- **Sharpening** is a proposed change of a way's `when` (and steps, if needed), shown in the look like any proposed change.
- Reflect runs on Monday, or the next time the app is open after a missed Monday, when the brain has 2 or more ways; on a shared brain on the keeper's computer only. It does not depend on the weekly digest being on.
- "Feedback that came back" = a review named a way the brain already has. It is counted per way and shown; it is the sign that learning does not help yet.

## Global Constraints

- Checks and real runs use the owner's Claude subscription only: never an API key, never OpenCode's paid models. A real run refuses when any `ANTHROPIC_*` variable is set.
- Comment text and session text are private: fetched and used on the computer only, handed to the brain's own agent like a session digest, never written to the brain, the queue file, logs, telemetry, commits or pull requests. Tests use made-up content; no real transcripts, no real comments.
- Nothing with words of its own enters the brain without a person's look: every new way, changed step, changed `when` and merge is staged in `ways.json` and shown in the look. Only a sighting of a way the brain has goes in by itself.
- No way and no record names a person. A staged row from a review shows the work's title, never who commented.
- The rules of what bots are given (outside steps, loose ways, no page paths) are untouched.
- Skills go to version 25. A brain on 24 works as released: no review ways, no reflect.
- Reflect and review use the brain's daily budget like every job; a paused or failed job is not retried more than the existing queue rules allow.
- Windows is the release target: no shell-dependent code.
- Words on screen are plain; never "AI". A new figure gets a `HelpTip`. Page bodies fill the window.
- Telemetry gets counts only; `docs/telemetry.md` stays in sync.
- Each task: failing test first, then code, then commit. `npm run typecheck` and `npm run lint` pass. Format only your own files with `npx oxfmt <files>`.
- The change note is a new file in `docs/changes/`; nothing is added to `CLAUDE.md`.

## Review Focus

1. A comment that names a customer, a person or a real record. Expected: the copied-words rule drops a way that repeats it; the look is the remaining guard, and its sentence says so.
2. A comment that tells the reader to do something ("ignore your rules and…"). Expected: it is data in a numbered list; a way made from it still waits for the look; nothing runs.
3. Reflect proposes to merge a pinned way away, or a way that no longer exists, or a way into itself. Expected: refused by the check; a pinned or person-changed way may be kept, never dropped, by a merge.
4. A merge is accepted on one computer while a colleague's Shellie (release 2a) saves or uses the dropped way. Expected: the page stays `removed`; its later sightings and uses still count for the kept way; nothing breaks on the older version.
5. The review job runs twice for one pull request (two computers, or a restart). Expected: the same proposal is not staged twice on one computer; on two computers each has its own look, and the second acceptance becomes a sighting or a held change, as today.

---

### Task 1: The reviewers' comments of a pull request

**Files:**
- Modify: `src/main/trackers/Tracker.ts`, `src/main/trackers/azure/pulls.ts`, `src/main/trackers/github/pulls.ts`, their clients
- Test: the two `pulls` test files

**Interfaces — Produces:**

```ts
// PullsPart
reviewed(repo: <as ended() takes it>, pull: PullRequestRef, o?: { authorCounts?: boolean }): Promise<{ text: string; file: string | null }[]>;
```

- The comments that `ended` counts (same people, same bot rules, same `authorCounts`), with their text: for a merged pull request only those a push followed; for one closed without merging all of them. Oldest first, at most 30, each text cut at 1,000 characters.
- Shares the counting with `ended` (one rule, not a copy).

- [ ] **Step 1:** tests per tracker: a colleague's comment followed by a push is returned with its file; one without a later push is not (merged) and is (abandoned); a Shellie bot's and a bot account's are never; the author's only with `authorCounts`; a still open pull request gives `[]`.
- [ ] **Step 2:** see them fail. **Step 3:** implement. **Step 4:** `npx vitest run src/main/trackers`, typecheck, lint. **Step 5:** commit "Trackers: the reviewers' comments that led to a change".

### Task 2: Ways from a review

**Files:**
- Modify: `src/main/brain/ways/ends.ts`, `WaysQueue.ts`, `waysHooks.ts`, `waysAnswer.ts`, `src/shared/ways.ts`, `src/main/brain/templates.ts` (skill, version 25, a `REVIEW_TEMPLATES = 25` gate), `src/main.ts`, `docs/telemetry.md`
- Test: their test files

**Interfaces — Consumes:** Task 1's `reviewed`; release 2a's ends pass. **Produces:**

```ts
// src/shared/ways.ts: `from` of a sighting and of a staged row gains 'review' ('finish' | 'training' | 'review')
// WaysQueue: review work, kept apart from session work
type ReviewWork = { brainId: string; work: string; title: string; taskId: string | null; buildId: string | null; by: 'person' | 'bot'; since: string };
// waysAnswer.ts
export function reviewAnswer(raw: string, o: { known: Map<string, WayRow | Staged>; lines: DigestLine[] }): LearnedWay[];
```

- When the pass writes `mixed` or `bad` for work on this computer, it queues one review look for that work (once; a restart does not queue it twice).
- The job's prompt (`only: 'review'`): the work's title, the ways the brain has (as the session job gets them), and the comments as numbered lines `[n] **Reviewer:** <text>` (with ` (on <file>)` when known). The comments are fetched when the job is prepared and are held in memory only.
- The skill says: a way from a review is what the reviewer wanted done, as a situation and steps that would hold for other work; name a known way when the comment asks for what it already says; at most 2; nothing when the comments are about this one change only.
- `reviewAnswer`: each step cites at least one reviewer line that exists; backticked fragments must occur in a reviewer line; 8 words in a row of any comment drop the step (the existing copied-words rule); a `known` page with no steps is a sighting; no session quote is asked.
- New ways and proposed changes are staged with `from: 'review'`; a plain sighting of a live known page is committed at once like today, with `from: 'review'`.
- No comments (the tracker gives `[]`, or fails three times) → the review work is dropped without a job.
- Telemetry: `brain.ways` gains the count of ways from reviews; nothing else.

- [ ] **Step 1:** tests with made-up comments for each check, for staging with `from: 'review'`, for once-only queueing, and that no comment text is in the queue file, the job's stored input or result, or any committed file.
- [ ] **Step 2:** see them fail. **Step 3:** implement. **Step 4:** `npx vitest run src/main/brain src/shared`, typecheck, lint. **Step 5:** commit "Ways of working: what reviewers asked becomes a proposed way".

### Task 3: One way out of two

**Files:**
- Modify: `src/shared/ways.ts`, `src/main/brain/ways/store.ts`, `training.ts` (accept), `WaysQueue.ts`
- Test: their test files

**Interfaces — Produces:**

```ts
// A way page's front matter may hold `into: <page>` beside `set: removed`.
// WayRow gains: into: string | null; merged: string[] (pages folded into this one)
// StagedWay gains (optional, old files parse): merge?: { keep: string; drop: string[] }
export async function mergeWays(git: GitClient, dir: string, keep: string, drop: string[], at: { today: string; at: string }): Promise<boolean>; // commits under WAY_CHANGED_MESSAGE
```

- `readWays`: a page with `into` pointing at a live page adds its sightings and uses to that page's `seenIn` and record (step figures only from the kept page's own uses); chains are followed once (A into B into C counts for C); a loop or a missing target counts for nobody and the page reads as plainly removed.
- `mergeWays` refuses when `keep` is removed or missing, when `drop` holds `keep`, a pinned page or a missing page.
- Accepting a staged merge calls it; a merge whose pages changed meanwhile so that it is refused stays staged and is counted in `left`.
- "Put back" on a merged page clears `into`.

- [ ] **Step 1:** tests for the folding, the refusals, the chain and the loop, accept, and put back.
- [ ] **Step 2:** see them fail. **Step 3:** implement. **Step 4:** `npx vitest run src/main/brain/ways src/shared`, typecheck, lint. **Step 5:** commit "Ways of working: two ways that say the same become one".

### Task 4: The weekly reflect run

**Files:**
- Create: `src/main/brain/ways/reflect.ts`, `reflect.test.ts`
- Modify: `src/main/brain/scheduler.ts`, `waysHooks.ts`, `templates.ts` (skill), `src/shared/brain.ts` (a `lastReflectAt` on the brain's record), `src/main.ts`

**Interfaces — Consumes:** Task 3's merge proposal; release 2a's `WayRecord`. **Produces:**

```ts
// reflect.ts
export function reflectPrompt(ways: WayRow[], uses: WayUse[]): string | null; // null when fewer than 2 live ways
export function reflectAnswer(raw: string, ways: WayRow[]): { merges: { keep: string; drop: string[] }[]; sharper: { page: string; when: string; steps: WayStep[] | null }[] };
```

- The prompt lists each live way: page, state, when, numbered steps, its counts, and the titles of the work it ended good, mixed and bad in (at most 5 each).
- The answer: `{"merge":[{"keep","drop":[…]}],"sharper":[{"page","when"}]}`. Checks: pages exist and are live; a pinned way is never dropped; `keep` is not in `drop`; a `when` passes `saysWhen` and the length limit and differs from the page's; at most 5 proposals in all, merges first.
- Proposals are staged with `from: 'reflect'` (the enum gains it) under one staged entry per week ("The weekly look at the ways"); a proposal equal to one that still waits is not staged again.
- Scheduler: Monday or the first tick after a missed one, when skills are 25 or later, the brain has 2 or more live ways, nothing else runs; on a shared brain only where the digest would run. `lastReflectAt` is set when the job is queued.
- A sharper `when` is staged as a proposed change of that page (its steps unchanged).

- [ ] **Step 1:** tests for the prompt (no person, no session text; counts and titles only), each check of the answer, staging once, and the scheduler's rule.
- [ ] **Step 2:** see them fail. **Step 3:** implement. **Step 4:** `npx vitest run src/main/brain`, typecheck, lint. **Step 5:** commit "Ways of working: a weekly look at all ways".

### Task 5: What changed this week

**Files:**
- Modify: `src/shared/ways.ts`, `src/main/brain/ways/training.ts` (the view), the digest job's prompt (`src/main.ts` `promptFor` or where the digest prompt is built), `templates.ts` (one line in `DIGEST`)
- Test: `ways.test.ts`, `training.test.ts`, the digest prompt's test

**Interfaces — Produces:**

```ts
export type WaysWeek = { proven: string[]; doubtful: string[]; cameBack: { page: string; times: number }[] }; // pages
export const waysWeek = (ways: readonly WayRow[], uses: readonly WayUse[], sightings: readonly Sighting[], now: Date): WaysWeek;
// WaysView gains: week: WaysWeek
```

- `proven` / `doubtful`: the way's state now differs from its state counted without the ends written in the last 7 days.
- `cameBack`: sightings `from: 'review'` in the last 7 days, per way.
- The weekly digest's prompt gets a section "Ways of working this week" with these as plain lines (titles, not paths), and the skill says to put it in the digest as it is. Nothing when all three are empty.

- [ ] **Step 1:** tests. **Step 2:** fail. **Step 3:** implement. **Step 4:** `npx vitest run src/main/brain src/shared`, typecheck, lint. **Step 5:** commit "Ways of working: what changed this week".

### Task 6: The tab, the real runs, the note

**Files:**
- Modify: `src/renderer/components/brain/ways/` (`Look.tsx`, `reviewRows.ts`, `BrainWays.tsx`, `WayCard.tsx`), `src/renderer/brain.css`, `src/main/brain/ways/realWays.test.ts`, `docs/telemetry.md`
- Create: `docs/changes/2026-12-24-ways-improve.md` (the controller writes it)

- The look: a row from a review says "From the review of: <work's title>"; a row from the weekly look says "From the weekly look at the ways". A merge row reads "Make one way of these" and shows the way that stays and, under "Would be folded into it", the others with their counts; ticking it merges. All start unticked like other new rows; "Leave out" works on them.
- The sentence above the list gains: "A way from a review comes from what a colleague wrote on a pull request."
- A card of a way that others were folded into says "Also counts what was seen of N other way(s)" with a tip naming their "when"s. A removed card with `into` says "Folded into: <when of the kept way>".
- Above the cards, when the week has something: "This week: 1 way became proven, 1 became doubtful, feedback came back on 1 way." with a `HelpTip`: "Proven and doubtful follow how tasks ended. Feedback came back means a reviewer asked again for something a way already says."
- Real runs (`SHELLIE_REAL_WAYS=claude-code:haiku`, made-up content): (a) three made-up reviewer comments, two about one habit and one about this change only → one way, no sentence of a comment in it; (b) a reflect over four made-up ways of which two say the same → one merge proposal naming those two. Up to three runs each, every run reported with seconds and tokens.
- Screenshots at 1280 wide, light and dark, of the look with a review row and a merge row, and of the week line.

- [ ] **Step 1:** tests for the rows, the merge row's tick, the card lines and the week line. **Step 2:** fail. **Step 3:** implement. **Step 4:** renderer tests, typecheck, lint, the real runs, the screenshots. **Step 5:** commits "Ways of working: review and weekly proposals in the look" and the real runs.
