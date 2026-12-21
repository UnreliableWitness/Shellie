# Bot cockpit: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each computer chooses the agent and model of each bot, every bot has a cockpit page (how it works, state, cost, runs), and the Bots and New bot pages explain themselves to someone who never saw a bot.

**Architecture:** The model of a bot is resolved by one shared function over this computer's settings (`agents[botId]`, else the tested default). The scheduler holds bots one by one instead of all at once, and an agent's failures are counted under its model. The screens are rebuilt as small components in `components/bots/cockpit/` over a view (`bot:get`, new `bot:runs`) that carries state and figures already worked out in main and `src/shared`.

**Tech Stack:** Electron, React, TypeScript, Zod, Vitest. Formatter oxfmt.

**Spec:** `docs/superpowers/specs/2026-12-21-bot-cockpit-design.md`. Look: `design/mockups/bot-cockpit/` (Main, Cockpit, Wide). The spec's text wins over a mockup.

## Global Constraints

- The agent choice and the limits stay on this computer; nothing about them goes into the brain or the tracker.
- Upgrade: settings and `bots.json` from before parse unchanged, `model` stays the default, nobody is asked for an OK again. `botGrant` and `botSeen` do not change.
- `agents` holds only a model that passed `bot:test`. A failed test changes nothing.
- Agents: Claude Code (`claude-code:<sonnet|opus|haiku>`) or OpenCode (`provider/model`). No Copilot.
- On-disk and channel words stay (`kind: shadow`, `bot:shadow`, `off`). Screen words: Practising, Live, Needs your OK, Allow on this computer, This project's bots, New bot. No "crew", "shadow" or "tick" in any text a person sees.
- Tracker words come from `trackerWords`. UI text: plain short sentences, no em-dashes.
- Every figure has a `HelpTip` (`components/ui/HelpTip.tsx`) saying what it counts.
- No bot screen has a maximum width; at 960 × 600 nothing but a table in its own box scrolls sideways.
- Whole-team runs are read only when a person asks (up to 51 requests).
- Telemetry carries `claude` or `opencode`, never a model, bot or project name; `docs/telemetry.md` in step.
- Nothing in CLAUDE.md; one change note per pull request in `docs/changes/`.
- Per task: `npm run typecheck`, `npm run lint`, the touched tests. Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Merge a pull request only after reading that every check passed, never chained to the check command.

## Review Focus

- A model picked while that bot runs: the run ends under the model it began with, its record says so, the next run uses the new one. Test in Task 3.
- Two pickers clicked in quick succession, or the page left while a test goes: the model asked for last is kept when it passes, whatever order the answers come in, and the picker shows what is saved, not what was clicked. Test in Task 4.
- A project with 200 runs of a busy bot: the quiet bot's week is still right. Test in Task 2.
- Stopping bots on this computer, a colleague changing a bot meanwhile, turning on again: only that bot needs an OK, the others start. Test in Task 3.
- A bot removed by a colleague while its cockpit is open, or while it runs here: the page says it is gone with a way back, and the run stops without a post. Test in Task 7.

---

## Pull request 1: the agent per bot

