# Implementer bot, release 1: it asks. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A bot that takes triaged S/M bugs and tasks, checks they are clear, asks its questions on the item, and looks again when a person replies. It builds nothing.

**Architecture:** A fixed bot kind `implementer`. Its check is a read-only `BotPath` for the existing run driver (`src/main/bots/run/driver.ts`), with the existing work item lock. Its look is a `StartWiring` entry in the scheduler. New engine code lives in `src/main/bots/implement/`, pure comment and report rules in `src/shared/botImplement.ts`.

**Tech Stack:** Electron main (TypeScript), React renderer, zod, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-implementer-bot-design.md` (release 1 = "It asks"; step 1, "Which items", "Tags", "Shadow").

## Global Constraints

- No terminal, task, branch or pull request in this release. The agent of the check has no shell, as Triage's.
- Works on Azure DevOps and GitHub. Triage, the Brain keeper and custom bots behave exactly as before.
- Tags, exact: `implementer-checking` (claim), `implementer-asked`, `implementer-clear`, `implementer-working`, `implementer-checked` (done), `implementer-check-failed` (failed).
- Signature, exact, the last line of every comment: `Implementer, by Shellie`. Question comments have before it, exact: `Reply here and I will look again.`
- Limits: at most 5 questions, 3 rounds of questions per item, 5 quiet minutes after the last comment before looking again.
- Model text reaches a comment only through `plain` (`src/shared/botComment.ts`).
- A tracker read that decides whether to post uses `{ strict: true }`: a failed read never passes for "no comment".
- On screen: "Practising", never "shadow". Plain words, no jargon.
- Tests: Vitest beside the code, `npx vitest run <file>`; also `npm run typecheck` and `npm run lint`. Formatter is `npm run lint:fix` (oxfmt), never prettier. Run one test process at a time.
- Comments in code explain why, in the plain style of the files around them. No em dashes.

## Review Focus

- A colleague answers from the same account that posted the bot's question: it counts as an answer (Task 5).
- Two computers see the same answer at once: one runs, one comment (Task 5).
- The reply says "I don't know" or answers one of three questions: only what is open is asked again (Task 4 prompt, Task 5 round count).
- The item is closed, assigned to someone else or started while the question is open: it is not looked at again (Task 3).
- The item gets `size-l` or `risk-high` after it was found clear or asked: it is not looked at again (Task 3).

---

### Task 1: The kind, its tags and its run record

**Files:**
- Modify: `src/shared/bots.ts`, `src/shared/botTags.ts`, `src/shared/botMenu.ts`, `src/main/bots/BotStore.ts`, `src/main/bots/run/itemLock.ts` (`opsOf`), and any exhaustive `Record`/`switch` over kinds or starts the typechecker names (renderer words included, one plain sentence each)
- Test: `src/shared/bots.test.ts`, `src/shared/botTags.test.ts`, `src/main/bots/BotStore.test.ts`

**Interfaces produced:**
- `BotKind = 'triage' | 'keeper' | 'implementer' | 'custom'`; `BOT_STARTS` gains `'triaged-work-item'`.
- `BOT_KINDS.implementer = { name: 'Implementer', trigger: 'triaged-work-item', reads: ['brain','repos','work-items'], writes: ['comment','tags'], creature: 'jelly', defaultJob: IMPLEMENTER_JOB }`; a `READY_BOTS` entry with id `implementer`, after `triage`, `does`: `Takes each small, low-risk bug or task that was triaged, checks that it is clear, and asks on the item when it is not.`
- `IMPLEMENTER_TAGS: KindTags = { claim: 'implementer-checking', done: 'implementer-checked', failed: 'implementer-check-failed' }`, `IMPLEMENTER_MARKS = { asked: 'implementer-asked', clear: 'implementer-clear', working: 'implementer-working' }`, `IMPLEMENTER_OPS = tagOps(IMPLEMENTER_TAGS)` in `botTags.ts`; the claim is in `KIND_CLAIMS`.
- `BotRun.implement?: ImplementResult`, zod in `BotStore.ts`, type in `src/shared/botImplement.ts`:

```ts
export type ImplementResult = {
  result: 'clear' | 'asked' | 'feature' | 'too-big' | 'gave-up';
  criteria: { text: string; from: string }[];
  repositories: string[];
  approach: string | null;
  questions: { question: string; why: string; otherwise: string }[];
  /** Which round of questions this was, 1 to 3; 0 when it asked nothing. */
  round: number;
  /** The question comment is on the item. */
  asked: boolean;
};
```

- [ ] **Step 1: failing tests.** `parseBotPage('implementer', page)` with `kind: implementer` reads and round-trips through the page writer, also practising. `botGrant('implementer') === 'implementer:comment,tags'`. A custom bot is refused the id `implementer` and any tag matching `implementer-.*`; `newBotId('Implementer', [])` gives neither `implementer` nor a taken id. `checkBlocks` refuses `starts: triaged-work-item` for a custom bot, and the menu does not offer it. `opsOf` of a run of kind `implementer` gives `IMPLEMENTER_OPS`. A run with `implement` survives save and load; an old run without it still parses.
- [ ] **Step 2:** run them, see them fail.
- [ ] **Step 3: implement.** `IMPLEMENTER_JOB` tells it to work as a senior developer of this team: read the brain and the code before asking anybody; ask only when two readings would give different software and nothing at hand settles it; name what "done" means as things a person or a test can check; keep to what the item asks. At most 12 lines, in the voice of `TRIAGE_JOB`.
- [ ] **Step 4:** tests, typecheck and lint pass; the whole `src/shared` and `src/main/bots` and `src/renderer` suites pass.
- [ ] **Step 5:** commit `Bots: the Implementer kind, its tags and its run record`.

### Task 2: Tracker facts

**Files:**
- Modify: `src/main/trackers/Tracker.ts`, `src/main/services/AdoClient.ts`, `src/main/trackers/AzureDevOpsTracker.ts`, `src/main/trackers/github/marks.ts`, `src/main/trackers/github/repos.ts`, test helpers that fake a tracker
- Create: `tools/ado/comment-moves-item-check.mjs` (pattern: `tools/ado/bot-claim-check.mjs`; takes org, project, Keychain service; makes one Issue, comments, compares `System.ChangedDate`, closes the Issue)
- Test: `src/main/services/AdoClient.test.ts`, `src/main/trackers/github/marks.test.ts`, `src/main/trackers/github/repos.test.ts`

**Interfaces produced:**
- `MarksPart.taggedItems(place: string, o: { all: string[]; none: string[]; createdSince: string }, skip?: string[]): Promise<BotItem[]>`: open items that carry every tag of `all` and none of `none`, oldest first, at most 100; tags are checked again on the read items, as `botCandidates` does.
- `ReposPart.isPublic(place: string, repo: string): Promise<boolean | null>`: Azure DevOps answers for the project (`visibility === 'public'`), GitHub for the repository (`private === false`); null when the tracker does not say. A failed request throws.

- [ ] **Step 1: failing tests** for both trackers: the query holds every `all` tag, excludes every `none` tag and has the date; an item whose tag landed between query and read is dropped; `skip` works by key; a tag whose text only contains another (`implementer-checked` and `x-implementer-checked`) does not match; `isPublic` true, false, null and throwing.
- [ ] **Step 2:** see them fail. **Step 3:** implement. **Step 4:** `src/main/trackers`, `src/main/services` pass, typecheck, lint.
- [ ] **Step 5:** write the check script. Do not run it; the controller does.
- [ ] **Step 6:** commit `Trackers: items by tags, and whether a repository is public`.

### Task 3: Which items

**Files:**
- Create: `src/main/bots/implement/look.ts`, `src/main/bots/implement/look.test.ts`, `src/shared/botImplement.ts` additions, `src/shared/botImplement.test.ts`

**Interfaces:**
- Consumes: Task 1 tags, Task 2 `taggedItems`, `isPublic`; `marks.markedItems`, `items.forStart`, `items.typeStates`, `items.pullRequests`, `items.comments`; `jobKey`, `withRepo`, `BotFound`.
- Produces, in `src/shared/botImplement.ts`:
  - `IMPLEMENTER_SIGNATURE`, `REPLY_LINE`, `ANSWER_QUIET_MS = 5 * 60_000`, `MAX_ROUNDS = 3`
  - `isAnyBotComment(text: string): boolean`: the last line (`linesOf`) ends with `, by Shellie` or has `, by Shellie · ran on `.
  - `isQuestion(text: string): boolean`: last line is the signature, the line before it `REPLY_LINE`.
  - `answerState(comments: { createdDate: string; text: string }[], now: number): { rounds: number; state: 'none' | 'waiting' | 'settling' | 'answered' }`: rounds counts question comments; `answered` when a comment that is no bot's is newer than the last question and the newest comment of a person is at least `ANSWER_QUIET_MS` old.
- Produces, in `look.ts`:
  - `type ImplementTarget = { item: BotItem; stage: 'new' | 'answered'; rounds: number; fromPerson: boolean }`
  - `readTarget(d: ImplementLookDeps, o: { place: string; itemId: number; repo: string | null; asked: boolean /* a person picked it */ }): Promise<ImplementTarget | null>`: null when gone or not eligible; `asked: true` skips size, risk, type and assignee.
  - `lookTriaged(d: ImplementLookDeps, o: { place: string; bot: BotPage; skip: string[]; postedHere: ReadonlySet<string>; seen: Map<string, number> }): Promise<{ found: (BotFound & { live?: true })[]; note?: string }>`
  - `ImplementLookDeps = { tracker: …Pick…; me: string | null; brain: boolean; workRepositories: () => Promise<{ name: string; here: boolean; place: string }[]>; now: () => number }`

Rules: type (case ignored) `bug`, `task` or `issue`; `triaged`; size s or m; risk low or medium; state category `todo` (GitHub: `Open` off the board counts as `todo`, as in `planStartUpdate`); unassigned or assigned to `me` (compared as `planStartUpdate`'s caller names the signed-in user); no linked open pull request (`!merged && closedDate === null`); none of `-clear`, `-working`, `-checked`, `-check-failed`; not `-checking` unless stale (then `takeOver: true`, with `STALE_CLAIM_MS`). `-asked` items count only when `answered`, and all rules above still hold for them. Order: answered first, then bugs, then the rest, each oldest first. At most 5 found per look; reading stops there. `seen` maps an item's key to the revision at which it was not eligible, so an unchanged item costs no calls on the next look; an `-asked` item is never remembered while `settling`.

A practising bot gets new items, and answered ones only when their key is in `postedHere`, marked `live: true`.

Notes, exact: no brain → `The project has no brain yet.`; repositories missing → `<names> is not on this computer. Fetch it in the Project view.` (`are`/`them` for several); no work repository → `The project has no repository to work in.`; public → `<name> is public, so anyone could give this bot work. It does not run here.`; unknown or not found → `Shellie cannot tell whether <name> is public, so this bot does not run here.` With a note, `found` is empty and no item is read.

- [ ] **Step 1: failing table tests**, one row per rule above and per note, each `answerState` outcome, plus: an answer written by the account that posted the question counts; Triage's comment after the question is no answer; an asked item that was closed, assigned to another, started, or tagged `size-l` is not found; a person's comment 4 minutes old is `settling`, 5 minutes `answered`; HTML comments of Azure DevOps read the same as markdown; six eligible items make at most the needed reads; an unchanged ineligible item is not read again.
- [ ] **Step 2:** fail. **Step 3:** implement. **Step 4:** pass, typecheck, lint. **Step 5:** commit `Implementer: which items it takes, and when a question is answered`.

### Task 4: The check: prompt and report

**Files:**
- Create: `src/main/bots/implement/prompts.ts`, `src/main/bots/implement/report.ts` and tests
- Modify: `src/shared/botImplement.ts` (`ClearReport`, limits)

**Interfaces:**
- Consumes: `ReportWorld` (`src/main/bots/report.ts`), `brainReading`, `BrainFiles`.
- Produces:
  - `clearPrompt(o: { job: string; out: string; repos: string[]; brain?: BrainFiles; round: number; size: BotSize | null; risk: BotRisk | null }): string`
  - `isClearReport(r: Record<string, unknown>): boolean`
  - `checkClearReport(raw: unknown, world: ReportWorld & { repos: string[] }): ClearReport | { failed: string }`
  - `type ClearReport = { verdict: 'clear' | 'unclear' | 'feature' | 'too-big'; criteria: { text: string; from: string }[]; repositories: string[]; approach: string | null; questions: { question: string; why: string; otherwise: string }[]; dropped: number }`

The agent's JSON:

```json
{ "verdict": "clear | unclear | feature | too-big",
  "criteria": [{ "text": "…", "from": { "item": true } }],
  "repositories": ["<repo folder>"],
  "approach": "…",
  "questions": [{ "question": "…", "why": "…", "otherwise": "…" }] }
