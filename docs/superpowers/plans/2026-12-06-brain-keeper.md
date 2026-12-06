# Brain keeper Implementation Plan (step 1 of the design)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A second kind of bot, the Brain keeper: on a closed work item it proposes one change to one brain page, which a colleague accepts.

**Architecture:** Three pull requests. K1 adds what Azure DevOps must answer (closed items, linked pull requests) behind `Tracker`. K2 makes the engine know kinds (tags, look and run per kind) and adds the keeper's run, its record and its proposals in the brain. K3 adds the screens. Triage's behaviour does not change in any of them.

**Tech Stack:** as the bots module: TypeScript, zod, Vitest, the stand-in Azure DevOps server of the tests.

**Spec:** `docs/superpowers/specs/2026-12-06-bots-brain-keeper-design.md` (approved by the owner, "Go", 2026-12-06).

## Global Constraints

- Does not depend on Triage: no Triage tag, comment or run is read as evidence or as a condition.
- Tags: claim `brain-checking` + mark `brain-checking-<6 hex>`, done `brain-checked`, failed `brain-check-failed`.
- A real discussion: at least 4 comments from at least 2 people. At most 20 items a look, oldest closed first.
- Nothing is written to a work item except tags. The keeper never edits a brain page: it stores a proposal.
- No extra AI cost in checks: real model runs only on the owner's Claude subscription (`claude-code:haiku`).
- The Azure DevOps PAT is read from the Keychain by scripts, never printed.
- Each pull request adds its own note in `docs/changes/`.

## Review Focus

- A closed item in a process whose closed state is not called "Closed" (Basic: "Done"): it must be found by state category or closed date, not by a state name.
- A pull request linked to an item but abandoned, or still open: not evidence, not recorded.
- An item whose linked pull request is in a repo Shellie has no local clone of: the run goes on without its changes and says so.
- Two computers checking two items that link the same pull request in the same minute: at most one stored proposal for a section.
- "before" text that is not in the page any more (the page changed since the run): the proposal is refused at accept, never applied blindly.

---

## K1: what Azure DevOps answers

### Task 1: the real facts, before any code trusts them

**Files:** Create `tools/ado/keeper-facts-check.mjs`; note the answers in `docs/changes/2026-12-06-keeper-azure-devops.md`.