Before Task 1, and before each pull request: bring `main` in (PR #594 touches the same styles).

### Task 1: Settings and the one rule

**Files:** Modify `src/shared/bots.ts`, `src/shared/bots.test.ts`.

**Produces:**
```ts
// BotsSettingsSchema gains
agents: z.record(z.string(), z.string()).default({}),            // botId (or NEW_BOT) -> tested model
limits: z.record(z.string(), z.number().int().positive()).default({}), // botId -> tokens a day
export const defaultModelOf = (s: BotsSettings): string | null;  // s.model when s.testedModel === s.model, else null
export const botModelOf = (s: BotsSettings, botId: string): string | null; // agents[botId] ?? defaultModelOf(s)
export function withoutBot(s: BotsSettings, botId: string): BotsSettings; // drops it from agents, limits, off, accepted, acceptedSince
export function moveAgent(s: BotsSettings, from: string, to: string): BotsSettings;
```

- [ ] **Tests:** settings without the new keys parse to `{}` for both; `botModelOf` gives the own model, else the tested default, else null (also when `model` is set and `testedModel` differs); an own model equal to the default stays when the default changes; `withoutBot` leaves other bots alone; `moveAgent` from `NEW_BOT` leaves no `+new` key, and is a no-op without one.
- [ ] Run `npx vitest run src/shared/bots.test.ts`, see them fail; implement; pass; commit `Bots: an agent and a limit per bot in this computer's settings`.

### Task 2: Failures per model, runs and use per bot

**Files:** Modify `src/main/bots/BotStore.ts`, `src/main/bots/opencodeBot.ts`, `src/main/bots/ceiling.ts`, `src/main/bots/run/driver.ts`; tests beside them.

**Produces:**
```ts
// opencodeBot.ts
export class BotLimitReached extends BotCallFailed {}      // every limit reason withCeiling throws
// driver.ts
export class AgentFailure extends SetupFailure {}          // WRONG_MODEL
BotResult.kind?: 'item' | 'setup' | 'agent' | 'limit';
// ceiling.ts: withCeiling gains `bot?: Room | null`; reason "Stopped at this bot's daily limit: …" / "This bot's daily limit is used up"
// BotStore.ts
type ModelSetup = { failures: number; lastAt: string | null; off: string | null };
modelSetup(project: string, model: string): ModelSetup;
modelFailed(project: string, model: string, reason: string): Promise<void>;   // off at SETUP_OFF_AFTER
modelOff(project: string, model: string, reason: string): Promise<void>;
modelOk(project: string, model: string): Promise<void>;      // failures 0, an `off` stays
clearModel(project: string, model: string): Promise<void>;
usedBy(project: string, botId: string, day: string): number; // tokens, also of tries thrown away since
```
- `failure()` order: stopped; `BotLimitReached` is `limit`; `AgentFailure` and a `BotCallFailed` that did not time out are `agent`; what `setupReason` names otherwise, or anything after `wrote`, is `setup`; the rest `item`. `limit` and `agent` release the claim as `setup` does and count nothing against the target.
- `finish` adds a run's tokens to its bot's day once, when the run gets its first `endedAt`. The day is the local day it ended.
- `start` keeps the newest 200 runs per bot (`KEEP`), not per project.

- [ ] **Tests:** each failure kind from a driver run with a fake call (sign-in failure of the agent, wrong model, limit before and during, tracker 401 during find and during post, timeout); a file without the new keys loads; five `modelFailed` switch off that model only; `dropTry` keeps `usedBy`; finishing twice counts once; 250 runs of bot A leave bot B's 3 in place; `withCeiling` stops at whichever of the three rooms is the least and says which.
- [ ] Fail, implement, pass, commit `Bots: an agent's failures count under its model, and runs are kept per bot`.

### Task 3: The scheduler holds bots one by one

**Files:** Modify `src/main/bots/scheduler.ts`, `src/main/bots/startBots.ts`, `src/shared/botView.ts`; tests `scheduler.test.ts`, `startBots.test.ts`.

**Consumes:** Tasks 1 and 2.

**Produces:**
```ts
// botView.ts
export type BotHold = 'no-model' | 'model-gone' | 'agent-off' | 'agent-waits' | 'no-price' | 'bot-limit';
BotWait gains 'held';   // every bot that may run is held, not all for want of a model
// scheduler.ts: BotFacts.modelKnown is replaced by
hold: (bot: BotPage) => BotHold | null;
export function nextStep(f: BotFacts): { run: BotPage[]; held: Record<string, BotHold> } | { wait: BotWait; held: Record<string, BotHold> };
export function holdOf(o: { model: string | null; known: boolean; setup: ModelSetup; priced: boolean; limit: BotLimit;
  used: number; own: number | null; now: number }): BotHold | null;   // tested in the order of BotHold's list
BotStatus gains held: { id: string; hold: BotHold; reason: string | null }[];
// startBots.ts
holdOfBot(project: string, bot: Pick<BotPage, 'id'>): { hold: BotHold | null; reason: string | null };
```
- `held` is worked out for ticked bots after `needs-tick`; the project-wide waits keep their order. All held for `no-model` or `model-gone` gives `model-missing`; all held otherwise gives `held`.
- `no-price` only with `limit.kind === 'eur'`. `agent-waits` is `SETUP_BACKOFF_AFTER` failures within `SETUP_BACKOFF_MS`.
- A job's model is `botModelOf(settings, bot.id)` read when the job starts. A try of the bot being made uses `NEW_BOT`'s. `tryItem` refuses with the hold's reason for every hold but `agent-waits`.
- Result kinds: `agent` calls `modelFailed` (`WRONG_MODEL` calls `modelOff`), drops only the queued items of bots on that model, and leaves the item an hour; `limit` counts nothing and leaves the item in the queue; `setup` as today. Posted or practised calls `setupOk` and `modelOk`.
- `agentCall` finds the bot of the run by `store.run(project, runId)` and passes its room (`limits[botId] - usedBy`) to `withCeiling`.

- [ ] **Tests:** the table in `scheduler.test.ts` moved to the new facts; two bots on two models, one model failing five times: the other keeps running and its queue is kept; wrong model on one leaves the other on; a tracker failure five times still switches the project off; a limit stop switches nothing off and backs off nothing; a bot at its own limit waits alone and runs after midnight; `no-price` holds one bot under a euro limit; the model changed during a run; stop, another bot's page changed, `switchOn` with `{}`: only the changed one waits.
- [ ] Fail, implement, pass, commit `Bots: one bot without a working agent no longer stops the others`.

### Task 4: Handlers and view

**Files:** Modify `src/shared/ipc.ts`, `src/shared/botView.ts`, `src/main/bots/botHandlers.ts`, `src/main/projects/botsHere.ts`, `src/renderer/test-helpers/botFixtures.ts`; tests `botHandlers.test.ts`, `botsHere.test.ts`.

**Produces:**
```ts
'bot:test':       { args: [connectionId, model: string, botId?: string]; result: {ok: true} | {ok: false; message: string} };
'bot:useDefault': { args: [connectionId, botId: string]; result: void };
'bot:limitOf':    { args: [connectionId, botId: string, perDay: number | null]; result: void };
// BotCard gains
agent: { own: string | null; model: string | null };
hold: { why: BotHold; reason: string | null } | null;
limit: { perDay: number | null; used: number };
```
- `bot:test` with a bot id saves `agents[botId]`, and the default too when there is no tested default; without one it saves the default. A pass calls `clearModel` for that model and no longer clears the project's switch-off. With a euro limit it refuses an unpriced model before testing: "Your limit is in euros and Shellie has no price for this model. Change the limit to tokens first."
- `bot:save` refuses a euro limit unless every bot that is on here has a priced model; `euroLimitOffered` says the same.
- `bot:switchOn` needs a usable model for each bot in `seen` and none for `{}`; it keeps every earlier OK.
- `bot:ask` and `bot:try` use `botModelOf`. `bot:addMade` moves the agent, `bot:draftDrop` of `NEW_BOT` drops it. Bots gone from the brain are removed from `agents` and `limits` when the pages were read without error.
- `botsHere` asks per bot whether it has a model.

- [ ] **Tests:** one per rule above, plus: a failed test leaves the old choice; two tests answered out of order keep the last asked; an unreadable brain removes no choice; the ask runs with that bot's model.
- [ ] Fail, implement, pass, commit `Bots: choose, test and reset one bot's agent`.

### Task 5: The picker, on today's pages

**Files:** Create `src/renderer/components/bots/AgentPicker.tsx`, `AgentPicker.test.tsx`. Modify `BotScreen.tsx`, `BotMakeScreen.tsx`, `BotSetupScreen.tsx` (its step 1 becomes the picker), `BotAsk.tsx`, `BotTryScreen.tsx`, `botWords.ts`, `docs/telemetry.md`.

**Produces:**
```tsx
export function AgentPicker(p: { project: string; view: BotsView; botId: string | null; /* null: the default */ from: 'cockpit' | 'new-bot' | 'allow' | 'default' }): JSX.Element;
export const holdWords: (h: NonNullable<BotCard['hold']>, card: BotCard) => string;  // botWords.ts
```
- Two selects, Agent and Model. The first choice of Agent for a bot is "This computer's default (Claude Code, Haiku)", or "This computer's default (none yet)" disabled. Picking an agent shows its models with "Choose a model"; picking a model tests it. Line below: "Testing this model…", "Tested, ready", or "Not changed: <reason>" with Try again. Test again is always there.
- An agent not found is listed, disabled, "(not found)". OpenCode's list loading, unreadable, or without the saved model (kept, marked "not listed any more") each have a line.
- Telemetry `bot.agent`: `agent`, `from`, `ok`.

- [ ] **Tests:** each state above; a failed test puts the saved model back in the select; leaving the page during a test is quiet; the bot page and Make a bot each show the picker for their bot.
- [ ] Fail, implement, pass, commit `Bots: pick the agent on the bot's page and while making one`.
- [ ] Full `npm test`. Real run: `SHELLIE_REAL_BOT=claude-code:haiku SHELLIE_REAL_BOT_OUT=<file> npx vitest run src/main/bots/custom/realRun.test.ts` (creates and closes one Issue on the test project). Change note `docs/changes/2026-12-21-bots-agent-per-bot.md`. Open pull request 1; merge when green.

---

## Pull request 2: the Bots page and the cockpit

### Task 6: States and figures

**Files:** Create `src/shared/botState.ts`, `src/shared/botFigures.ts`, with tests. Modify `src/shared/botView.ts`, `src/shared/ipc.ts`, `botHandlers.ts`.

**Produces:**
```ts
// botState.ts
export type BotState = 'cannot' | 'needs-ok' | 'off-here' | 'all-off' | 'no-agent' | 'practising' | 'live';
export function botState(v: BotsView, card: BotCard): BotState;    // first that is true, in this order
export const STATE_WORDS: Record<BotState, { name: string; says: string }>;
// botFigures.ts
export type BotFigures = { days: { key: string; done: number; failed: number }[]; runs: number; failed: number;
  eur: number | null; unpriced: number; averageEur: number | null; tokens: number };
export function botFigures(runs: FigureRun[], now: number): BotFigures;  // seven local days, today last
export const eurWords: (f: BotFigures) => string;   // "€1.76", "€1.76 and 2 runs without a price", "No runs yet"
// BotCard gains figures: BotFigures; allowed: boolean; judged: { runs: number; right: number; wrong: number; open: string[] }
// BotsView gains lastLook: number | null; BotRunRow gains model: string; eur: number | null
'bot:runs': { args: [connectionId, botId: string, o: { failed?: boolean; skip: number }]; result: { rows: BotRunRow[]; more: boolean } }; // 50 at a time
```
- `eur`, `tokens`, `averageEur` count every run that used the agent, tries and failures too; `runs` and `days` leave tries out and count practice. A run without tokens used no agent and counts for neither cost nor average.
- `says`: Practising "It does the real work and shows the result only here."; Live "It posts what it finds, for the whole team to see."

- [ ] **Tests:** each state and each pair whose order matters (a new bot on a computer that runs none is `needs-ok`; an allowed one there is `all-off`); figures over a summer-time change, with an unpriced run, a try, a practice run, a keeper's `skipped`; paging and `failed`.
- [ ] Fail, implement, pass, commit `Bots: one state and one set of figures per bot`.

### Task 7: Remove a bot

**Files:** Modify `src/main/bots/pages.ts` (`Change.files[].text: string | null`, null removes), `botHandlers.ts`, `ipc.ts`, `scheduler.ts`; tests.

**Produces:** `removeBot(d: BrainWriter, brainDir: string, id: string): Promise<void>`; `'bot:remove': { args: [connectionId, botId: string]; result: { expected: boolean } }` (`expected`: the project's page still lists it); scheduler `dropBot(project, botId): Promise<void>` stops its run and empties its queue. When a brain sync takes away the page of the bot that is running here, `bot:changed`'s next read of the pages calls it too.

- [ ] **Tests:** one commit removing only that file; a failed commit puts it back; draft, agent, limit and OK gone; its run stopped with no post, also when a colleague's removal arrives by sync; other bots' queues kept; removing a bot a colleague already removed is quiet; added again it needs an OK.
- [ ] Fail, implement, pass, commit `Bots: remove a bot from the project`.

### Task 8: The Bots page

**Files:** Rewrite `BotsScreen.tsx`. Create `components/bots/BotTable.tsx`, `ReadyToAdd.tsx`, `HowBotsRun.tsx`, `screens/BotsScreen.test.tsx`. Delete `BotSetupScreen.tsx`. Modify `store.ts` (`{ kind: 'bots'; panel?: 'limit' | 'when' }`, no `bot-setup`), `App.tsx`, `useBotActions.ts`, `BotAsk.tsx`, `BotMakeScreen.tsx`, `BotTryScreen.tsx`, `JoinProject.tsx`, `ProjectComputerFix.tsx`, `WaitingList.tsx`, `botWords.ts`, `BotScreens.test.tsx`.

- Sections, order and words as spec section 3, all six. Sentence under the title: "A bot does one small job every time something happens in your project, like reviewing each new pull request. It runs on your computer while Shellie is open."
- **Turn bots on here** calls `bot:switchOn` with `{}`. Adding a ready-made bot goes to its cockpit.
- `HowBotsRun` holds `AgentPicker botId={null}`, `LimitStep` with the no-limit question, the all-projects limit, when, mains, the name posted in with the sentence about cost from today's step 4, the team this week, pause for the whole team, stop here. `panel` opens it and moves the focus there.
- `runRows` and the run table leave the page; `runRows` moves to `components/bots/runRows.ts` for Task 9.

- [ ] **Tests:** each of today's page cases in `BotScreens.test.tsx` moved or replaced, plus: no brain, no bots, never on, stopped with bots allowed before (names them), switched off by Shellie, paused by the team, a bot at work with Stop, "2 failed", the panel's settings each saved, no text with crew, shadow or tick (`expect(document.body.textContent).not.toMatch(/crew|shadow|\btick/i)`).
- [ ] Fail, implement, pass, commit `Bots page: what bots are, what needs you, and the bots in one table`.

### Task 9: The cockpit

**Files:** Rewrite `BotScreen.tsx` as head, state card and tabs. Create in `components/bots/cockpit/`: `StateCard.tsx`, `AllowCard.tsx`, `HowItWorks.tsx`, `Figures.tsx`, `RunList.tsx`, `JobTab.tsx`, `MayTab.tsx` (`BotMay` moves here as three lists), and `screens/BotScreen.test.tsx`. Modify `botWords.ts`, `bots.css`, `BotRunScreen.tsx`, `BotTryScreen.tsx`, `BotTeamWeekScreen.tsx`, `BotsBand.tsx`, `BotsLoading.tsx`.

- Spec section 4 is the content. `HowItWorks` step texts come from `START_MENU`, `readMenu`, `WRITE_MENU`, with own lines for Triage and the Brain keeper.
- `AllowCard`: `bot:accept` when bots are on here, else `bot:switchOn` with this bot alone, naming the bots that start again. The button waits for the box and a usable model. "Not on this computer" is `bot:botOff`.
- `StateCard`: right-now line from `nowLine` narrowed to this bot, `hold` first, "Nothing new, looked 3 minutes ago" from `lastLook`; practice counts from `judged`.
- `RunList`: filters This computer, Whole team, Failed; Whole team reads `bot:teamWeek` and Triage's `bot:team` on the first click only; a row without a known person says "a colleague's computer".
- PR #594 (every screen full width, note `docs/changes/2026-12-21-full-width-screens.md`) already takes most page widths off `bots.css` and `dreams.css`: bring `main` in before this task, keep its rules where the redesign does not replace them.
- Full width, whatever is left after #594: remove `max-width` from `.bots-body` and every bots rule in `bots.css` that caps a page or a card; grids `repeat(auto-fit, minmax(230px, 1fr))`; job and asks side by side from 1100 px.

- [ ] **Tests:** each state's card and action; the box, then Allow, on a computer that runs none; no `bot:teamWeek` call before Whole team; figures' help texts; the keeper has no Try it now and shows its proposals; Remove asks once more and leads to the Bots page; a bot that is gone; the words check of Task 8 on every bot screen.
- [ ] Fail, implement, pass, commit `A cockpit per bot`.
- [ ] Render every bot screen at 960 × 600, 1280 × 800 and 2560 × 1440, dark and light, with the fixtures (temporary `zz-*.html` page, `npx vite --config vite.renderer.config.mts`, headless Chrome), look at each, delete the temporary files. Then a dev app on a scratch folder and its own debug port. Full `npm test`. Change note `docs/changes/2026-12-21-bots-cockpit.md`. Open pull request 2; merge when green.

---

## Pull request 3: New bot

### Task 10: A brief the agent fills in

**Files:** Modify `ipc.ts`, `botHandlers.ts`, `ask/prompt.ts`; tests `botHandlers.test.ts`, `ask/askBot.test.ts`.

**Produces:** `'bot:ask'` gains a last argument `brief?: boolean`. Only for `NEW_BOT`: the ask text is the brief, the agent makes the whole bot (`make: true`) though the job holds that text; a name typed before is kept; the ask's `before` is the draft with the brief as its job, so Undo brings back what was typed.

- [ ] **Tests:** the four rules; `brief` for another bot is refused; without `brief` nothing changes. Fail, implement, pass, commit `New bot: the agent fills in the page from a brief`.

### Task 11: The New bot page, also for a bot that exists

**Files:** Rewrite `BotMakeScreen.tsx` as `BotEditScreen.tsx` (`{ botId: string }`), rework `BotForm.tsx`; store screen `{ kind: 'bot-edit'; botId: string }`, `NEW_BOT` included, replacing `bot` with `NEW_BOT`. Create `components/bots/BotSentence.tsx`, `screens/BotEditScreen.test.tsx`.

**Produces:** `botSentence(text: BotText, model: string | null, words: TrackerWords): string`, for example "When a work item is created, Claude Code (Haiku) reads it and the brain, and leaves a comment on it."

- Spec section 5 is the content: five questions; what a start cannot read is not shown; one possible write is text. Buttons Add it, practising; Try it on a real item; Start over. For an existing bot of blocks: no question 5, and Save for the team, Try the draft, Discard, with "Saving asks every colleague for their OK again" when `blockChanges` has a line with `more`.
- Change on the cockpit's steps 1, 2 and 4 opens it, on that question. Triage and the Brain keeper have no Change.

- [ ] **Tests:** the sentence for each of the five starts; Fill in the rest off without an agent, and Undo after it; adding without an agent; editing an existing bot saves its draft and not before; a draft left by an ask opens in the form; a start changed so that a read falls away. Fail, implement, pass, commit `New bot: five questions and the bot in one sentence`.
- [ ] Screens at the three sizes as in Task 9; the real ask (`SHELLIE_REAL_BOT=claude-code:haiku npx vitest run src/main/bots/ask/realAsk.test.ts --disable-console-intercept`). Full `npm test`. Change note `docs/changes/2026-12-21-bots-new-bot-page.md`. Open pull request 3; merge when green.

## After merging

Tell the owner what only they can check: the cockpit on real Azure DevOps, two agents side by side for a day, Windows.