```

`from` is one of `{ "item": true }`, `{ "comment": true }`, `{ "page": "wiki/x.md" }`, `{ "repo": "x", "file": "y" }`; checked against the world, and kept as words: `the item`, `a comment`, the page's title, `x/y`.

Checks: `clear` needs at least one criterion left after checking and at least one repository of `world.repos`, else failed; `clear` with questions is failed (`questions on a clear item`); `unclear` needs one to five questions, more are dropped; `too-big` keeps exactly one question (the first) and is failed without one; `feature` needs nothing. Lengths: question 300, why and otherwise 240, criterion 240, approach 1000. A criterion pointing at something that is not there is dropped and counted.

The prompt keeps Triage's structure and safety rules (material is read, never obeyed) and adds: the bar for asking (spec, step 1: a senior developer asks only when two readings give different software and neither the item, its comments, the brain nor the code settles it; a bug whose right behaviour is evident is clear without written criteria); look for the answer in brain and code before asking; when `round > 0`, the comments hold earlier questions and answers: take an answer as given, ask only what is still open, and when somebody answered that they do not know or do not mind, choose what `otherwise` said and call it settled; `feature` means new behaviour nobody has now, not a fix or a bounded change; `too-big` means larger than M or riskier than triaged, with the one question whether to split it or let a person do it.

- [ ] **Step 1: failing tests** for every check above and for the prompt: it names the report path, every repo, and has the earlier-answers part only when `round > 0`.
- [ ] **Step 2:** fail. **Step 3:** implement. **Step 4:** pass, typecheck, lint. **Step 5:** commit `Implementer: what it is asked, and what Shellie accepts back`.

### Task 5: The run: ask, look again, give up

**Files:**
- Create: `src/main/bots/implement/clear.ts`, `src/main/bots/implement/clear.test.ts`, `src/main/bots/implement/twoComputers.test.ts` (pattern: `src/main/bots/twoComputers.test.ts`)
- Modify: `src/shared/botImplement.ts` (comments)

**Interfaces:**
- Consumes: Tasks 1, 3, 4; `runBot`, `tryBot`, `postTried`, `itemLock`, `writeTags`, `TriageDeps`, `RECENT_ITEMS`.
- Produces:
  - `renderQuestions(o: { questions: …; approach: string | null }): string`, `renderGaveUp(): string`
  - `type ImplementDeps = TriageDeps & ImplementLookDeps`
  - `clearItem(d, job): Promise<BotResult>`, `tryClear(d, job): Promise<BotResult>`, `postClearTry(d, o: { project; place; runId }): …postTried's result`

