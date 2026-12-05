# Bots: a project's standing jobs, with Triage as the first

Date: 2026-12-05. Status: design, waiting for the owner's approval.

Screens: design canvas "Shellie Bots", https://claude.ai/artifact/JLFGiJ3fQzkMN7JFomK8r1
(8 boards: Bots page, a bot, a run, try it, switching on, elsewhere, states,
project page). The owner said these screens are right. They are the UI
reference; where this document and a board disagree on wording, the board wins,
and where they disagree on behaviour, this document wins.

## Why

Shellie's agents work when someone starts a task. A project also has work that
nobody starts: a new work item arrives and somebody has to read it, look in the
code, remember what was decided, and say how big and how risky it is. A bot is
a standing job that does this without being asked.

Two things make Shellie's bots different from bots that live on one computer
(Orca's model):

- **The bot belongs to the project, not to a computer.** Its job description is
  a page in the project's shared brain, so every colleague has the same bot and
  the brain's knowledge is what it reasons from.
- **Any colleague's Shellie can do the work.** Each colleague decides whether
  their computer takes bot work, on their own model, limit and Azure DevOps
  sign-in. Azure DevOps settles which computer takes which item.

## Goals

1. A project can have bots. A bot is: a job in plain words, a trigger, what it
   may read, what it may write, and where the result goes.
2. The first bot, **Triage**: for each new work item, one plain comment and
   three tags (`triaged`, `size-s|m|l`, `risk-low|medium|high`).
3. Several colleagues on one project share the bot; an item is triaged once.
4. A colleague can see what a bot did, why, at what cost, try it without
   posting, and say whether it was right.
5. Every state has exact words and is seen in the running app in both themes.

## Non-goals (this change)

- Running when nobody's Shellie is open (always-on Shellie, or an Azure
  Pipeline). The runner is shaped so that this is the same code later: it takes
  its conditions and its Azure DevOps client as inputs and has no window.
- A second bot (Prepare, Review). The kind table has one entry.
- Triaging the backlog. Triage takes items created after the bot was added.
- Bots on GitHub connections (trackers are Azure DevOps only today).
- Feeding "Was this right?" into dreams. Feedback is stored and shown; the
  dream link is a follow-up (dream material has no place for a person's notes
  today, and dreams may edit only `wiki/**`).
- The "Lines" or "Watch" views and the project overview. Parked by the owner.

## Anti-goals

- A bot that can change code, run a shell, or reach the web.
- Anything posted in a colleague's name that they did not switch on.
- Two comments on one item, or tags changed after a person corrected them.
- Extra AI cost outside the colleague's own agent licence. No API key, no
  server.
- Any change in how dreams behave.

## Approaches

- **A. Bots as a kind of dream.** Reuse the dream scheduler and runner.
  Rejected: dreams are per repo, propose code, and their rules (folders,
  results to review, back-off) do not fit a job that posts to a work item.
- **B. One shared headless runner first**, then dreams, brain jobs and bots on
  top. The right end state (it is a parked simplify follow-up) but it rewrites
  three working features before the first bot exists.
- **C. A small bots module that borrows the dream pieces that are already
  separate.** Chosen by the owner. Dreams stay as they are.

## How it works

### The bot's page

`bots/<id>.md` in the project's brain (the first live brain of the connection,
as `taskBrainOf` picks it). Frontmatter, then the job in plain words:

```markdown
---
name: Triage
kind: triage
since: 2026-12-05T09:00:00Z
---
Rate every new work item. Say how big it is and how risky...
```

- `kind` selects an entry in a kind table in code (`src/shared/bots.ts`). The
  kind, not the page, fixes the trigger, what may be read and what may be
  written. A page with an unknown kind is shown as "needs a newer Shellie".
- `since`: items created before it are never taken.
- The body is the part colleagues edit. Shellie ships a default job text for
  Triage, used when a bot is added.
- The folder is ignored by the brain's page list, index, search and checks
  today, which is what we want. Changes needed in the brain:
  - Brain job agents must not edit it: deny `bots/**` in
    `brainOpencodePermission` and the Claude `SETTINGS` deny list
    (`TEMPLATES_VERSION` 11).
  - Merge rule for `bots/`: theirs wins (already the default for unknown
    paths; add it to `PATH_RULES` so it is a decision, with a test).
  - Saving a job from Shellie commits through `withBrainGit` with subject
    `Brain: bot <id>`; `kindOf` in `activity.ts` maps it so History shows
    "Anna changed the Triage bot".
- A project with no brain: the Bots band says a bot needs a brain and links to
  New brain. A brain that is not shared works on one computer.

