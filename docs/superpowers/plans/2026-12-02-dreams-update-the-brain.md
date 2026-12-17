# Dreams Update the Brain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A dream also proposes fixes, new pages, decisions and conflicts for the project's brain, from task sessions and merged code, reviewed on the same dream result and added with "Add to the brain".

**Architecture:** The dream runner gets a second worktree (of the brain, on its own `dream/<id>` branch) beside the repo's. One propose and one check run of OpenCode see both; the report carries brain proposals (kinds `new-page`, `changed-page`, `fix-page`, `conflict`) whose files are brain-relative. Each passing brain proposal is one `Brain: dream: …` commit on the brain's dream branch. `dream:toBrain` cherry-picks the kept ones onto the brain under its lock, writes a dream note source, raises kept conflicts, and the result closes when both groups are done.

**Tech Stack:** Electron main (Node, TypeScript), zod, git via `GitClient`, OpenCode 1.19.3, React renderer, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-dreams-update-the-brain-design.md` (read it with this plan; section numbers below are the spec's). Background: `docs/changes/2026-11-20-dreams.md`, `2026-11-21-dream-ending.md`, `2026-11-28-dream-ask-memory.md`, `2026-11-10-brain-settle-conflicts.md`, `2026-11-13-shared-brains.md`.

## Global Constraints

- Every git call through `GitClient` with the dream's `unattendedConfig` (hooks off, `core.longpaths=true`); every path through `path`/`Platform` helpers. No `/`-joined paths, no shell.
- Failure reasons are fixed phrases (new ones listed per task); never session text, paths, values or git's own errors.
- Session text, brain text and diffs are customer material: written only into the dream's data folder, never logged.
- A dream's agent writes only `wiki/**` in the brain worktree; Shellie alone writes `sources/`, `index.md`, `log.md`, `brain/`, `book.json`.
- Brain commits Shellie makes for a dream have subjects starting `Brain: dream: ` (`DREAM_PREFIX` in `brainCommits.ts`).
- Only code merged into the repo's PR target is material (`tasks/<name>.code.md`); unmerged tasks get none.
- Evidence: rule proposals need a developer quote (unchanged); brain proposals need a developer quote **or** a verified commit; an agent quote alone never.
- The dream note holds only titles, developer quotes, commit subjects and short hashes with task names: no other session text, no diffs.
- Page source types that make a contradiction a `conflict` rather than a fix: `sow`, `deck`, `doc`, `transcript`, `wiki-page` (`DOCUMENT_SOURCE_TYPES`).
- `DREAM_PROMPT_VERSION` becomes 5. `MAX_PROPOSALS` stays 3 (repo); `MAX_BRAIN_PROPOSALS = 5`.
- Code material caps: `CODE_TASK_MAX = 40_000` characters per task file, `CODE_TOTAL_MAX = 200_000` for all code files of one dream (later tasks get the stat only, with a line saying the diff was left out).
- Turning the brain tick on is a widening (needs the confirmation tick); turning it off applies at once. Nothing turns on by itself.
- Checks: `npm test`, `npm run typecheck`, `npm run lint` (oxfmt formatting). Under load the full `npm test` can time out; run touched files first.

## Review Focus

1. **The brain moved on during the night** (a capture, a colleague's sync, a hand edit of the same page): Add to the brain must cherry-pick what still applies, skip the rest with "The page changed since", and never leave the brain mid-cherry-pick or with someone's edit swept into a dream commit. Pinned in Task 8.
2. **A shared brain**: the brain worktree must not be what sync pushes, and a `dream/…` branch must never reach the brain's remote; the sweep must remove brain dream branches no result names. Pinned in Tasks 5 and 8.
3. **A dream whose brain is gone or archived between run and review** (brain removed, archived, or its folder missing): the result stays reviewable for the repo group, Add to the brain refuses with "The brain is not there any more", and Discard still cleans the brain worktree if the folder exists. Pinned in Task 8.
4. **A squash-merged or rebased task**: its code must still be found (`Merged PR <id>:` squash commit, or the branch's commits as ancestors), and a task merged without new turns must start a dream (brain part only). Pinned in Tasks 3 and 4.
5. **The agent writing outside `wiki/`** in the brain worktree (index.md, sources/, a page in `brain/`): reverted after the run and never in a commit; and edit attempts outside both worktrees still refused. Pinned in Tasks 5 and 6.

---

### Task 1: Shared types and settings

**Files:**
- Modify: `src/shared/dreams.ts`, `src/shared/brain.ts`
- Test: `src/shared/dreams.test.ts`, `src/shared/brain.test.ts`

**Interfaces:**
- Produces:
  - `DREAM_PROPOSAL_KINDS` gains `'new-page' | 'changed-page' | 'fix-page' | 'conflict'`; `BRAIN_PROPOSAL_KINDS` (those four) and `isBrainKind(kind): boolean`.
  - `DreamRepoSchema` gains `brain: z.boolean().default(false)`.
  - `DreamEvidenceSchema`: `who` enum gains `'commit'`; new optional `commit: { sha: string (40 hex), subject: string }`. A commit evidence has `quote: ''`.
  - `DreamConflictSchema` = `{ page, question, claims: { a: ConflictClaim, b: ConflictClaim }, suggestion: { pick, reason } | null }` (reuse `ConflictClaimSchema` from brain.ts; export it).
  - `DreamProposalSchema` gains `target: z.enum(['repo','brain']).default('repo')` and `conflict: DreamConflictSchema.optional()`; a `conflict` proposal has `files: []` and `commit: ''`.
  - `DreamResultSchema` gains `brain: DreamBrainPartSchema.nullable().default(null)` with `DreamBrainPart = { brainId, brainName, worktreePath, branch, baseSha, note: string /* sources/<date>-dream-<repo>-<id>.md */, done: { at, added: number, skipped: number } | null }`, and `repoDone: z.object({ as: 'pr'|'pushed'|'task', pr?, branch?, taskName? }).nullable().default(null)`.
  - `DreamRepoStateSchema` gains `brainSince: z.string().nullable().default(null)` and `merged: z.record(z.string(), z.string()).default({})` (task id → merge sha already dreamt).
  - Journal `closed` gains `brain: z.object({ added: number, skipped: number }).optional()`; `as` gains `'brain'` (closed by Add to the brain alone).
  - `widenings` adds `"<repo> may now also propose updates to the <brain> brain"` when `brain` turns true on an on repo; `widenings(prev, next, nameOf, brainNameOf?: (repoId) => string | null)`.
  - `confirmSentence(d, repoNames, brainNames: string[])`: when non-empty appends `" And the pages of the <A, B> brain(s)."` after the sessions sentence.
  - `SourceTypeSchema` gains `'dream'`; `DOCUMENT_SOURCE_TYPES: ReadonlySet<SourceType>` in brain.ts.

- [ ] **Step 1: Write failing tests** in `dreams.test.ts`: `it('reads an older result with no brain part')` (parse a stored result without `brain`/`repoDone`/`target` → `brain === null`, `repoDone === null`, every proposal `target === 'repo'`); `it('lists the brain tick as a widening')` (prev `{on:true, folders:['.apm'], brain:false}` → next `brain:true` gives `['Portal may now also propose updates to the Portal brain']`); `it('narrowing the brain tick is no widening')`; `it('names the brain in the sentence')` expecting the sentence to end `"…is sent to that model. And the pages of the Portal brain."`; `it('accepts commit evidence with an empty quote')`, `it('refuses a commit that is not 40 hex')`. In `brain.test.ts`: `'dream'` parses as a `SourceType`.
- [ ] **Step 2:** Run `npx vitest run src/shared/dreams.test.ts src/shared/brain.test.ts` — expect FAIL.
- [ ] **Step 3:** Implement the schema changes above. Renderer lists of source types (`src/renderer/components/brain/…` that switch on `SourceType`) get a `dream` label "Dream note"; the composer must not offer it (it is Shellie's own). Fix every exhaustive switch the typecheck reports.
- [ ] **Step 4:** Run the two test files, then `npm run typecheck` — expect PASS.
- [ ] **Step 5:** Commit `Dreams: types for brain proposals`.

### Task 2: Raised conflicts in conflicts.json

**Files:**
- Modify: `src/main/brain/conflicts.ts`, `src/main/brain/health.ts` (where `listConflicts` is called), `src/main/brain/brainCommits.ts`
- Test: `src/main/brain/conflicts.test.ts`, `src/main/brain/brainCommits.test.ts`

Why: a lint replaces `state.findings` for the pages it checks, so a conflict a dream put there could vanish unsettled. Shellie keeps dream conflicts in its own file instead.

**Interfaces:**
- Produces: conflict record gains `raised: { finding: BrainFinding /* kind 'contradiction' | 'scope-change', with `conflict` */, by: 'dream', at: string }` (optional). `raiseConflicts(git, dir, findings: BrainFinding[], message: string): Promise<void>` (via `saveConflicts`). `listConflicts(findings, file, now)` treats `file.conflicts[id].raised.finding` as one more finding (state findings win on the same id). `DREAM_PREFIX = 'Brain: dream: '`; `isPersonFree` true for subjects starting with it.
- [ ] **Step 1: Failing tests:** `it('lists a raised conflict as open')`; `it('keeps a raised conflict after a lint replaced the findings')` (state findings empty, raised present → open has it); `it('hides a raised conflict once settled')`; `it('a lint finding of the same id wins')`; `isPersonFree('Brain: dream: Invoices are rounded per line') === true`.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement. A dream conflict's finding kind is `scope-change` when claim `a`'s page cites a `sow` source, else `contradiction` (decided in Task 8, not here).
- [ ] **Step 4:** Run `npx vitest run src/main/brain/conflicts.test.ts src/main/brain/brainCommits.test.ts src/main/brain/health.test.ts` — PASS.
- [ ] **Step 5:** Commit `Brain: conflicts a dream raised stay until settled`.

### Task 3: Merged code of a task

**Files:**
- Create: `src/main/dreams/taskCode.ts`
- Test: `src/main/dreams/taskCode.test.ts` (real temporary git repos, as `dreamGit.test.ts` makes them)

**Interfaces:**
- Produces:
  - `type TaskCode = { mergeSha: string; commits: { sha: string; subject: string; date: string }[]; stat: string; diff: string }`.
  - `mergedCode(git: GitClient, repoPath: string, o: { targetRef: string /* refs/remotes/origin/main or refs/heads/main */; branch: string; baseSha: string | null; prId: number | null; config: string[] }): Promise<TaskCode | null>`. Order: (1) the branch tip (local `refs/heads/<branch>`, else `refs/remotes/origin/<branch>`) is an ancestor of the target → commits `baseSha..tip` (or `merge-base..tip`), `mergeSha` = the first commit on the target's first-parent line that contains the tip; (2) else `prId` given → the newest commit on the target whose subject starts `Merged PR <prId>:` (Azure DevOps' merge and squash subject); its diff is `<sha>^1..<sha>`; (3) else null. Unmerged → null.
  - `renderCode(label: string, code: TaskCode, room: number): { text: string; used: number }`: heading, commit list (full sha, date, subject), `stat`, then the diff cut to `min(CODE_TASK_MAX, room)` with a closing line `(diff cut here)`, or `(diff left out: too much code tonight)` when `room` is under 2 000.
  - `CODE_TASK_MAX = 40_000`, `CODE_TOTAL_MAX = 200_000`. Diff excludes binaries (`--no-binary`/numstat `-` rows listed in the stat only) and `:(exclude)` pathspecs for `**/package-lock.json`, `**/pnpm-lock.yaml`, `**/yarn.lock`, `**/*.min.js`, `**/dist/**`.
- [ ] **Step 1: Failing tests:** `'finds a merge-commit merge'`, `'finds a fast-forward (rebased) merge'`, `'finds a squash by its Merged PR subject'`, `'is null for an unmerged branch'`, `'is null for a deleted branch without a PR id'`, `'leaves lock files out of the diff but in the stat'`, `'cuts a long diff and says so'`, `'renders only the stat when no room is left'`.
- [ ] **Step 2:** Run `npx vitest run src/main/dreams/taskCode.test.ts` — FAIL.
- [ ] **Step 3:** Implement with `git.run` calls (`merge-base --is-ancestor`, `log --format=%H%x00%cI%x00%s`, `diff --stat`, `diff`), each with a 120 s timeout like `writeChangesDiff`.
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit `Dreams: find a task's merged code`.

### Task 4: Material with code, merge marks and the catch-up

**Files:**
- Modify: `src/main/dreams/material.ts`, `src/main/dreams/scheduler.ts` (material read), `src/main/dreams/startDreams.ts` (deps wiring), `src/main/dreams/DreamStore.ts`
- Test: `src/main/dreams/material.test.ts`, `src/main/dreams/scheduler.test.ts`, `src/main/dreams/DreamStore.test.ts`

**Interfaces:**
- Consumes: `TaskCode`, `renderCode` (Task 3); `DreamRepoState.merged`, `brainSince` (Task 1).
- Produces:
  - `TaskSessions` gains `code: TaskCode | null` (filled by the deps; null when unmerged or the repo's brain tick is off).
  - `type DreamMode = 'both' | 'brain-only' | 'repo-only'`.
  - `pickMaterial(all, covered, o: { merged: Record<string,string>; brain: boolean; catchUp: boolean }): Material` where `Material` gains `mode: DreamMode` and `mergedMarks: Record<string,string>`; each task gains `why: ('turns' | 'merged')[]`. Rules: a task is picked for `turns` as today; with `brain`, also for `merged` when `code && merged[taskId] !== code.mergeSha`; with `catchUp` (brain on, `brainSince === null`), the newest `MAX_DREAM_TASKS` tasks with any turn, all marked `merged`-style. Mode: `brain-only` for a catch-up or when no task is picked for `turns`; `repo-only` without `brain`; else `both`.
  - `writeMaterial` writes `tasks/<name>.code.md` for tasks with code (total under `CODE_TOTAL_MAX`, newest task first) and adds `, code: merged (<n> commits, tasks/<name>.code.md)` or `, code: not merged` to each index line.
  - `DreamStore.markMerged(repoId, marks: Record<string,string>)` and `DreamStore.setBrainSince(repoId, at: string)`.
  - Scheduler: the material read calls a new dep `codeOf(repoId, task): Promise<TaskCode | null>` only for tasks whose pulse says a pull request completed, or whose branch is gone, and only when the repo's brain tick is on and it has a brain; the hour's cache stays; `materialChanged` is also called when the pulse snapshot changes.
- [ ] **Step 1: Failing tests** (`material.test.ts`): `'picks a task merged since the last dream'`, `'does not pick a merge already dreamt'`, `'is brain-only when only merges are new'`, `'is repo-only when the brain tick is off'`, `'catch-up reads covered tasks once and is brain-only'`, `'writes a code file and names it in the index'`, `'stops diffing once the night is full'`. `scheduler.test.ts`: `'a merged task without new turns makes the repo ready'`. `DreamStore.test.ts`: `markMerged`/`setBrainSince` persist and older files read `merged: {}`, `brainSince: null`.
- [ ] **Step 2:** Run the three files — FAIL.
- [ ] **Step 3:** Implement. `codeOf` in `startDreams.ts` resolves the task's branch, `baseSha` and the newest completed PR id from the pulse store, the target with `baseBranch`, and calls `mergedCode`.
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit `Dreams: merged code and merges as material`.

### Task 5: The brain worktree and its permissions

**Files:**
- Modify: `src/main/dreams/dreamGit.ts`, `src/main/dreams/opencodeDream.ts`, `src/main/dreams/dreamRun.ts`, `src/main/dreams/startDreams.ts` (startup sweep)
- Test: `src/main/dreams/dreamGit.test.ts`, `src/main/dreams/opencodeDream.test.ts`, `src/main/dreams/startDreams.test.ts`

**Interfaces:**
- Produces:
  - `DreamMade` gains `brain: { dir: string; worktree: string | null; branch: string | null } | null`; `removeDream` removes the brain worktree (`git worktree remove --force` in `brain.dir`, then `worktree prune`) and deletes the brain branch, after the repo's, and tolerates a missing brain folder.
  - `addBrainWorktree(git, brainDir, o: { branch: string; path: string; config: string[] }): Promise<string /* HEAD sha */>`: branch from the brain's `HEAD`, never fetches, never touches the brain's own worktree, index or remote config. The branch is local only; `push` in the brain never names it (shared brains push `main` explicitly; assert in a test).
  - `dreamEnv(..., { brainWorktree?: string })` and `dreamPermission(worktree, dataDir, readOnly, brainWorktree?)`: `external_directory` allows `<brainWorktree>/**` (read); `edit` allows `<rel>/wiki/**` where `rel = relative(worktree, brainWorktree)` (e.g. `../brain`) placed after the `../**` deny and before the protected denies; read-only runs allow no brain edit. `dreamCall` passes `brainWorktree` through.
  - Brain worktree path: `<dreamsDir>/<repoId>/<id>/brain`.
  - Startup sweep: for each brain, removes `dream/…` branches and `<dreamsDir>/*/*/brain` worktrees no open result names (same rule as the repo sweep).
- [ ] **Step 1: Failing tests:** `'adds a brain worktree on a dream branch from HEAD'`; `'removeDream removes the brain worktree and branch too'`; `'removeDream survives a brain folder that is gone'`; `'the permission lets the dream edit brain wiki pages only'` (config JSON: `edit["../brain/wiki/**"] === 'allow'`, and it comes after `"../**": "deny"` in key order; no `../brain/**` allow in `edit`); `'the check run may not edit the brain'`; `'the sweep removes a brain dream branch no result names'`; `'a shared brain push never names a dream branch'` (spy on the push args in `BrainSync`).
- [ ] **Step 2:** Run the three files — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5: Live check (manual, OpenCode 1.19.3, `opencode/big-pickle`, the recipe in `docs/changes/2026-11-20-dreams.md` › Verified):** in a scratch repo worktree plus a scratch brain worktree laid out as above, ask the agent to write `../brain/wiki/x.md` (written), `../brain/index.md` (refused), `../brain/sources/y.md` (refused), and to read `../brain/SCHEMA.md` (read). Record the result as a comment block in `opencodeDream.ts` like the existing live checks. If OpenCode's edit patterns do not match `../brain/wiki/**`, stop and report: the brain worktree may need to move under the data folder.
- [ ] **Step 6:** Commit `Dreams: a brain worktree the dream may write wiki pages in`.

### Task 6: Prompts and report for brain proposals

**Files:**
- Modify: `src/main/dreams/prompts.ts`, `src/main/dreams/report.ts`
- Test: `src/main/dreams/prompts.test.ts`, `src/main/dreams/report.test.ts`

**Interfaces:**
- Produces:
  - Report schema: proposal gains `conflict` (shape of `DreamConflictSchema`, bounded strings) and evidence gains `commit: z.string().regex(/^[0-9a-f]{7,40}$/).optional()` with `quote` defaulting to `''`. `files` of a brain kind are brain-relative (`wiki/…`).
  - `MAX_BRAIN_PROPOSALS = 5`. `groupProposals(report, allowedChanged, checked, o: { target: 'repo' | 'brain' })` keeps only proposals of that target's kinds, caps at `MAX_PROPOSALS` or `MAX_BRAIN_PROPOSALS`, and lets `conflict` proposals through with no files (they never merge with others).
  - `proposePrompt({ dataDir, folders, mode, brain: { dir: string; note: string /* sources/… */; name: string } | null })` and `checkPrompt` likewise; `mode === 'brain-only'` says to make no rule, skill or agent proposal; `brain === null` leaves out the brain section (prompt identical to version 4's except the version).
  - Brain section (propose), in this order: read `<dir>/SCHEMA.md` and `<dir>/index.md` first and follow the schema for page names, frontmatter and links; write only under `<dir>/wiki/`; never `index.md`, `log.md`, `sources/`, `brain/`, `book.json`; add `<note>` to the `sources` frontmatter of every page you write or fix (keep the sources it had); look for a decision with its reason, a fact the merged code establishes (code files: `tasks/*.code.md`, only merged code), a page the work shows wrong or out of date (fix it in place), a lesson; a page whose `sources` include a source of type sow, deck, doc, transcript or wiki-page (read the source's frontmatter `content_type`) is never rewritten when the work contradicts it: write a `conflict` proposal with no file instead; brain evidence is a developer quote or a commit (`"commit": "<full sha from the code file>"`, `"quote": ""`); check claims against the repo worktree.
  - Check prompt gets `<dataDir>/brain-changes.diff` and judges brain proposals against the brain as it was: fail one that repeats or contradicts another page, breaks the schema, rewrites a document-backed page, or claims what its evidence does not show.
  - `DREAM_PROMPT_VERSION = 5`.
- [ ] **Step 1: Failing tests:** `report.test.ts`: `'reads a conflict proposal without files'`, `'reads commit evidence'`, `'refuses a commit that is not hex'`, `'groups brain and repo proposals apart with their own caps'`, `'never merges a conflict with another proposal'`. `prompts.test.ts`: `'names the dream note the pages must cite'`, `'says brain-only dreams make no rule proposals'`, `'leaves the brain out without a brain'`, `'tells the check run about brain-changes.diff'`, version is 5.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit `Dreams: prompts and report for brain proposals`.

### Task 7: The runner dreams into the brain

**Files:**
- Modify: `src/main/dreams/DreamRunner.ts`, `src/main/dreams/dreamGit.ts` (`writeChangesDiff` reused for the brain), `src/main/dreams/evidence.ts`, `src/main/dreams/startDreams.ts` (deps)
- Test: `src/main/dreams/DreamRunner.test.ts`, `src/main/dreams/evidence.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 3–6.
- Produces:
  - `DreamRunnerDeps` gains `brainOf(repoId: string): { id: string; dir: string; name: string } | null` (null when the tick is off, the repo has no brain, it is archived, or `shellieOutdated`) and `pickOptions(repoId): { merged, brain, catchUp }`.
  - `commitWho(sha: string, task: TaskSessions): DreamEvidence['commit'] | null` in `evidence.ts`: matches a full or ≥7-char prefix against `task.code.commits` (or `mergeSha`); returns the full sha and subject.
  - In `attempt`: with a brain, `addBrainWorktree` on `dream/<id>`; the note name `sources/<YYYY-MM-DD>-dream-<repo slug>-<id>.md`; after propose, `brain-changes.diff` via `writeChangesDiff` against the brain base; the read-only compare snapshots both worktrees; `splitAllowed(brainChanged, ['wiki'])` reverts the rest in the brain worktree; evidence: a brain proposal passes Shellie's check with a `you` quote or a verified commit; `findSecrets` on the added lines of a brain proposal's files fails it (counted in `removedByCheck`); repo and brain proposals grouped apart (Task 6); brain commits with subject `DREAM_PREFIX + title` (same 72-character rule as `commitSubject`) and `COMMIT_BODY`; conflict proposals stored with `commit: ''`, `files: []`, `target: 'brain'`. Proposal ids continue across both groups (`p1…`).
  - `settle`: `markMerged(repoId, material.mergedMarks)` with the marks; `setBrainSince` after a catch-up that ended `proposed` or `nothing`; any other outcome removes the brain worktree and branch too.
  - Journal entry `proposals` counts both groups.
  - New failure phrases: `'git could not create the brain worktree'`, `'git could not read the brain changes'`.
- [ ] **Step 1: Failing tests** (fake opencode as the existing runner tests use, real temp git repo **and** a real temp brain made with `scaffold`): `'proposes a brain page and commits it on the brain dream branch'` (result.brain set, brain branch has one `Brain: dream: ` commit touching only `wiki/`); `'reverts an index.md the dream wrote in the brain'`; `'keeps a brain proposal resting only on a merged commit'`; `'drops a brain proposal resting only on an agent quote'`; `'drops a brain proposal whose page holds a secret'`; `'stores a conflict proposal with no commit'`; `'a brain-only catch-up makes no repo proposal and sets brainSince'`; `'without a brain the dream is as before'` (result.brain null, prompt has no brain section); `'a failed dream removes the brain worktree and branch'`; `'the check run editing the brain fails the dream'`. `evidence.test.ts`: `commitWho` full, prefix, unknown.
- [ ] **Step 2:** Run `npx vitest run src/main/dreams/DreamRunner.test.ts src/main/dreams/evidence.test.ts` — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run — PASS (timing tests keep their 15 s `waitFor`).
- [ ] **Step 5:** Commit `Dreams: the runner proposes brain changes`.

### Task 8: Add to the brain, and the two endings

**Files:**
- Create: `src/main/dreams/toBrain.ts`
- Modify: `src/main/dreams/dreamHandlers.ts` (`dream:toBrain`, discard, pr/push/openAsTask closing), `src/shared/ipc.ts`, `src/preload.ts`, `src/main/dreams/DreamStore.ts` (`closeJournal` with `brain`)
- Test: `src/main/dreams/toBrain.test.ts`, `src/main/dreams/dreamHandlers.test.ts`

**Interfaces:**
- Consumes: `withBrainLock` (`state.ts`), `withBrainGit` (`gitMutex.ts`), `commitJobOutput` + `OUTSIDE_EDIT_MESSAGE` (`brainHandlers.ts`), `rebuildIndex`, `appendLog` (`context.ts`), `findSecrets`, `readState`/`writeState`, `raiseConflicts` (Task 2), `DREAM_PREFIX`.
- Produces:
  - `addToBrain(d: { git; brains: BrainStore; now; afterCommit: (brainId: string) => void }, r: DreamResult, repoName: string): Promise<{ added: string[] /* proposal ids */; skipped: string[] }>`. Steps, all inside `withBrainLock(dir, …, { busy })` then `withBrainGit`: commit dirty wiki/index/log/state as `OUTSIDE_EDIT_MESSAGE`; for each kept brain proposal with a commit, `git cherry-pick --no-commit <commit>`; on conflict `git cherry-pick --abort` (or `reset --merge`) and mark skipped, else keep staged; write the note (frontmatter `content_type: dream`, `source_url: shellie:dream/<repoId>/<id>`, `ingested_at`, `sha256`; body per kept proposal: `## <title>`, quotes as blockquotes with `— you, in <task label>`, commits as `- <short sha> <subject> (<task label>)`); refuse the whole add with "The dream note holds a secret" when `findSecrets` hits; record the note in `state.captured` (`sessionId: null`); for each kept `conflict`, `raiseConflicts` with a finding `{ kind: scope-change if claim a's page cites a sow source else contradiction, page: claims.a.page, detail: question, at, conflict: { id: 'dream-<repoId>-<dreamId>-<pid>', question, claims, suggestion, reopens: null } }`; `rebuildIndex`; one `log.md` line `## [<date>] dream | <n> pages from a dream of <repo>`; one commit `Brain: dream: <repo> <id>` holding the cherry-picked changes, the note, state, index and log. Then `afterCommit(brainId)` (queues the book pass for new pages and a shared brain's send, as a finished job does).
  - Busy lock → refuse "The brain is busy; try again in a moment". Brain missing or archived → "The brain is not there any more". Any git failure → `git reset --merge`/`checkout -- .` back to the pre-add HEAD and refuse "The dream could not be added to the brain".
  - IPC `'dream:toBrain': { args: [repoId: string]; result: { added: number; skipped: number } }`. Skipped proposals stay in the result with `skipped: true` (add `skipped: z.boolean().optional()` to the proposal) and the line "The page changed since; ask for a change or drop it"; `r.brain.done` is set only when none remain.
  - Closing: `closeIfDone(repoId)` closes the result (journal `closed` with `as`, `kept`, `dropped`, `brain`, worktrees, data and both branches removed, dropped proposals rejected) when the repo group is done or empty **and** the brain group is done or empty. `dream:pr`/push/openAsTask set `repoDone` instead of closing when an open brain group remains; Discard closes everything.