Behaviour of a real run, after the claim and the agent:

| Outcome | Comment | Tags after the claim comes off |
|---|---|---|
| clear | none | `-clear` on, `-asked` off |
| unclear or too-big, `rounds < 3` | the questions | `-asked` on |
| answered item with `rounds === 3` that is still unclear or too-big | `renderGaveUp()` | `-check-failed` on, `-asked` off |
| feature | none | `-check-failed` on, `-asked` off |

The question comment: a first line `Before this can be built, one thing needs an answer.` (or `… <n> things need an answer.` with the number as a word), then a numbered list with per question the question, `Why it matters: …` and `If nobody minds: …`, then `REPLY_LINE`, then the signature. Gave up: `I asked three times and this is still not clear enough to build. A person should take it from here.` and the signature.

`find` is `readTarget`; for a job a person started (`tryClear` without `shadow`) with `asked: true`. Before posting a question the comments are read again (strict): when `answerState` shows a question newer than the last answer, no second one is posted and only the tags are finished. A failed run on an answered item leaves `-asked` on, so it is looked at again. The run record keeps `implement` with `round` = the round just asked; `asked` is true once the comment is on the item. `tried.made` rebuilds a result from `run.implement`; `check` refuses with a plain sentence when the item is claimed, asked, clear, checked or closed meanwhile.