### Who takes work

`brain/bots.json`: `{format: 1, runners: [{installId, name, since}]}`, written
only when a colleague switches bots on or off for the project. JSON merge rule:
union by `installId`, newest `since` wins. This is what "3 computers take work"
reads. It is a courtesy list, not a lock.

### Each colleague's settings

`AppSettings.bots.projects[connectionId]`, written only through
`SettingsStore.updateBots` (same pattern as `updateDreamingOf`):

```ts
{ enabled: boolean            // only bot:switchOn sets true
  paused: boolean             // Pause / Carry on; no tick needed, bots.json untouched
  off: botId[]                // "Switch off here" for one bot
  model: string | null; testedModel: string | null
  limit: DreamLimit           // reuse the type; own usage, see below
  when: 'agents-idle' | 'open'; mainsOnly: boolean
  accepted: Record<botId, string> }   // kind + what it may write, as accepted
```

- A bot whose `kind` or write list differs from `accepted[botId]`, or a bot
  that is new, waits for the colleague's tick (board 5, board 7). A change to
  the job text does not wait; the bot's page shows who changed it and when.
- Model test: the same call dreams use. Builder's choice between exporting
  `testCall` from `dreamHandlers.ts` and a copy; exporting is preferred and is
  the only edit to dreams allowed.

### Triage, step by step

Runs in main, `src/main/bots/`. One unattended run at a time per computer; a
bot does not start while a dream runs, and the other way round is not enforced.

1. **Tick** every 60 s. Conditions, cheapest first: enabled; nothing waits for
   a tick; model in the model list; room under the limit; `when` (uses the
   exported `taskAgentWorking`); mains power; no dream or bot running.
2. **Look** at most every 5 minutes per project: WIQL for items in the project
   with `CreatedDate >= since`, not closed, tags containing neither `triaged`
   nor `triaging` nor `triage-failed`, oldest first, at most 20. Items this
   computer failed on in the last hour are skipped. Also items tagged `triaging` whose
   last change is older than 30 minutes (a computer that went to sleep).
3. **Claim** the oldest: wait a random 0-20 s, read the item, then one
   json-patch with `test /rev` and `add /fields/System.Tags` (existing tags
   plus `triaging`). If Azure DevOps refuses because the revision moved,
   another computer has it: go to the next item. A person can stop a bot from
   touching an item by adding `triaged` by hand.
4. **Prepare** a run folder under `<userData>/bots/<connectionId>/`:
   - `work/item.md`: the item as `task.md` renders it (title, fields,
     description, comments).
   - `work/brain/`: a copy of the brain's `index.md` and `wiki/`.
   - `work/repos/<name>/`: each linked repo at its fetched base branch, as a
     detached git worktree kept between runs (reuse the dream git helpers).
   - `work/items.md`: the project's 200 most recently changed work items, open
     or closed, one line each (id, type, state, title, tags; no comments). This
     is what "close to" is found in.
   - `out/`: empty; the only place the agent may write.

   Before the run, and again before posting, Shellie reads the item's comments.
   If one already ends "Triage, by Shellie" (a run that posted and then lost
   its computer), no new comment is made: size and risk are read from that
   comment's fixed first line and only the tags are finished.
5. **Run** OpenCode: `opencode run --format json --title "Shellie bot
   <project>: triage" -m <model>`, environment from `dreamEnv(base, {model,
   worktree: work, dataDir: out, readOnlyWorktree: true})`. That gives: read,
   glob, grep, list only; no shell, web or sub-agents; edits only in `out/`;
   the model pinned on every agent. Timeout 10 minutes. Progress steps through
   `opencodeStep` and `progressLog`, pushed as `bot:progress`.
   After the run, `sessionModels` must show only the chosen model, as for
   dreams; otherwise the run fails and bots switch off for projects on that
   model.
6. **Report.** The prompt (job text + fixed rules + the output shape) asks for
   `out/report.json`:
   ```ts
   { size: 's'|'m'|'l'; risk: 'low'|'medium'|'high'; summary: string
     brain: {page: string; says: string}[]      // page path under brain/wiki
     code: {repo: string; file: string; lines?: [number, number]; says: string}[]
     closeTo: {id: number; why: string}[]
     missing: string[] }
   ```
7. **Check.** Schema; lengths (summary 300 characters, each line 240, five per
   list); every brain page and file must exist in the run folder; every
   work item id must be in `work/items.md` (so it is in this project; the read
   adds `System.TeamProject`); line ranges must lie inside the file. A line that fails
   is dropped and counted. No valid size or risk: the run fails.