- [ ] **Step 1: Failing tests** (`toBrain.test.ts`, real scaffolded temp brain): `'adds kept pages, the note and the log line in one dream commit'`; `'commits a hand edit first as an outside edit'`; `'skips a proposal whose page changed since and adds the rest'`; `'leaves the brain as it was when git fails mid-way'` (HEAD and status unchanged); `'refuses while a job holds the brain lock'`; `'raises a kept conflict as scope-change when the page cites a sow'`; `'the note holds quotes and commit subjects but no diff'`; `'records the note as captured'`. `dreamHandlers.test.ts`: `'a pull request leaves the dream open while brain proposals wait'`, `'Add to the brain then closes it, journal names both'`, `'discard removes the brain worktree and branch'`, `'Add to the brain on a brain that is gone refuses'`, `'a dream with only brain proposals closes on Add to the brain'`.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run src/main/dreams src/main/brain/conflicts.test.ts` — PASS.
- [ ] **Step 5:** Commit `Dreams: add kept brain proposals to the brain`.

### Task 9: Diffs, files and asks on brain proposals

**Files:**
- Modify: `src/main/dreams/dreamDiff.ts`, `src/main/dreams/dreamHandlers.ts` (`dream:diff`, `dream:file`, `dream:adjust`, undo/redo rebuild), `src/main/dreams/prompts.ts` (`adjustPrompt`)
- Test: `src/main/dreams/dreamDiff.test.ts`, `src/main/dreams/dreamHandlers.test.ts`

**Interfaces:**
- Produces: `proposalDiff` and `proposalFile` take the worktree from the proposal's target (`r.worktreePath` or `r.brain.worktreePath`). A conflict proposal has no diff (`dream:diff` answers an empty list). `dream:adjust` on a brain proposal runs with `cwd` the repo worktree, `brainWorktree` set and edits allowed in `wiki/` only; the ask's rebuild of the branch (`remadeCommit`, `keepCommits`) runs in the brain repo for brain proposals; `adjustPrompt` names the brain rules of Task 6 for a brain proposal. A skipped proposal changed by an ask loses `skipped`.
- [ ] **Step 1: Failing tests:** `'shows a brain proposal’s diff from the brain worktree'`, `'a conflict has no diff'`, `'an ask on a brain proposal changes only wiki pages'`, `'undo of an ask on a brain proposal rebuilds the brain branch'`, `'an ask clears skipped'`.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit `Dreams: diffs and asks on brain proposals`.

### Task 10: Setup screen: the brain tick and the notice

**Files:**
- Modify: `src/renderer/components/dreams/RepoRow.tsx`, `src/renderer/screens/DreamSetupScreen.tsx`, `src/renderer/screens/DreamsScreen.tsx`, `src/main/dreams/dreamHandlers.ts` (`DreamView` gains `brains: Record<repoId, { name: string } | null>` and `brainNotice: boolean`), `src/shared/usage.ts` (setting `dreamBrainNoticeSeen: z.boolean().default(false)`)
- Test: `src/renderer/screens/DreamSetupScreen.test.tsx`, `src/renderer/screens/DreamsScreen.test.tsx`, `src/main/dreams/dreamHandlers.test.ts`

**Interfaces:**
- Produces: under a repo's folders, a checkbox "Also propose brain updates" with the hint "<Brain name> brain: fixes, new pages and decisions, for you to review", shown only when `brains[repoId]` is non-null; ticked by default when the repo row itself is newly ticked. Turning it on while dreaming is on goes through the held-widening path with its line (Task 1). The notice line "Dreams can now update the brain. Turn it on per repo." with a link to the setup on Dreams and the setup screen while `brainNotice` (dreaming set up, some on repo has a brain with the tick off, and `dreamBrainNoticeSeen` false); opening the setup screen sets `dreamBrainNoticeSeen`.
- [ ] **Step 1: Failing tests:** `'shows the brain tick only for a repo whose project has a brain'`; `'ticking a repo ticks its brain box'`; `'turning the brain on while dreaming holds it as a widening'`; `'the sentence names the brain'`; `'the notice shows until the setup was opened'`.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement, following the calm-UI rules in `docs/changes/2026-11-23-quiet-shell*.md` (one line, no badge).
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit `Dreams: switch on brain updates per repo`.

### Task 11: The result screen in two groups

**Files:**
- Modify: `src/renderer/screens/DreamScreen.tsx` (split `Review` into a `ProposalGroup` component; keep `Detail`, `Changes`, `FileChange`), `src/renderer/components/dreams/dreamWords.ts`, `src/renderer/screens/DreamsScreen.tsx`, Home's dream band
- Test: `src/renderer/screens/DreamScreen.test.tsx`, `src/renderer/components/dreams/dreamWords.test.ts`, `src/renderer/screens/DreamsScreen.test.tsx`

**Interfaces:**
- Produces: layout per spec §5 sketch. Group heads "Skills and rules · <n> kept" (Create pull request / Push branch, Change with an agent) and "Brain · <brain name> · <n> kept" (`Add <n> to the brain`, disabled at 0 or while an ask runs, with the waits line as the PR button has). Kind labels: new page, changed page, fixes page, conflict. A commit evidence row: "Commit <short sha> · <subject>", caption "Merged, in <task label>". A conflict's detail shows the question and both claims (page, quote) instead of a diff, and "Goes to Settle in the brain when added". A skipped proposal shows "The page changed since; ask for a change or drop it". A group whose part is done shows one line ("Pull request !9 created" / "Added to the brain") instead of its actions. Journal words: `"2 kept, pull request !9 · 3 added to the brain"`; a brain-only close: `"3 added to the brain"`.
- [ ] **Step 1: Failing tests:** `'shows two groups with their own actions'`, `'hides a group with no proposals'`, `'Add to the brain sends dream:toBrain and shows the outcome'`, `'shows a commit as evidence'`, `'shows a conflict’s claims instead of a diff'`, `'shows a skipped proposal’s line'`, `'a done repo group keeps the brain group open'`; `dreamWords`: both journal lines above.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit `Dreams: review brain proposals beside rules`.

### Task 12: Telemetry, docs and the change note

**Files:**
- Modify: `src/main/dreams/dreamTelemetry.ts`, `docs/telemetry.md`
- Create: `docs/changes/2026-12-02-dreams-update-the-brain.md`
- Test: `src/main/dreams/dreamTelemetry.test.ts` (create if missing)

**Interfaces:**
- Produces: `dream.result` gains `brainProposals`, `brainKept` (counts); `dream.run` gains `mode` (`both` / `brain-only` / `repo-only`) and `withCode` (count of tasks with code); new event `dream.to_brain` `{ added, skipped, conflicts, outcome: 'added' | 'busy' | 'gone' | 'failed' | 'secret' }`. Counts and enums only.
- [ ] **Step 1: Failing tests** on the props builders.
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement and update `docs/telemetry.md`. **Step 4:** Run — PASS.
- [ ] **Step 5:** Write the change note (spec, how it works, decisions made during the build, verified, known gaps, including the spec's "to verify for real" list) and commit `Dreams update the brain: telemetry and notes`.

### Task 13: Whole-branch verification

- [ ] **Step 1:** `npm run typecheck`, `npm run lint`, then `npm test` — all PASS (rerun a known flake alone and say so).
- [ ] **Step 2: Dev app with a fake OpenCode** (recipe in `docs/changes/2026-11-20-dreams.md` › Verified and memory `dreams-per-project`): a throwaway repo with a merged task (merge commit) and a scaffolded brain with one `component-*` page citing a `note` source and one `scope-*` page citing a `sow` source. The fake proposes: a rule, a fix to the component page resting on a commit, a new decision page, a conflict on the scope page. See: setup tick and the held widening; the result's two groups; Create pull request (Push branch on a throwaway) leaves the brain group open; Add to the brain → brain log line, note under `sources/`, Health without "missing sources" or "edited outside a capture" for the dream commit, the conflict in Settle; the journal line. Light and dark screenshots into `docs/changes/assets/2026-12-02-dreams-update-the-brain/`.
- [ ] **Step 3:** Commit the screenshots with the change note.