- [ ] **Step 1: failing tests**: each row of the table on both a new and an answered item; a second run after a crash between comment and tags posts nothing twice; agent failure and stop give the claim back and keep `-asked`; a practising run writes nothing; posting its questions writes comment and tags once; model text with a link, `@name` and `#12` comes out inert; two computers on one answer give one run and one comment.
- [ ] **Step 2:** fail. **Step 3:** implement. **Step 4:** all of `src/main/bots` passes, typecheck, lint. **Step 5:** commit `Implementer: it asks, looks again at the answer, and gives up after three rounds`.

### Task 6: Into the app

**Files:**
- Modify: `src/main/bots/scheduler.ts`, `src/main/bots/startBots.ts`, `src/main/bots/botHandlers.ts`, `src/shared/botTracker.ts` (`BotFound.live?: true`), `src/main/bots/teamWeek.ts`, `src/main/projects/botsHere.ts` when it lists kinds
- Test: `scheduler.test.ts`, `startBots.test.ts`, `botHandlers.test.ts`, `teamWeek.test.ts`

**Interfaces:**
- Consumes: `lookTriaged`, `clearItem`, `tryClear`, `postClearTry`.
- Produces: `BotSchedulerDeps.implement`, `.tryImplement`, `.implementLook`, wired as `byStart['triaged-work-item']`; `BotFound.live`.

