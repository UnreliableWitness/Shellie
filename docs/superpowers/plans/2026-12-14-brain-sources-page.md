# Brain Sources Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Sources" tab in the brain that shows every channel feeding it (status, a 14-day strip, last result, what needs the person) with a detail panel per channel, and that becomes the home of the Azure section.

**Architecture:** A pure model (`sourcesModel.ts`) turns what the renderer already has (the brain, its health, pages, the run log, the project's dreams and bots views, the Azure status) into rows; a hook gathers those inputs; small presentational components draw the list, the strip and the detail panel. No new main-process code except one reader function in `src/shared/brainRuns.ts`.

**Tech Stack:** React, TypeScript, Vitest with Testing Library, the existing `fakeApi` test helper. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-13-brain-sources-and-settings-design.md` (sections "Sources page", "What moves", "Constraints"). Mock: https://claude.ai/artifact/4kz2SY2MMtaRfw5E8nKpuq, board "Brain › Sources". The run log it reads is described in `docs/changes/2026-12-13-brain-run-log.md`. This is step 2 of 3; the Settings page gets its own plan.

## Global Constraints

- Build the approved mock: a list in three groups on the left, one detail panel on the right, a band of four tiles below. Not a reinterpretation.
- Rows, in this order and these groups, with these names: **Written knowledge**: "Azure DevOps wiki", "Files and notes you add", "Dreams", "Colleagues"; **The work**: "Task sessions", "Work items and pull requests"; **The running system**: "Azure". No "Repositories" and no "Merged work" row.
- A figure with no record behind it is not shown. Every figure in a detail panel has a `HelpTip` saying what it is made of.
- The status dot is never the only signal: each row states its state in words.
- No new AI cost: the page only reads. "Refresh all" starts the wiki refresh, the sync with colleagues and the Azure read, and never an agent job.
- Each control lives on one page: the Azure section is removed from the card in Settings › Project › Brains when it is added here.
- Nothing new appears on Read, Ask, Add, Explore or History.
- Works at 960 × 600 (the detail panel goes under the list), in dark and light.
- Words on screen are plain sentences in the mock's style; never the job names "sync", "lint", "capture job".
- Telemetry: only `brain.screen.action` with new action values, counts and fixed names only; `docs/telemetry.md` updated in the same task that adds a value.
- On a shared brain where another computer keeps it, a channel whose runs happen there shows "Runs on <keeper>'s Shellie" and no strip (wiki refresh, task-session lessons). Channels that run here keep their strip.
- Until the run log holds 14 days, the page says "Recorded since <date>" under the list.
- Checks: `npm test`, `npm run typecheck`, `npm run lint`. Change note in `docs/changes/2026-12-14-brain-sources-page.md`; nothing added to `CLAUDE.md`.
- Commits end with the Co-Authored-By line of the model that wrote them.

## Review Focus

- A brain with nothing set up (no wiki, not shared, no Azure, no runs): every row renders in its "not set up" state with one line saying what setting it up gives; nothing throws on `null` health or an empty run log.
- One input fails to load (`dream:get`, `bot:get`, `brain:azure:status` or `brain:runs` rejects): its row says it could not be read; the other rows still render.
- The page is open while a read or refresh runs: the row and panel follow `brain:changed` and the Azure progress event without flicker or a lost selection.
- A long keeper or environment name, and a narrow window: nothing overflows the row; the strip never wraps under the text at 960 px.
- The person presses an action twice quickly (Refresh now, Sync now): one call, the button disabled while it runs.

---

### Task 1: The last-run reader

**Files:**
- Modify: `src/shared/brainRuns.ts`
- Test: `src/shared/brainRuns.test.ts`

**Interfaces:**
- Produces: `lastRun<T extends BrainRun>(runs: T[], channel: BrainRunChannel): T | null` (the run of that channel with the greatest valid `at`; a run with an unparsable `at` is ignored); `recordedDays(since: string | null, now: Date): number` (whole local days from `since`'s day to today, inclusive; 0 for null or unparsable).

- [ ] **Step 1: Failing tests**

```ts
it('lastRun is the latest run of the channel, whatever the order', () => { /* three wiki runs out of order + one azure → the newest wiki */ });
it('lastRun is null without a run of that channel', () => expect(lastRun([azureRun], 'wiki')).toBeNull());
it('lastRun ignores a run whose at does not parse', () => {});
it('recordedDays counts today as 1 and thirteen days ago as 14', () => {});
it('recordedDays is 0 for null and for a date that does not parse', () => {});
```

- [ ] **Step 2: Run** `npx vitest run src/shared/brainRuns.test.ts` — FAIL.
- [ ] **Step 3: Implement** both, using `dayStart` from `src/shared/time.ts`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — `git commit -m "Sources: last run and recorded days"`

---

### Task 2: The model: inputs to rows

**Files:**
- Create: `src/renderer/components/brain/sources/sourcesModel.ts`
- Test: `src/renderer/components/brain/sources/sourcesModel.test.ts`

**Interfaces:**
- Consumes: `BrainView`, `BrainHealth`, `BrainPageRow` (`src/shared/brain.ts`), `BrainRunsView`, `dayStrip`, `weekRuns`, `sumCounts`, `lastRun`, `DayMark` (`src/shared/brainRuns.ts`), `DreamView` (`src/shared/dreams.ts`), `BotsView` (`src/shared/botView.ts`), `AzureStatus` (`src/shared/brainAzure.ts`).
- Produces:

```ts
export type SourceId = 'wiki' | 'files' | 'dreams' | 'team' | 'sessions' | 'keeper' | 'azure';
export type SourceTone = 'ok' | 'run' | 'warn' | 'bad' | 'off';
export type SourceAction = 'refresh-wiki' | 'capture' | 'add-files' | 'open-dreams' | 'sync' | 'open-bots' | 'open-settle' | 'update-skills' | 'none';
export type Loaded<T> = { ok: true; value: T } | { ok: false };            // an input that failed to load is { ok: false }
export type SourcesInput = {
  brain: BrainView; lessonPages: number; runs: Loaded<BrainRunsView>;
  dreams: Loaded<DreamView>; bots: Loaded<BotsView>; azure: Loaded<AzureStatus>;
  conflicts: number; now: Date;
};
export type SourceLine = { label: string; value: string; help: string };
export type SourceRow = {
  id: SourceId; group: 'written' | 'work' | 'system'; name: string; sub: string;
  tone: SourceTone; state: string; last: string;
  strip: DayMark[] | null;                     // null: no strip (runs elsewhere, or the run log did not load)
  elsewhere: string | null;                    // "Runs on Anna's Shellie"
  story: string;
  needs: { text: string; button: string; action: SourceAction } | null;
  lines: SourceLine[];
  action: { button: string; action: SourceAction } | null;   // the panel's main action
};
export const SOURCE_GROUPS: { id: SourceRow['group']; title: string; note: string }[];
export function sourceRows(input: SourcesInput): SourceRow[];             // always seven rows, in the fixed order
export function headerCounts(rows: SourceRow[]): { ok: number; running: number; needsYou: number; notSetUp: number };
export function tiles(input: SourcesInput): { label: string; value: string; note: string; share: number | null; help: string }[]; // four
```

Row rules (each is a test; times are worded with the existing date helpers the brain screen uses, found in `src/renderer/components/brain/`):

| Row | Not set up (`off`) | Needs you (`warn`, or `bad` for a failure) | Running (`run`) | Otherwise (`ok`) | Lines (this week from the run log unless said) |
|---|---|---|---|---|---|
| wiki | `brain.wiki === null`: state "Not set up", needs "Choose the wiki this brain follows." → `update-skills` is NOT used; button "Open settings", action `none` handled by the screen as a link to app Settings | last `wiki` run `failed`: "The last refresh failed." / "Refresh now" / `refresh-wiki` | none | state "Up to date", last = time of `brain.lastRefreshAt` + "· N pages changed" from the last run's counts | Pages (`health.mirrorPages`), Changed this week (sum of added+changed+removed), Refreshes |
| files | never off | `health.uncaptured > 0`: "N files were added but not yet read into pages." / "Capture N files" / `capture` | a `capture` job queued or running in `brain.jobs` | "Up to date" | Not captured (`health.uncaptured`), Pictures described (`health.pictures.described` of `total`), Captures this week |
| dreams | dreams input ok and no journal entry for this brain: state "No dream has changed this brain yet" | never | none | "Up to date"; last = latest entry | Dreams that changed the brain, Pages added (sum of `closed.brain.added`) — from the journal, matched by `view.brains[entry.repoId]?.id === brain.id` |
| team | `brain.sharing === null`: "Not shared"; action button "Share with colleagues" is not offered here (stays in the header) | status `held` / `unreachable` / `unauthorized` / `signInEnded`: one sentence each; `conflicts > 0`: "N differences wait to be settled." / "Settle" / `open-settle` | status `pending` | "In sync"; last = later of `lastPullAt`, `lastPushAt` | Received and Sent this week (sum of counts `received`, `sent`, worded "times something arrived/was sent" since a pull records 1), Waiting to send (`sharing.ahead` when present), People (`keeper.members.length + 1`) |
| sessions | no lesson page and no `sessions` run: "No task has taught this brain yet" | never | a `lessons` job in `brain.jobs` | "Up to date" | Lesson pages (`lessonPages`), Sessions read this week |
| keeper | bots input ok and `bots.value.brain?.id !== brain.id` or no keeper bot: "Not set up" | open proposals > 0: "N proposed page changes wait for your yes or no." / "Review N proposals" / `open-bots` | none | "Up to date" | Proposals this week, Accepted, Declined (run counts `accepted`, `declined`) |
| azure | azure input ok and no environments in `config`: "Not set up"; `az` missing or signed out, or skills below 17 (`azureReady`): needs, button "Update skills" (`update-skills`) only for the skills case, else `none` (the mounted section shows the step) | `azure.value.last` with `ok: false` and a problem: "The last read failed." | `azure.value.reading` | "Up to date"; sub "N environments · M resources" from `overviews` | none in the model: the panel mounts the Azure section (Task 4) |

- An input that is `{ ok: false }` gives its row tone `bad`, state "Could not be read", `strip` null, no lines, and no throw. `runs` not ok: every row's `strip` is null and week figures are left out (lines that come from health stay).
- `elsewhere`: when `brain.keeper` exists and `!brain.keeper.me`, rows `wiki` and `sessions` get `elsewhere = "Runs on <keeper.name>'s Shellie"` and `strip = null`.
- `headerCounts`: `warn` and `bad` count as needsYou; `run` as running; `off` as notSetUp; `ok` as ok.
- `tiles`: "Waiting to be captured" (`health.uncaptured` files; share = captured ÷ all non-wiki sources when both known), "Pictures described" (`described` of `total`), "Tidied by Shellie this week" (sum of `tidy` runs with outcome `changed`), "Agent tokens today" (`health.tokensToday` of `brain.options.dailyTokenCap`). `health === null`: values "…" and share null.

- [ ] **Step 1: Failing tests.** One `describe` per row with a test per column of the table, plus: "always seven rows in the fixed order with the group of each"; "an input that failed marks only its row"; "runs not loaded: no strip anywhere, health lines stay"; "another computer keeps it: wiki and sessions say where they run and have no strip, team keeps its strip"; "`health` null does not throw and files says its state without numbers"; `headerCounts` for a mixed list; the four tiles with and without health. Build inputs with `brainView()` from `src/renderer/test-helpers/brainFixture.ts` and small local builders for runs, dreams, bots and Azure.
- [ ] **Step 2: Run** `npx vitest run src/renderer/components/brain/sources` — FAIL.
- [ ] **Step 3: Implement `sourcesModel.ts`** as pure functions, one small function per row, no React and no `api()`.
- [ ] **Step 4: Run** — PASS; `npm run typecheck`.
- [ ] **Step 5: Commit** — `git commit -m "Sources: the model that turns what Shellie knows into rows"`

---

### Task 3: Gathering the inputs

**Files:**
- Create: `src/renderer/components/brain/sources/useBrainSources.ts`
- Test: `src/renderer/components/brain/sources/useBrainSources.test.tsx`

**Interfaces:**
- Consumes: `api().invoke` channels `brain:runs` (brainId), `dream:get` (connectionId), `bot:get` (connectionId), `brain:azure:status` (brainId, askAz = false); `useBrainChanged` (`src/renderer/hooks/useBrains.ts:16`); the event `brain:azure:progress`.
- Produces: `useBrainSources(brain: BrainView | null, active: boolean): { runs: Loaded<BrainRunsView> | null; dreams: Loaded<DreamView> | null; bots: Loaded<BotsView> | null; azure: Loaded<AzureStatus> | null; reload: () => void }` (`null`: still loading). Nothing is fetched while `active` is false; the four calls start together when it turns true, and again on `brain:changed` for this brain and when an Azure progress event ends (`progress === null`).

- [ ] **Step 1: Failing tests** (with `installFakeApi` and `renderHook`): "fetches nothing while not active"; "fetches the four inputs together when active"; "a rejecting call gives `{ ok: false }` for that input only"; "refetches on brain:changed for this brain and not for another"; "refetches when an Azure read ends"; "a slow answer of an earlier fetch does not overwrite a newer one"; "asks Azure without asking `az`" (second argument false).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the hook (`Promise.allSettled`, a request counter against stale answers).
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — `git commit -m "Sources: gather the run log, dreams, bots and Azure status"`

---

### Task 4: The view

**Files:**
- Create: `src/renderer/components/brain/sources/BrainSources.tsx`, `SourceStrip.tsx`, `SourceDetail.tsx`
- Modify: `src/renderer/styles/brain.css` (new `.brain-sources*` rules at the end of the file)
- Test: `src/renderer/components/brain/sources/BrainSources.test.tsx`

**Interfaces:**
- Consumes: `sourceRows`, `headerCounts`, `tiles`, `SOURCE_GROUPS`, `SourceAction` (Task 2); `useBrainSources` (Task 3); `recordedDays` (Task 1); `HelpTip` from `src/renderer/components/ui`; `BrainAzureSection` from `src/renderer/screens/settings/BrainAzureSection.tsx` (mounted unchanged inside the Azure row's detail panel, below the story).
- Produces: `BrainSources(props: { brain: BrainView; lessonPages: number; conflicts: number; active: boolean; initial?: SourceId; onAction: (action: SourceAction, row: SourceId) => Promise<void> | void; onRefreshAll: () => Promise<void> | void })`.

Behaviour:
- Header: title "Sources", the sentence "Everything that flows into this brain, how fresh it is, and what needs you.", the four counts in words ("5 up to date", "1 reading now", "2 need you", "2 not set up"; a zero count is left out), and the button "Refresh all".
- The list: per group a card with its title and note; a row is a `button` with `aria-pressed` for the selected one, holding the dot (classes `is-ok/is-run/is-warn/is-bad/is-off`), name and sub, the strip, and state with last result. The first row that needs you is selected at first, else `initial`, else the first row; the selection is kept by id across refetches.
- `SourceStrip({ marks, label })`: 14 small bars, `aria-hidden`, with one visually hidden sentence for screen readers ("Last 14 days: changed on 3, failed on 1"). Marks map to classes `is-none/is-nothing/is-changed/is-failed`. Not rendered when `marks` is null.
- Under the list: the legend from the mock ("Last 14 days: nothing · checked, no change · brought something in · failed"), and "Recorded since <date>" while `recordedDays(since) < 14`.
- `SourceDetail`: dot and name; story; `elsewhere` in a quiet box; the "Needs you" box (title, sentence, primary button); the lines under "In the brain", each with its `HelpTip`; the main action button. For the Azure row the section is mounted instead of lines and main action, with `onUpdateSkills` wired to `onAction('update-skills', 'azure')`.
- Every action button is disabled while its `onAction` promise is pending; a second press does nothing.
- The band below: "What Shellie does with what comes in" with the four tiles (label, value, a thin bar when `share` is a number, note, `HelpTip`).
- CSS: two columns from 1100 px (`flex: 999 1 560px` list, `flex: 1 1 380px` panel, as the mock), one column below; colours from `tokens.css` (`--green`, `--accent`, `--warn`, `--red`, `--muted`); no fixed pixel widths that break at 960.

- [ ] **Step 1: Failing tests:** "shows seven rows in three groups with their states in words"; "selects the first row that needs you"; "clicking a row shows its story and lines"; "keeps the selected row when the inputs are fetched again"; "the needs-you button calls onAction with the row's action and is disabled until it settles"; "Refresh all calls onRefreshAll once for two quick presses"; "a row whose input failed says it could not be read while the others render"; "the Azure row's panel mounts the Azure section"; "shows Recorded since while the log is younger than 14 days and not after"; "a strip has 14 marks and a sentence for screen readers"; "a row that runs elsewhere says where and has no strip"; "each line has a help tip".
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the three components and the CSS.
- [ ] **Step 4: Run** `npx vitest run src/renderer/components/brain/sources`, `npm run typecheck`, `npm run lint` — PASS.
- [ ] **Step 5: Commit** — `git commit -m "Sources: the list, the strip and the detail panel"`

---

### Task 5: The tab, its actions, and the Azure section's move

**Files:**
- Modify: `src/renderer/screens/BrainScreen.tsx` (`View` :31, `Focus` :32, `initialView` :63, `choose` :172, the tablist :230-295, the views' mounts ~:423-520)
- Modify: `src/renderer/store.ts` (:198-205, the brain route's `focus` gains `'sources'` and an optional `source?: SourceId`)
- Modify: `src/renderer/components/brain/brainActions.ts` (`BrainAction` gains `view-sources`, `sources-refresh-all`, `sources-action`)
- Modify: `src/renderer/screens/settings/BrainsSection.tsx` (:407: the Azure section leaves the card; in its place one line "Azure is on this brain's Sources page." with a link that opens it)
- Modify: `docs/telemetry.md` (line ~43)
- Test: `src/renderer/screens/BrainScreen.test.tsx`, `src/renderer/screens/settings/BrainsSection.test.tsx`

**Interfaces:**
- Consumes: `BrainSources` (Task 4); existing actions: `refreshWiki(brainId, notify)` (`brainActions.ts`), `api().invoke('brain:run', id, 'capture', source)` per uncaptured source from `pages.sources` (as `composer/Activity.tsx:83` does), `api().invoke('brain:syncNow', id)`, `api().invoke('brain:azure:read', id)`, `go({kind:'dreams'})`, `go({kind:'bots'})`, the screen's existing settle opening (`setSettle`/`onSettle`), and the ⋯ menu's route to app Settings for "Open settings" and for `update-skills`.
- Produces: the tab "Sources" after History; `View` `'sources'`; route `go({ kind: 'brain', brainId, focus: 'sources', source: 'azure' })` opens the tab with that row selected.

Behaviour:
- The view is mounted only while shown (as History is) and passes `active`.
- `onAction` map: `refresh-wiki` → `refreshWiki`; `capture` → queue a capture for every uncaptured source, then stay on the page; `add-files` → `choose('add')`; `open-dreams` → `go({kind:'dreams'})`; `sync` → `brain:syncNow`; `open-bots` → `go({kind:'bots'})`; `open-settle` → the screen's existing way to open Settle; `update-skills` and "Open settings" → the route the ⋯ menu's "Brain settings" uses.
- `onRefreshAll`: the wiki refresh when the brain has a wiki, `brain:syncNow` when it is shared, `brain:azure:read` when Azure has environments and is ready; all started together, each failure reported through the screen's `notify` in its own words and not stopping the others; nothing that starts an agent.
- Telemetry: `trackBrain('view-sources')` from `choose`; `trackBrain('sources-refresh-all')`; `trackBrain('sources-action')` with the fixed action name as a prop if `trackBrain` takes props, else without. No row names beyond the fixed ids.
- The last view kept in localStorage stays as today (only `add` is restored).

- [ ] **Step 1: Failing tests** in `BrainScreen.test.tsx` (add fake handlers for `brain:runs`, `dream:get`, `bot:get`, `brain:azure:status` to `setup`): "has a Sources tab that shows the page"; "a link with focus sources and source azure opens it on the Azure row"; "Refresh now on the wiki row calls brain:refresh"; "Capture N files queues one capture per uncaptured source"; "Refresh all starts the wiki refresh, the sync and the Azure read and no brain:run"; "Refresh all on a brain with no wiki, not shared and no Azure calls nothing"; "opening the tab does not fetch its inputs before it is chosen". In `BrainsSection.test.tsx`: "the card no longer shows the Azure section and links to the Sources page".
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run src/renderer`, `npm run typecheck`, `npm run lint` — PASS.
- [ ] **Step 5: Commit** — `git commit -m "Sources: the tab in the brain, its actions, Azure moves here"`

---

### Task 6: See it for real, and the change note

**Files:**
- Create: `docs/changes/2026-12-14-brain-sources-page.md`

- [ ] **Step 1: Full checks** — `npm test`, `npm run typecheck`, `npm run lint`.
- [ ] **Step 2: The running app.** Dev app on a fresh data folder with its own CDP port and the mock keychain (recipe: memory notes `theme-polish.md`, `dev-app-and-merge-gotchas.md`). Connect the Azure DevOps test project, create a brain on its wiki, refresh the wiki twice, add one text note without capturing it. Open Sources and confirm with screenshots (dark and light, 960 × 600 and a wide window): seven rows in three groups; the wiki row "Up to date" with two marks on today's strip position; "Files and notes you add" needing you with "Capture 1 file" (do not press it: it starts an agent); "Recorded since" under the list; the Azure row's panel showing the Azure section; the old card in Settings › Project › Brains without it. Press "Refresh now" on the wiki row and see a third run arrive without losing the selection. Start no agent job, no Azure read against anything but resource group `shellie-telemetry` of the default subscription (and only if a read is needed at all).
- [ ] **Step 3: The change note**: the spec, how the page is built (model, hook, view), what was seen for real and what was not (every "needs you" state except files; Azure reading progress; a shared brain; another computer keeping it; a failed input; Windows), known gaps (dreams are counted from the project's journal of 100 entries; "times something arrived", not changes; the Azure section's telemetry still says `settings.brain`; no Repositories or Merged work rows yet).
- [ ] **Step 4: Commit** — `git commit -m "Sources: change note"`