8. **Post.** Shellie, not the model, writes the comment from the report in a
   fixed shape (board 3), first line always "Size X, risk Y.", ending "Triage,
   by Shellie". Work items are links; brain pages are named by title and files
   by path, as plain text (neither has an address every reader can open). Model text is escaped; it cannot
   add links, mentions or pictures. Then one json-patch with `test /rev`:
   tags minus `triaging`, plus `triaged`, `size-x`, `risk-x`. Order: comment
   first, then tags; the item is read again after the comment, because the
   comment may move its revision. If the tag patch is refused because a person changed the
   item meanwhile, read again and retry once; tags a person set
   (`size-*`, `risk-*`) are kept, never replaced.
9. **Failure** at any point after the claim: remove `triaging` (best effort),
   record the run as failed with a plain reason. Two kinds of failure:
   - *The item* (no valid report, timeout): this computer skips it for an
     hour. On its second failure here the tag `triage-failed` goes on and no
     computer takes it again; a person retries with "Try again" on the run,
     which removes the tag. These do not count against the project.
   - *The setup* (model, sign-in, Azure DevOps unreachable): back-off per
     project, 1 h after two in a row, off with a "Needs you" row after five. On
   start, Shellie removes its own stale `triaging` claims.

Needs from `AdoClient` / `Tracker`: `addComment` on the tracker (exists on the
client, unused); a new `updateItemTags(id, rev, tags)` with the `test` op; tags,
revision, created and changed dates and changed-by on a new `itemForBot` read;
a WIQL builder for step 2; `System.Tags` in `FIELDS` and `tags: string[]` on
`WorkItemSummary` (for the Sprint chips). A PAT without work item write, or an
account that may not create tags, gives the state "Your sign-in may not comment
and tag" with the Update token link.

**To verify first, against the real test project:** the exact status and error
Azure DevOps returns when `test /rev` fails, and that `NOT CONTAINS` on tags
and `timePrecision` on `CreatedDate` behave as assumed. A script
`tools/ado/bot-claim-check.mjs` does two claims at once on a seeded item and
reports which won. The claim code is written to what the script shows.

### Try it

The same steps 4-7 with no claim and no post, for any item, with the job text
as it is on this computer. "Post it" then does steps 3 and 8 (it fails plainly
if the item was triaged meanwhile). Counts against the limit. One run at a
time: a Try asked for while a bot run goes starts when that run ends, and the
screen says so.

### Usage, limit and cost

- Limit: `reader.dreamTokens(since, until, botTitlePrefix(project))` and
  `overLimit`, in a small `src/main/bots/limit.ts`. Bots and dreaming have
  separate limits because their titles differ.
- `taskSessions()` in `budget/openCode.ts` also leaves out `Shellie bot%`.
- Ledger: a new attribution level `bot`: `{organization, project, workItemId,
  workItemTitle, workItemType, bot}`, rank 2, frozen like task. A record is a
  bot's when its OpenCode session id is in the bots run store, which knows the
  work item. **Open, for the owner:** whether bot records are billable and
  sent to the cost server like task cost. `CostSender` sends every level but
  `dream`, and the server (not in this repo) may not know a `bot` level. So
  until answered, `bot` records are local-only and not billable, like dream
  records; the attribution carries `posted: boolean` so that a later "yes"
  can send posted runs and leave thrown-away tries out.
- Nothing about cost is written to Azure DevOps.

### What is kept on this computer

`<userData>/bots.json` (a `JsonFileStore`): per project, the newest 200 runs
`{id, botId, itemId, startedAt, endedAt, outcome, reason, sessionId, model,
tokens, eur, report, dropped, read: string[], posted, feedback: {right, note}
| null}`, failure counters, and the last look. Feedback never leaves the
computer.

"Who took work this week" and "new items wait and no computer has taken one
for N hours" are worked out from Azure DevOps (authors of recent triage
comments; untriaged items older than 30 minutes). `brain/bots.json` only says
who switched on.

Runs by colleagues are shown from Azure DevOps: items tagged `triaged` changed
in the last 14 days, with the comment that ends "Triage, by Shellie" and its
author. Own runs carry the local detail on top.

### Screens and entry points

Screens (store `Screen` kinds, all following the project): `bots`, `bot`,
`bot-run`, `bot-try`, `bot-setup`, as boards 1-5. States and their words:
board 7.

- **Project page:** a Bots band (board 8), in the right column above Repos.
  This is the front door. No navigation entry (the quiet-shell rule; the owner
  was asked and has not asked for one).