- [ ] Script against `unreliablewitness/Shellie` (PAT from the Keychain): create an Issue, move it to Done, and print: which field holds the closing time (`Microsoft.VSTS.Common.ClosedDate` or only `System.ChangedDate`), whether WIQL can filter on it with time precision, whether `[System.State] IN GROUP 'Done'`-style category filters work in WIQL (else: the project's states of category `Completed` from `_apis/wit/workitemtypes/{type}/states`), the shape of a pull request relation on a work item (`relations[].url` of `ArtifactLink`, `vstfs:///Git/PullRequestId/...`), and what a pull request answers for `status`, `closedDate`, `lastMergeSourceCommit`, `lastMergeTargetCommit`, `lastMergeCommit`.
- [ ] Expected: every fact printed with the raw answer it was read from; the script closes what it made.

### Task 2: closed items the keeper may take

**Files:** Modify `src/main/services/AdoClient.ts`, `src/main/trackers/Tracker.ts`, `src/main/trackers/AzureDevOpsTracker.ts`; tests beside them.

**Interfaces — Produces:**
- `BotItem` gains `closedDate: string | null`.
- `keeperCandidates(project: string, sinceIso: string, excludeIds?: number[]): Promise<BotItem[]>`: closed since `sinceIso`, without `brain-checked`, `brain-checking`, `brain-check-failed`, oldest closed first, at most 20; tags checked again after the read, as `botCandidates` does.
- `staleKeeperClaims(project, sinceIso, olderThanIso): Promise<BotItem[]>`.

- [ ] Tests first (stand-in server): open items never come back; a tagged one never; order; the 20 cap; another project's item left out.

### Task 3: an item's pull requests and discussion

**Interfaces — Produces:**
- `itemPullRequests(project: string, id: number): Promise<{ id: number; repo: string; repoId: string; title: string; description: string; merged: boolean; closedDate: string | null; base: string | null; head: string | null }[]>` (`base`/`head`: the commits a local `git diff base...head` is made of; null when Azure DevOps does not give them).
- `itemDiscussion(project: string, id: number): Promise<{ comments: number; people: number }>` (strict: a failed read throws).

- [ ] Tests first: an abandoned and an active pull request have `merged: false`; a relation that is not a pull request is ignored; a pull request that is gone is left out, not thrown.

---

## K2: the engine

### Task 4: a kind knows its tags
`src/shared/bots.ts`: `BotKind = 'triage' | 'keeper'`; `BOT_KINDS.keeper` (creature `snail`, trigger `closed-work-item`, writes `proposal`, `question`, `tags`). `src/shared/botTags.ts`: `tagsOf(kind): { claim, done, failed }`; `withClaim`, `withoutClaim`, `claimIs`, `withFailed` take the kind's tags (Triage's callers pass Triage's; their tests stay as they are).

### Task 5: the scheduler looks and runs per kind
`scheduler.ts`: `nextStep` gives every bot that may run, not the first; per bot the look is `botCandidates`/`staleBotClaims` or the keeper's, and the run is `d.run(kind, job)`. The queue is per project and bot. Triage's scheduler tests pass unchanged.

### Task 6: which closed items qualify, and the record
`src/main/bots/keeper/qualify.ts`: `qualifies(prs, discussion, recorded: Set<number>): { prs: number[]; discussion: boolean } | null`. `src/main/bots/keeper/record.ts`: `bots/keeper/record.json` in the brain (`{ prs: { [id]: { item, at } } }`), `readRecord`, `addToRecord`, and `mergeRecord(ours, theirs)` for the brain's sync (union; the older entry wins).

### Task 7: the run folder with pull requests
`prepare.ts`: `prs/<id>.md` per merged pull request: title, description, and `git diff base...head` from the local clone, cut at 60 000 characters with a line that says so; a note when the repo or the commits are not there.

### Task 8: the report and its check
`keeper/report.ts`: `KeeperReport = { result: 'nothing'; page: string } | { result: 'proposal'; page: string; section: string | null; before: string; after: string; why: string; evidence: Evidence[] } | { result: 'question'; question: string; evidence: Evidence[] }`; `checkKeeperReport(raw, world)`: the page exists or is new (`before === ''`), `before` occurs exactly once in the page, `after !== before`, at least one evidence line and every one points at something there. `reportSaid` is shared with Triage.

### Task 9: proposals in the brain
`keeper/proposals.ts`: `bots/keeper/proposals/<id>.json` (`open | accepted | declined`, who and when); `storeProposal` drops a duplicate (same page, same section, same source item or pull request, still open); `acceptProposal` applies `before → after` only while `before` still occurs once, else answers `stale`; a brain sync merge that lets the first answer win.

### Task 10: one keeper run
`keeper/keeper.ts`: claim → qualify (no model when nothing is left: `brain-checked`) → prepare → call → check → store proposal and record → `brain-checked`; failure counting and release as Triage's. `startBots.ts` wires it.

### Task 11: a real run
`SHELLIE_REAL_BOT=claude-code:haiku` on the test project: a closed test item with a merged pull request, to a stored proposal; the file with the result named in the change note.

---

## K3: the screens

### Task 12: view and handlers
`BotsView` gains `proposals` (open ones) and per-card week numbers for a keeper; `bot:proposal-accept`, `bot:proposal-decline`, `bot:proposal-edit`; `bot:add` takes a kind.

### Task 13: the screens
The proposal card (before, after, why, evidence, Accept / Edit first / Decline) under "Waiting for you" on the Bots page and on the keeper's own page; "Add a bot" in the crew grid for a kind the project does not have; the keeper's card numbers; the setup tick names what the keeper may write. Rendered for real with sample data in both themes.
