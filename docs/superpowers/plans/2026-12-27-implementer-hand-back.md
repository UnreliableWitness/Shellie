# Implementer Hand Back Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person takes a build of the Implementer over, steers it in the bot's own conversation, and hands it back; the bot goes on with what was said and changed.

**Architecture:** One optional list on the build, `Build.steers`, says who has it: an entry without `until` means a person does. The lane's acts write it (`takeOver`, `handBack`, `keep`), the pipeline begins the round after a hand back with a short "direction" call in the same session, and prompts, review, record and cost read the list. No new build state.

**Tech Stack:** Electron main (TypeScript), React, zod, Vitest, git through `GitClient`, node-pty.

**Spec:** `docs/superpowers/specs/2026-12-27-implementer-hand-back-design.md`

## Global Constraints

- One pull request, tasks 1-8 in order. Change note in `docs/changes/`, never in `CLAUDE.md`.
- `Build.state` and `Build.step` get no new value: an older Shellie must still read the build. New fields are optional and `.catch(undefined)`.
- The same for Claude Code and OpenCode. Works on Windows: no shell syntax, no `/`-only paths.
- Two agents never write in one conversation: the tab is gone before the bot's next call.
- While a person has a build the bot does nothing with it by itself, also after a restart.
- The direction, the note and names never go into telemetry. They pass `maskOf(b)` before a prompt, the pull request or a page (`hiding`).
- Direction: at most three short lines, kept to 600 characters. Note: at most 2000. Direction call: 10 minutes. Reminder: after 60 minutes of nothing.
- Words per `docs/words.md`; what goes on a pull request is short and in everyday words.
- Checks: `npx oxfmt src`, `npm run lint`, `npm run typecheck`, `npx vitest run --project main|renderer <files>`.

## Review Focus

- The person closed the tab, or used `/clear`, before handing back: hand back still works, and it is not taken for "nothing happened" when the agent had worked (tasks 4 and 5).
- The person committed, amended or rebased: what changed is told without failing, and nothing is undone (task 4).
- Two quick presses on Hand back, or Hand back and Keep it at once: one wins, the other gets a plain refusal, one agent runs (task 4).
- The last review's findings go against the new direction: the builder is told the direction goes first, and the reviewer too (tasks 3 and 6).
- Shellie quits while a person has it, or between closing the tab and saving: the person still has it at the next start (task 4).

---

### Task 1: Prove that a conversation can go there and back

The design rests on this and nobody tried it. **Stop and report to the owner when it fails for Claude Code.** When only OpenCode fails, go on: that agent gets a new session with the note (`session-gone` does that already).

**Files:** Create `src/main/bots/implement/realHandBack.test.ts` (skipped without `SHELLIE_REAL_BOT`, as `realAgent.test.ts`).