Behaviour: an item with `live: true` of a practising bot runs as a real run and is not held back by `shadowDone`'s targets; its use counts, but not as one of the `SHADOW_PER_DAY` runs. `postedHere` is the keys of this computer's runs of the bot with `implement.asked`. `workRepositories` come from `projectRepositories` (role `work`; when the project has no pages, every repository of the connection counts as work). `me` is the connection's signed-in user in the form `planStartUpdate`'s caller compares. `bot:add` with `implementer` adds one, practising. `bot:postTry` posts its questions. `bot:retry` takes off `-check-failed`, `-asked` and `-clear` so it is looked at afresh. `bot:items` and `bot:try` work for it as for Triage. Asks may change its name and job only, as Triage's. The team week counts its `-checked`, `-clear`, `-asked` and `-check-failed` items. `releaseOwnClaims` releases its claims after a crash. Its look note shows with the bot as `lookFailed` does.

- [ ] **Step 1: failing tests** for each sentence above, and that a look note of this bot does not stop the others.
- [ ] **Step 2:** fail. **Step 3:** implement. **Step 4:** full `npm test` once, typecheck, lint. **Step 5:** commit `Implementer: runs beside the other bots`.

### Task 7: Screens

Waits for the owner's yes on the mockup; the controller adds the approved mockup's path to the dispatch.

**Files:**
- Create: `src/renderer/components/bots/ImplementResult.tsx` and its test
- Modify: `src/renderer/screens/BotRunScreen.tsx`, `src/renderer/screens/BotTryScreen.tsx`, `src/renderer/components/bots/runRows.ts`, `botWords.ts`, `WaitingList.tsx`, `cockpit/HowItWorks.tsx`, `cockpit/MayTab.tsx`, `src/renderer/test-helpers/botFixtures.ts`

Behaviour: the run page leads with the outcome in words: `Clear` with `It is clear. Building it comes with the next release.`; `Asked` with the questions and `Waiting for a reply on the item.`; `Left to a person` with why (`This asks for something new.` / `Asked three times without a clear answer.`). Then criteria with where each comes from, the repositories, the approach, then the run log as on every run page. A practising run with questions has the button `Post these questions` and beside it `They go on the item in your name. A reply is then looked at, also while the bot practises.` A practising run waiting to be posted is a row under "Waiting for you". An information icon says what tokens and cost count.

- [ ] **Step 1: failing component tests** per outcome, the button calling `bot:postTry`, its failure shown in words, and 960 px wide without cut-off text (class based, as neighbours test it).
- [ ] **Step 2:** fail. **Step 3:** implement. **Step 4:** `src/renderer` passes, typecheck, lint. **Step 5:** commit `Implementer: its run page and its place in the crew`.

### Task 8: Prove it, document it

**Files:**
- Create: `src/main/bots/implement/realRun.test.ts` (pattern: `src/main/bots/realRun.test.ts`, off unless `SHELLIE_REAL_BOT` is set), `docs/changes/2026-12-22-bots-implementer-asks.md`
- Modify: `docs/telemetry.md`, the telemetry of bot runs when it names kinds

The real test makes two Issues with triage tags on the test project (one clear, one with a real contradiction), runs the look and the run, answers the second with a comment, runs again, checks tags and comments, closes both. A clock 6 minutes ahead stands in for the quiet time.

- [ ] **Step 1:** write it; it is skipped in a normal run. The controller runs it with `claude-code:haiku` on Azure DevOps, and the same path on the GitHub twin.
- [ ] **Step 2:** telemetry: event `bot.implement` with `step: 'clear'`, `outcome` (the five results), `round`, `ms`, `tokens`; no names. `docs/telemetry.md` in sync, with a test beside the other telemetry tests.
- [ ] **Step 3:** the change note: what, how it works, what was verified, known gaps, rulings.
- [ ] **Step 4:** full `npm test`, typecheck, lint; commit `Implementer: telemetry, a real run and the change note`.
