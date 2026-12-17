# Bots 3 of 4: the screens

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A colleague can add the Triage bot to a project, switch bots on for their computer, try the bot on an item, read a run and say whether it was right.

**Architecture:** `bot:*` channels in `src/shared/ipc.ts`, answered by `src/main/bots/botHandlers.ts` (a `Pick<Handlers, BotChannel>` built from the engine of #458). One view per project (`bot:get`, local and cheap) plus one for what colleagues' computers did (`bot:team`, from Azure DevOps, allowed to fail). The renderer mirrors dreams: `useBots()` keeps one view per project and refetches on `bot:changed`; five screens and one band read it.

**Tech Stack:** Electron main (TypeScript), React, zustand store, Vitest with Testing Library, `fakeApi`, `adoItems` and `fakeOpencode` stand-ins.

**Spec:** `docs/superpowers/specs/2026-12-05-bots-design.md` (sections "Each colleague's settings", "Try it", "Screens and entry points", "Where this differs from the boards"). Boards: https://claude.ai/artifact/JLFGiJ3fQzkMN7JFomK8r1 (1 Bots, 2 a bot, 3 a run, 4 Try, 5 switching on, 7 states, 8 project band).

## Global Constraints

- Only `bot:switchOn` sets `enabled: true`, and only with a tested model, a brain, at least one bot and the colleague's tick. `bot:save` never changes `enabled`, `model`, `testedModel` or `accepted`.
- A bot that is new, or may write more than was accepted, waits for `bot:accept` with a tick.
- One bot per kind per project; "Add the Triage bot" only. No "New bot", no "Describe a job".
- No navigation entry. The project page band is the front door. Home, For you, palette and telemetry are PR 4.
- Feedback stays on this computer; the words say "Kept on this computer". Nothing about dreams.
- Words of board 7 are used exactly; "three times" becomes "twice" (the engine leaves an item alone after two failures).
- A try counts against the limit and never posts by itself. "Post it" fails plainly when the item was triaged meanwhile.
- Styles in `src/renderer/styles/bots.css`, tokens only, both themes. Calm: no colour beyond the state dot, chips and risk tags.
- Each bot shows its kind's creature (`assets/bots/<creature>.png`) on a tinted tile.
- Change note `docs/changes/2026-12-05-bots-screens.md`; `CLAUDE.md` untouched.

## Review Focus

- A project whose brain is gone or outdated after bots were switched on: every screen still opens and says so.
- `bot:team` fails (token expired, offline): the Bots page shows local runs and one quiet line, not an error page.
- Two windows or a fast double click on "Switch on", "Post it", "Try": one effect.
- A job text with markdown, HTML or a very long line: shown as text, saved as typed.
- A run from before a model change, or with `report: null` (failed run): the run page shows the reason and no empty comment card.

---

### Task 1: The view and its channels (main)

**Files:** Create `src/shared/botView.ts`, `src/main/bots/botHandlers.ts`, `src/main/bots/botHandlers.test.ts`. Modify `src/shared/ipc.ts`, `src/main/ipc/handlers.ts`, `src/main.ts`, `src/main/dreams/dreamHandlers.ts` (export the model test as `DreamApi.testModel`, the one edit to dreams), `src/main/bots/scheduler.ts` (progress line of the running run), `src/main/brain/activity.ts` only if `Brain: bot` is not mapped yet.

**Interfaces (produces):**

```ts
// src/shared/botView.ts
export type BotCardState = 'on' | 'off-here' | 'needs-tick' | 'not-on';
export type BotCard = { bot: BotPage; creature: BotCreature; state: BotCardState;
  changed: { by: string; at: string } | null;            // last commit of bots/<id>.md
  week: { here: number; posted: number; failed: number; highRisk: number; tokens: number; eur: number | null } };
export type BotRunRow = Pick<BotRun, 'id'|'botId'|'itemId'|'itemTitle'|'startedAt'|'endedAt'|'outcome'|'reason'|'tokens'|'posted'|'feedback'> & { size: BotSize | null; risk: BotRisk | null };
export type BotsView = {
  project: string;                                       // the Azure DevOps project's name
  brain: { id: string; name: string; shared: boolean } | null;
  settings: BotsSettings;
  wait: BotWait; off: string | null;                     // off: why bots switched themselves off here
  broken: BotStatus['broken'];
  bots: BotCard[];
  runners: { name: string; since: string; me: boolean }[];
  running: { runId: string; botId: string; itemId: number; itemTitle: string; startedAt: string; kind: 'run' | 'try'; step: string | null } | null;
  queuedTry: { itemId: number } | null;
  usage: { tokens: number; limit: BotLimit };
  runs: BotRunRow[];                                     // this computer, newest first, at most 50
  signedInAs: string | null;
};
export type BotTeam = {
  claims: { itemId: number; title: string; by: string | null; since: string }[];   // tag triaging, not this computer's run
  triaged: { itemId: number; title: string; by: string | null; at: string; size: BotSize | null; risk: BotRisk | null }[];
  waiting: number;                                        // new items no computer has taken for 30 minutes
};
export type BotRunView = { run: BotRun; bot: BotPage | null; itemUrl: string | null };
export type BotTeamRun = { itemId: number; title: string; comment: string | null; by: string | null; at: string | null; tags: string[]; itemUrl: string | null };
export type BotPick = { id: number; title: string; type: string; note: string; state: 'new' | 'claimed' | 'triaged' };
```

Channels (all take the connection id first): `bot:get → BotsView`, `bot:team → BotTeam`, `bot:add → void` (the Triage page with the default job; refused when one of that kind exists or there is no brain), `bot:saveJob (botId, job) → void`, `bot:test (model) → {ok:true}|{ok:false;message}` (saves `model` and `testedModel` on success, clears a setup switch-off), `bot:save ({limit, when, mainsOnly}) → BotsSettings`, `bot:switchOn (acknowledged) → BotsSettings`, `bot:accept (botId, acknowledged) → BotsSettings`, `bot:switchOff → BotsSettings`, `bot:pause (paused) → BotsSettings`, `bot:botOff (botId, off) → BotsSettings`, `bot:items (query) → BotPick[]`, `bot:try (botId, itemId) → {runId: string|null; queued: boolean}`, `bot:stop → void`, `bot:run (runId) → BotRunView|null`, `bot:teamRun (itemId) → BotTeamRun`, `bot:postTry (runId) → {ok:true}|{ok:false;reason}`, `bot:dropTry (runId) → void`, `bot:feedback (runId, right, note) → void`, `bot:retry (itemId) → void`.

Refusals are thrown `Error`s with these exact messages: `Tick the box first`, `Test the model first`, `This project has no brain yet`, `The project has no bots yet`, `The project already has a Triage bot`, `The job cannot be empty`.

- [ ] Tests first (`botHandlers.test.ts`, real `BotStore`, a temp brain repo, `adoItems`, a fake scheduler): one per channel rule above, among them: `bot:switchOn` without tick, without tested model, without brain, without bots each refuse and leave `enabled` false; with all four it sets `enabled`, accepts every bot's grant and writes this computer into `brain/bots.json`; `bot:save` with `enabled: true` smuggled in leaves it false; `bot:accept` needs the tick; `bot:add` twice refuses; `bot:saveJob` commits `Brain: bot triage` and keeps `since`; `bot:get` card states for on / off-here / needs-tick / not-on; week counts; `bot:team` claims leave out this computer's running item; `bot:switchOff` takes the runner off; `bot:feedback` stores; `bot:postTry` passes the engine's refusal on.
- [ ] Implement, wire into `createHandlers` and `main.ts`, run `npx vitest run src/main/bots src/main/ipc`, typecheck. Commit.

### Task 2: The renderer's state and pieces

**Files:** Create `src/renderer/components/bots/useBots.ts` (as `useDreams.ts`, on `bot:changed`), `BotAvatar.tsx`, `BotStateLine.tsx` (board 7's lines from a `BotsView`), `RiskTags.tsx`, `botWords.ts` (+ tests); `src/renderer/styles/bots.css`. Modify `src/renderer/store.ts` (screens `bots`, `bot {botId}`, `bot-run {runId} | {itemId}`, `bot-try {botId, itemId?}`, `bot-setup`; `bots` follows the project, `bot-setup` and `bot-try` are transient), `src/renderer/App.tsx`.

`botWords.ts`: `stateLine(view, team) → { tone: 'work'|'calm'|'warn'|'bad'; text: string; sub?: string; action?: {label; do: ...} }` covering every row of board 7 that this PR can know: working here, a colleague working, no computer taking work, no bots yet, limit used, sign-in may not comment, another model answered, an item left alone, brain not shared, a bot waits for your tick, job changed, paused, waiting for agents/battery/a dream, only this computer.

- [ ] Tests first: `botWords.test.ts`, one case per state with the exact words. Implement. Commit.

### Task 3: The band and the Bots page (boards 8 and 1)

**Files:** Create `src/renderer/screens/project/BotsBand.tsx` (+ test), `src/renderer/screens/BotsScreen.tsx` (+ test). Modify `ProjectScreen.tsx` (band in the right column above Repos, per the spec).

- [ ] Tests first, by role and exact words: no brain → "A bot needs a brain" with New brain; no bots → "Fenix has no bots yet" + "Add the Triage bot"; a bot not on → "Let this computer run it"; on → chip "On here", the week line, Open and Try it; Bots page: the four facts, Waiting for you, the bot card, runs of this computer and of colleagues merged newest first, "Try again" on a failed post; `bot:team` failing shows "Could not ask Azure DevOps what your colleagues' computers did." and the local runs.
- [ ] Implement. Commit.

### Task 4: A bot and switching on (boards 2 and 5)

**Files:** Create `src/renderer/screens/BotScreen.tsx`, `BotSetupScreen.tsx` (+ tests).

- [ ] Tests first: the job as text; Edit the job → textarea, Save calls `bot:saveJob`, empty refused; rail (Starts when, May read, May write, Cannot, Posts as, This week) from `BOT_KINDS`; Switch off here / Switch on here; a bot that waits for a tick shows what it may do and the tick. Setup: four steps (Model with test, Limit, When, In your name), the tick, "Switch on" disabled until model tested and ticked, keyboard path Tab/Space/Enter through to Switch on, "Try Triage first".
- [ ] Implement. Commit.

### Task 5: Try and a run (boards 4 and 3)

**Files:** Create `src/renderer/screens/BotTryScreen.tsx`, `BotRunScreen.tsx` (+ tests).

- [ ] Tests first: pick list with find, an item being triaged by a colleague is not pickable; Run → progress line → "What it would post" with the comment rendered as the team sees it, tags it would add, chip "Nothing was posted", Post it / Run again / Throw away; a queued try says "Starts when the run on #n ends"; a failed try shows the reason. Run page: comment card, tags, "What it rests on" from the report, "How it went", "Was this right?" Right/Off with a note → `bot:feedback`, "Kept on this computer"; a failed run shows its reason and no comment card; a colleague's run shows the comment from Azure DevOps and no feedback.
- [ ] Implement. Commit.

### Task 6: The whole thing

- [ ] `npm run typecheck`, `npm run lint`, the renderer and main suites touched.
- [ ] A dev app on a separate data folder with a hand-made brain, the fake OpenCode and the stand-in Azure DevOps where possible: every board looked at in dark and light, screenshots.
- [ ] Change note, fresh review of the whole branch, fixes, PR.