- [ ] **Step 1: Write the test**, with the set-up of `realAgent.test.ts` (repository, `createAgentLaunch`, `buildAgent`). In order:
  1. `buildAgent.run` with a prompt that says the code word `PLUMTREE` and asks for a report; keep the session.
  2. Open that session interactively in node-pty with the command `agentLaunch` builds for a tab (`resume: true`, that `sessionId`; OpenCode: `openOpencode`'s arguments). Type `The person's word is QUINCE. Answer only: ok`, Enter. Wait for the answer in the transcript, then kill the process and wait for its exit.
  3. `buildAgent.run` with `resume: session` and a prompt that asks for both words in the report.
- [ ] **Step 2: Assertions.** The last call ends `report`; its text has `PLUMTREE` and `QUINCE`; `heard.session` gave the session of step 1. Also: `readClaudeTurns` (Claude Code) or `turnsSince` (OpenCode) shows a turn after the moment the tab opened, and none when the tab was opened and closed without typing.
- [ ] **Step 3: Run it** for both: `SHELLIE_REAL_BOT=claude-code:haiku npx vitest run src/main/bots/implement/realHandBack.test.ts`, then with `opencode:opencode/big-pickle`. Expected: PASS. Write what was seen in the change note of task 8.
- [ ] **Step 4: Commit.**

### Task 2: A build knows who has it

**Files:** Modify `src/shared/botBuild.ts`, `src/main/bots/implement/BuildStore.ts`; tests `src/shared/botBuild.test.ts`, `BuildStore.test.ts`.

**Produces:**

```ts
// botBuild.ts; Build.steers: z.array(SteerSchema).optional().catch(undefined)
type Steer = {
  from: string; until: string | null;          // null: a person has it
  was: { state: 'waiting' | 'stuck' | 'ready'; waitsFor: Build['waitsFor']; reason: string | null };
  left: TidyLeft[] | null;                     // the task at the take over; null: cannot be told
  note: string | null;
  commits: string[]; files: string[];          // what the person changed, "repo: subject" and "repo/path", at most 20 each
  changed: boolean;
  told: boolean;                               // the direction call is over, or not needed
  refused: string | null;                      // why its last report was not taken
  direction: string | null;
};
personHas(b: Pick<Build, 'steers'>): Steer | null
owesDirection(b: Pick<Build, 'steers'>): Steer | null      // over, and not told
steersOf(b: Pick<Build, 'steers'>): Steer[]                // over and steered: direction, note or changed
handedBack(b: Build, s: Pick<Steer, 'note' | 'commits' | 'files' | 'changed'>, at: string): Build
backAsWas(b: Build, at: string): Build
steerOver(b: Build, at: string): Build                     // closes an open entry, for keep and let go
BuildStore.handBack(id: string, make: (was: Build) => Build): Promise<Build>
```

- [ ] **Step 1: Failing tests.**
  - `handedBack` on a build in review with an open round: `state: 'running'`, `step: 'build'`, `roundsBefore` equals `rounds.length`, every round has `endedAt`, `stuck`, `reason`, `waitsFor`, `endedAt` are null, `tidy.at` is `'over'`, `replies` is `[]`, the entry has `until` and `told: false`. `asked` stays as it was.
  - `backAsWas`: from `ready` and `stuck` equals the build before the take over but for `steers`; from `waiting` for `restart` it is `waiting`/`restart` with the same open round; from `waiting` for `person` the old `reason` is back. The entry is `told: true`, `changed: false`, and `steersOf` is empty.
  - An unreadable `steers` (`[{ from: 1 }]`) gives a build with `steers: undefined`.
  - `BuildStore.handBack`: a stuck build with an open entry becomes `running`; it throws `This build is with nobody.` without an open entry (so a second press fails), and `Another build is going on this computer.` when `current()` is another build. A plain `save` of a stopped build to `running` is still refused.
- [ ] **Step 2:** Run: `npx vitest run src/shared/botBuild.test.ts src/main/bots/implement/BuildStore.test.ts`. Expected: FAIL, exports missing.
- [ ] **Step 3: Implement.** `handedBack` builds on `again(b, [])`, with `step: 'build'` whatever it was. `BuildStore.handBack` goes through `change`, as `reopen`.
- [ ] **Step 4:** PASS. **Step 5:** Commit.

### Task 3: The direction call, and what agents are told

**Files:** Modify `buildPrompts.ts`, `buildReport.ts`, `pipeline.ts`, `steps.ts` (all in `src/main/bots/implement/`), `src/shared/buildLive.ts` (phase `direction`); tests beside each.

**Consumes:** `owesDirection`, `steersOf`. **Produces:**

```ts
readDirection(report: string, ideas: readonly BuildIdea[]):
  | { result: 'steered'; direction: string | null; plan: PlanPart[] }
  | Extract<BuildReport, { result: 'stuck' }> | Unread
directionPrompt(o: { out: string; steer: Steer; ideas: BuildIdea[]; last?: Pick<BuildRound, 'checks' | 'review'>; refused?: string; cutOff?: boolean }): string
steeredBlock(steers: Steer[], head: string): string        // '' for none
PipelineSteps.direct: (build: Build, ask: UnderstandAsk & { last: BuildRound | null }, heard: Heard, signal: AbortSignal) => Promise<AgentEnd>
DIRECTION_MS = 10 * 60_000
```

The report asked for: `{"result":"steered","direction":"…","plan":[{"do":"…","idea":null}]}`; `direction` null when the person decided nothing.

Exact copy, said to the builder in `directionPrompt` and, through `steeredBlock`, in `buildPrompt` and `understandPrompt` of a later new session:

> A person of the team took over for a while and gave the work back to you. What they said and changed goes before your earlier plan, the approach, what an earlier review found and what done means. What they changed is part of this work now: build on it, commit what belongs to it, and do not undo it. Name a file of theirs in `leftAlone` only when it clearly has nothing to do with this work.

Said to the reviewer (`reviewPrompt` gets `steers?: Steer[]`):

> A person of the team steered this work while it was built, and decided this. Look whether it was done well. Where it differs from what done means, their direction goes first: that is no reason to say that a criterion is not met.

Under both: each direction and each note in a `block`, the note headed `Their own words:`. The builder also gets `commits` and `files`.

- [ ] **Step 1: Failing prompt and report tests.** `directionPrompt` has the copy above, the note word for word, the commits and files, `last`'s findings, and says to write no code yet. `reviewPrompt` with a steer has the reviewer's copy and the direction, without one it is unchanged (snapshot of today). A note with four backticks does not end its block. `buildOnPrompt` with open asks has them (today it leaves them out). `readDirection`: takes `direction: null`; refuses a missing plan (`The report has no plan.`); clips to 600.
- [ ] **Step 2: Failing pipeline tests** (`pipeline.test.ts`), on a build from `handedBack`:
  - `direct` is called once with `resume` the last round's session, before `build`; then `build` with `begins: true` in that session. The entry has `told: true` and the direction; `understanding` has the new plan, `at: 'over'` and the number of the new round; its old `cause` and `saw` stay.
  - A report refused twice, a `timeout`: `told: true`, `direction: null`, and it builds. `failed`: waits as any failure, and asks again. `limit`: waits. `stuck`: the build is stuck with its question.
  - `session-gone`: a new session with `buildPrompt`'s beginning and the steered block.
  - A build taken over while it looked for the cause does not look again. No `look` call after a hand back.
  - No entry: every test of today passes unchanged.
- [ ] **Step 3:** Run them: FAIL.
- [ ] **Step 4: Implement.** In `nextStep`, at `step: 'build'` with an open round: `owesDirection(b)` comes before `looksFirst`. Model `direct` on `understand` (same clock, refusals, `failedResumes`), its time in `understandMs`. The agent call is `builderCall` with phase `direction`, shown as "Taking in what you decided".
- [ ] **Step 5:** PASS, with `npm run typecheck`. **Step 6:** Commit.

### Task 4: Take over, hand back, keep

**Files:** Modify `laneActs.ts`, `lane.ts`, `steps.ts`, `pipeline.ts` (step type) in `src/main/bots/implement/`; tests `lane.test.ts`, `steps` tests in `laneInApp.test.ts`.

**Consumes:** task 2. **Produces:**

```ts
// lane acts
takeOver(id): Promise<{ ok: true; taskId: string; session: string | null } | { ok: false; reason: string }>   // for a while
handBack(id, o: { note: string | null; wrote: boolean | null; closeTabs: () => Promise<void> }): Promise<{ ok: true; asWas: boolean } | { ok: false; reason: string }>
keep(id)      // today's takeOver, word for word, with steerOver
// PipelineSteps
since: (build: Build, left: TidyLeft[] | null, signal: AbortSignal) => Promise<{ problem: string | null; same: boolean; commits: string[]; files: string[] }>
// LaneState
forgotten: string[]     // builds a person has, with nothing done in the task for an hour
// LaneDeps
activeAt: (taskId: string) => number | null
```

`handBack`, all inside `alone(id)`: no open entry → refuse `You do not have this build.`; `steps.since`; a `problem` → refuse with it. **As it was** when `same`, no note and `wrote === false`: `closeTabs()`, save `backAsWas`, `proceed` when it holds the lane. **Else**, still before the tab is touched: a build that did not hold the lane and `core.taken()` → `Another build is going on this computer. Hand it back when that is done.`; then the item: with `openAsked(b)` every pull request must be `active` (`askedPulls(project).pulls.asks`), else `Its pull request was merged or closed, so there is nothing to hand back. You can keep it.`; stuck → `quiet()`, `takeAgain`; others → `isHeld`. Then `closeTabs()`, `builds.handBack(id, handedBack…)`, `forget`, `proceed`. When something throws after `takeAgain`, the item is put back as in `tryAgain`, and the person still has the build.

`steps.since`: `problem` when a worktree is gone, is not on the task's branch, or has a repository inside it (the `branch` and `nested-git` outcomes of `looksOf`), with that outcome's words. `same` compares `tidyLeft` with `left`; null on either side is not the same. `commits` are the subjects of `<left.head>..HEAD`; when git cannot tell, as after a rebase, those since the base.

- [ ] **Step 1: Failing tests in `lane.test.ts`**, on both trackers:
  - Per row of the spec's "Which builds": building, in review, tidying up, waiting for its limit, stuck, ready, changing its open pull request → `takeOver` is ok, the agent ended, the build is not `taken-over`, the item is as it was, and after `s.later(60 * MIN)` no agent ran. At `step: 'task'` it refuses with `The bot is still making this task. You can keep it.`; `opened` and ended refuse as today.
  - A hand back after a change runs `direct` once and comes to ready; a stuck one holds its item again.
  - As it was: ready stays `ready` with the same rounds and no agent call; a building one goes on in its open round without `direct`. `wrote: null` or `true` is not "as it was".
  - Refusals, each with the build still the person's and `closeTabs` not called: another branch, a repository inside, the item assigned to somebody else, the tracker offline, the lane taken, the pull request merged.
  - Two `handBack` at once: one ok, one `You do not have this build.`, one agent call. `handBack` and `keep` at once: one ok.
  - A restart while a person has it: nothing runs, `handBack` works. `closeTabs` that throws: the person still has it.
  - `keep` passes every assertion of today's `takeOver` tests (rename them), and leaves an open pull request `opened`. `letGo` and a discard close the entry.
  - A ready build a person has is not opened by itself when `opens` is on, and `openPulls`, `goOn`, `tryAgain`, `stopBuild` are refused with `You have this build. Hand it back or keep it first.`
  - `whyNotFinish` says `You have this build. Hand it back or keep it first.`
  - `forgotten` is `[]` at 59 minutes, `['b1']` at 60, `[]` again after `activeAt` moved.
- [ ] **Step 2: Failing test in `laneInApp.test.ts`** with real git: a commit, an amended commit and an uncommitted file made during the take over come back in `commits` and `files`; the later check does not blame them once the builder committed them.
- [ ] **Step 3:** Run: FAIL. **Step 4: Implement.** A going build is saved `waiting` for `person` with reason `You have it.` (`YOU_HAVE_IT` in `src/shared/buildView.ts`). `left` comes from `steps.tidy.left` after the agent is gone.
- [ ] **Step 5:** PASS. **Step 6:** Commit.

### Task 5: The calls, and the tab

**Files:** Modify `src/shared/ipc.ts`, `src/shared/buildView.ts`, `src/main/bots/implement/buildHandlers.ts`, `src/main/bots/startBots.ts`, `src/main/tasks/taskServices.ts`, `src/main/ipc/handlers.ts`, `src/main.ts`, `src/renderer/test-helpers/fakeApi.ts` and `buildFixtures.ts`; tests `buildHandlers.test.ts`, `buildView.test.ts`.

**Produces:**

```ts
'build:takeOver'   // result as today; again on a build the person has: shows or opens the tab
'build:handBack': { args: [connectionId: string, buildId: string, note: string]; result: BuildActed & { asWas?: boolean } }
'build:keep': { args: [connectionId: string, buildId: string]; result: BuildTakenOver }
// BuildAct gains 'handBack' | 'keep'; BuildView gains
has: { since: string; working: boolean; files: number | null; holdsLane: boolean; forgotten: boolean } | null
steers: { at: string; ms: number; direction: string | null; note: string | null }[]
canHandBack: boolean; canKeep: boolean
// TaskServices
closeAgentTab(taskId: string, session: string): Promise<void>       // stops it, waits for its exit, takes it off the task
wroteSince(taskId: string, session: string, at: number): Promise<boolean | null>
```

- [ ] **Step 1: Failing tests.**
  - `buildRefusal`: while a person has it only `takeOver`, `openTab`, `handBack`, `keep`, `letGo` are allowed; at `step: 'task'` `takeOver` is refused and `keep` is not.
  - `build:handBack` closes the tab with the build's session and no other tab; trims the note, makes an empty one null, and refuses one over 2000 characters with `Keep the note under 2000 characters.`; a double press gets one answer.
  - `wroteSince`: true for a turn after `at`; true when the tab's agent reported any state since it started (`TabActivity.view(id).state !== null`), so work after `/clear` counts; false for a tab that was only opened; null when the transcript cannot be read.
  - `taskWork` of a build the person has: `{ state: 'waiting', yours: false, says: 'You have it' }`.
  - Folders of this computer are taken out of the direction and the note in `BuildView`.
- [ ] **Step 2:** FAIL. **Step 3: Implement.** `closeAgentTab` goes through `stopTab` and `updateTerminals`. `activeAt` is the latest of the task's last person activity (`TimeStore.activeIntervals`), its tabs' last output, and the start of the take over.
- [ ] **Step 4:** PASS. **Step 5:** Commit.

### Task 6: Record, pull request, line, cost

**Files:** Modify `src/main/brain/ways/ends.ts`, `src/main/bots/implement/pullBody.ts` and `steps.ts` (review), `src/main/line/line.ts`, `src/shared/line.ts`, `src/renderer/screens/project/LineBand.tsx`, `src/main/budget/buildSessions.ts`, `src/main/bots/implement/implementTelemetry.ts`, `docs/telemetry.md`; tests beside each.

**Consumes:** `steersOf`, `Build.steers`. **Produces:** `LineSteps.steered: number`; event `bot.steered`.

- [ ] **Step 1: Failing tests.**
  - `ends`: a steered build whose pull request merged without a change asked ends `mixed`; closed stays `bad`; handed back as it was ends `good`; kept ends `bad` as today. With `kindRecords`: four good and one steered is `ready`, three good and two steered is `building`.
  - `pullBody`: a line `Steered by a person: <direction>` under the summary, at most 260 characters, for the last direction; none without one. The note is never in it.
  - The reviewer's prompt of a steered build has the direction (through `steps.review`).
  - `line`: `steered` counts `steersOf`; `steppedIn` is true for it; the band says `steered` or `steered 2 times`.
  - `buildOfRecords`: a request in the build's session during a take over gives null, one before and one after gives the build, one during a take over that is still open gives null. The bot's daily use does not change during it.
  - A practising build: the bot's sessions stay not billable through take over and hand back; a session the person began is billable; `keep` makes all billable.
  - `bot.steered` has `outcome` (`taken`, `back`, `as-was`, `kept`), `from` (`going`, `stuck`, `ready`), `mode`, and for the last three `ms`; a test that no value of it is the note or the direction.
- [ ] **Step 2:** FAIL. **Step 3: Implement.** **Step 4:** PASS. **Step 5:** Commit.

### Task 7: The screens

**Files:** Create `src/renderer/components/bots/PersonHasIt.tsx` (the bar and its two questions) with a test. Modify `BuildTab.tsx`, `buildWords.ts`, `buildHere.ts`, `botNeeds.ts`, `BuildResult.tsx`, `BuildSteps.tsx`, `useBuild.ts`, `cockpit/HowItWorks.tsx` (in `src/renderer/components/bots/`) and `src/renderer/components/TerminalTabs.tsx`, `docs/words.md`.

**Consumes:** task 5's view and calls. Exact copy:

| Where                 | Text                                                                                                                                                                                                                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bar                   | `You have #412 · 6 min` and `The bot waits.`, then `Nothing else is built on this computer.` when `has.holdsLane`                                                                                                                                                                                                         |
| Bar, practising       | `Your own hours count for the customer now; what the bot did counts once it is used.`                                                                                                                                                                                                                                     |
| Buttons               | `Hand back`, `Keep it`, on the Bot tab also `Open the terminal`                                                                                                                                                                                                                                                           |
| Hand back             | `Hand #412 back to the Implementer?` / `It goes on in the same conversation, with what you said and changed there.` / field `Anything else it should know?` / `2 files are not committed. The bot takes them as part of its work.` / while it works: `The agent in the terminal is still working. Handing back stops it.` |
| Keep it               | `Keep #412?` / `The bot is done with it and the task is yours. It counts as taken over.` / practising: today's `PRACTISING_TAKE_OVER` / changing its open pull request: `The pull request stays as it is now, and the bot leaves it alone.` in place of the second sentence                                               |
| Setup                 | the button `Keep the task`                                                                                                                                                                                                                                                                                                |
| After                 | `You steered it · 14:20, for 12 min`, then the direction; without one the note                                                                                                                                                                                                                                            |
| Handed back as it was | notice `Nothing was changed, so the bot goes on where it was.`                                                                                                                                                                                                                                                            |
| Needs you             | `You still have #412 <title>`, sub `Nothing else is built until you hand it back or keep it.` when so                                                                                                                                                                                                                     |

- [ ] **Step 1: Failing tests** for every row of the table; the bar is above a terminal tab too, and is gone after Hand back; focus goes to the title after it, and back to the button after a refusal, which is read out in place; Hand back is the main button; `buildsForYou` has a build a person has only when `forgotten`, also a stuck or ready one; Finish says `Hand it back or keep it first.`; Escape cancels the question and keeps the note that was typed.
- [ ] **Step 2:** FAIL. **Step 3: Implement**, with the existing `ConfirmBar`, `Refused` and `useBuildActs`. The bar is in `TerminalTabs` above `termhost`, fed by `useTaskBuild`. Add "hand back" and "steered" to `docs/words.md`.
- [ ] **Step 4:** PASS. **Step 5:** Look at every state in the light and dark theme with `App`, `installFakeApi` and the fixtures under Vite; fix what is off. **Step 6:** Commit.

### Task 8: For real

- [ ] **Step 1:** All checks: `npm test`, `npm run typecheck`, `npm run lint`.
- [ ] **Step 2:** `npm start` with its own `SHELLIE_USER_DATA` on the Azure DevOps test project: an item whose description leads the wrong way; take over while it builds, say the other way in the terminal, change one file without committing, hand back. Check: the direction on the Bot tab is right, the file is committed by the bot, the review does not ask for the old way, nothing was pushed before the pull request is opened. Once with Claude Code, once with OpenCode. Close the item afterwards.
- [ ] **Step 3:** The same on a stuck build, and one hand back without doing anything on a ready build.
- [ ] **Step 4:** Change note `docs/changes/2026-12-27-implementer-hand-back.md`: how it works, what was seen in tasks 1 and 8, known gaps (Windows only by the automatic tests, unless it was tried there; a direction is kept but dreaming does not use it yet).
- [ ] **Step 5:** Commit and open the pull request.
