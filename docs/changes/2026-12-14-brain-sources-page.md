# The Sources page in the brain (2026-12-14)

Step 2 of "Sources and Settings" (design: `docs/superpowers/specs/2026-12-13-brain-sources-and-settings-design.md`, plan: `docs/superpowers/plans/2026-12-14-brain-sources-page.md`). Step 1 was the run log (`2026-12-13-brain-run-log.md`); step 3, the brain's Settings page, is not built.

## What it is

A sixth tab in a brain, "Sources", after History. It lists the seven channels that feed the brain, in three groups:

- **Written knowledge**: Azure DevOps wiki, Files and notes you add, Dreams, Colleagues.
- **The work**: Task sessions, Work items and pull requests (the Brain keeper).
- **The running system**: Azure.

Each row has a dot, its state in words, its last result and a strip of the last 14 days. Choosing a row opens a panel with a short story, what needs the person (with the one button that solves it, when there is one), figures with an information icon each, and the row's main action. Below the list a band of four tiles says what Shellie does with what comes in: waiting to be captured, pictures described, tidied this week, agent tokens today.

The Azure section (environments, the `az` steps, Read now, progress) moved here from the brain's card in Settings › Project › Brains. The card keeps one line with a link that opens this page on the Azure row (`go({ kind: 'brain', brainId, focus: 'sources', source: 'azure' })`).

## How it is built

- `src/renderer/components/brain/sources/sourcesModel.ts`: pure functions from what the renderer already has (the brain and its health, the run log, the project's dreams and bots views, the Azure status) to rows, header counts and tiles. No React, no IPC, the time comes in.
- `useBrainSources.ts`: fetches `brain:runs`, `dream:get`, `bot:get` and `brain:azure:status` (without asking `az`) together, only while the tab is shown; again on `brain:changed` for this brain and when an Azure read starts or ends. An input that fails marks only its own row "Could not be read".
- `BrainSources.tsx`, `SourceStrip.tsx`, `SourceDetail.tsx`, and the `.brain-sources*` rules at the end of `brain.css`.
- `BrainScreen.tsx` mounts the tab and maps the actions onto what already existed: the wiki refresh, capture of the waiting files, the sync with colleagues, Settle, the Dreams and Bots screens, app Settings.
- `src/shared/brainRuns.ts` gained `lastRun` and `recordedDays`.
- One change in main: a finished check after a capture (`lint`) is logged as "checked, no change", not as "changed", so "Tidied by Shellie this week" counts only tidies (`src/main/brain/runRecorder.ts`).

What the figures are made of:

- Strips and "this week" figures come from this computer's run log, which began with v1.185.0 (2026-12-13). Until 14 days exist the page says "Recorded since <date>".
- The wiki row's last result and "Refreshes" count the refresh itself, not the job that reads the changes into the brain afterwards; if that job failed the row says so in its own sentence.
- Dreams are counted from the project's dream journal, not the run log.
- Colleagues: "received" counts the times something arrived, "sent" counts changes.
- Where another computer keeps a shared brain, the wiki and task-session rows say "Runs on <keeper>'s Shellie" and have no strip.

"Refresh all" starts the wiki refresh, the sync with colleagues and the Azure read (each only where it is set up and ready) and nothing else. The page starts no agent job of its own, except "Capture N files", which the person presses. A brain whose option "run after a wiki refresh" is on still gets that job after a refresh that changed pages, exactly as with the existing Refresh wiki button.

The header of the brain screen wraps onto two rows below 1280 px now that it has six tabs (the tabs are slightly tighter there too).

Telemetry: `brain.screen.action` gained `view-sources`, `sources-refresh-all` and `sources-action` (fixed names only); the Azure section still sends `settings.brain` events. See `docs/telemetry.md`.

## Verified

- `npm test`, `npm run typecheck`, `npm run lint` on the final commit.
- A review of the model and of the view, a whole-branch review, one fix round.
- In the dev app on a fresh data folder, with the Azure DevOps test project and a brain on its wiki: seven rows in three groups; the wiki row "Up to date" with today's mark after two refreshes; "Refresh now" pressed twice quickly made one run, which arrived on the row without the selection moving; "Files and notes you add" needing the person with "Capture 1 file" (not pressed); the Azure section in the Azure row's panel; the link from Settings; every information icon opening its sentence; dark and light at 960 × 600 and 1440 × 900.

## Never seen for real

- Any "needs you" state other than a file waiting to be captured.
- "Refresh all", and the capture button's effect.
- Azure with environments, and the row while a read runs.
- A shared brain, a brain another computer keeps, a keeper with proposals, dreams that changed a brain.
- An input that fails to load.
- Windows.

## Known gaps

- Strips are nearly empty until the run log has filled.
- Dreams come from a journal that keeps the last 100 entries of the project; after a brain is replaced, older dreams count for the new one.
- "Capture N files" takes N from the brain's health and captures what the Add view lists as waiting; when those differ and nothing is queued, the page says so.
- On a member's computer "Refresh now" and "Refresh all" refresh the wiki copy there, although the row says the keeper's Shellie does it (the existing Refresh wiki button behaves the same).
- Updating a brain's skills from the Azure row leads to app Settings; that moves into the brain with the Settings page.
- The rows "Repositories" and "Merged work" of the first mock are left out until they exist.
- Returning to the tab reads its inputs again and shows "Reading…" for a moment; the selection starts over.