- **Home:** a Bots entry in Places; "Needs you" rows for: a bot waits for your
  tick, bots switched themselves off, your sign-in may not comment.
- **Navigation, For you:** a line while a bot runs on this computer, with a
  panel like the dream one (item, step, usage bar, Stop).
- **Palette:** `goto.bots`, `bots.try`, and while one runs `bots.stop`.
- **Sprint:** size and risk chips on a row, from tags.
- **New task:** nothing to build; the triage comment is already part of
  `task.md` because work item comments are. Verify and add a test.

IPC: `bot:*` channels in `src/shared/ipc.ts`, handlers in
`src/main/bots/botHandlers.ts` returning `Pick<Handlers, BotChannels>`; events
`bot:changed` and `bot:progress`. Styles in `styles/bots.css`, tokens only.
Telemetry: screen kinds and `bot.*` events (switched on/off, run ended with
outcome and duration, try, feedback given; never item, project or job text),
listed in `docs/telemetry.md`.

### Where this differs from the boards

- **Adding a bot:** "Add the Triage bot" only; one bot per kind per project.
  "New bot" and "Describe a job" wait for a second kind.
- **Feedback:** the words about dreams ("Your next dream reads it", "From your
  dreams: one proposal") become "Kept on this computer" and are left out.
- **Home:** no "While you were away" line (Home no longer has that band);
  "Needs you" rows instead.
- **New task:** size and risk chips and the line "The triage note goes to the
  agent with the work item"; no checkbox, since the comment is always in
  `task.md`.
- **A run's sources:** brain pages, files with optional line ranges, work
  items. No quoted customer documents (the run reads `wiki/`, not `sources/`).
- **An item left alone:** after two failures on one computer, not three in
  all.

## Testing

The owner asked for "tested to the max". A step is done when all of its rows
hold.

| Level | What |
|---|---|
| Unit | kind table and page parsing; conditions and their order; WIQL text; tag arithmetic (person-set tags kept); report check (every drop rule); comment rendering and escaping; limit; ledger attribution; merge rules for `bots/` and `brain/bots.json`; settings (only `bot:switchOn` enables, widening waits) |
| Runner, with `fakeOpencode` and `startAdoServer` | a full run; each failure point releases the claim; wrong model; over limit mid-day; stale claim taken over; own stale claim removed on start; item changed by a person between comment and tags; computer lost between comment and tags, another finishes the tags without a second comment; an item that always fails gets `triage-failed` and newer items are still triaged |
| Two runners, one stand-in server | both claim the same item: exactly one comment, one set of tags; repeated 50 times with shuffled timing |
| Screens | one test per screen and one per state of board 7, by role and exact words; keyboard path through switching on; palette commands |
| Real Azure DevOps (`unreliablewitness/Shellie`) | `bot-claim-check.mjs`; one real Triage run on a seeded item with a free OpenCode model, comment and tags looked at in the browser, then removed |
| Running app | a dev app on a separate data folder: every board reproduced, dark and light, screenshots compared with the canvas; a second dev app on another data folder as "Anna" to see the claim and the "is triaging it now" state |
| Windows | CI runs the suite on Windows; a real Windows run is listed as not done unless a colleague does it |

What stays unverified is written in the change note, by name.

## Build order

Each is its own pull request with its own `docs/changes/` note. Nothing is
reachable in the app until step 3 merges.

1. Azure DevOps: tags read and written with the revision test, comment on the
   tracker, the look query, `bot-claim-check.mjs`, Sprint chips.
2. The engine: page, settings, run store, runner, claim, report, post, limit,
   ledger level, brain changes (templates 11, merge rules, activity).
3. The screens, the band, switching on, Try, feedback.
4. Home, For you, palette, telemetry, the two-app and real-project checks, the
   pass in both themes.

## Decisions made without the owner (to check while reading)

- The claim is a separate tag, `triaging`, visible in Azure DevOps while a run
  goes, so a failed run never leaves an item marked triaged with no comment.
- Only items created after the bot was added are triaged.
- A job text change by a colleague does not need everyone's tick; a change in
  what the bot may write does.
- Shellie writes the comment from a structured report; the model never writes
  to Azure DevOps directly.
- No navigation entry; the project page band is the front door.
- "Was this right?" is stored and shown, and does not reach dreams yet.
- A bot does not start while a dream runs.

## Left to the builder

File layout inside `src/main/bots/`; the prompt's wording; whether `testCall`
is exported or copied; how repo worktrees are refreshed; the polling numbers
if the real project shows they are wrong.
