# Share shows the sync it waits on, and does not forget it

Asked for: the owner shared a local brain (DXP, a whole Azure DevOps wiki) and the Share card kept saying it was busy;
nothing was pushed, the sync's status was nowhere to be seen, and the only way on was to start it again ("Poor UX").

## Why it happened

Share runs a `/sync` first when the brain has unsynced changes (`needsSync`, `share/share.ts`), and the card waited for
that job in its own state:

- The card said only "Syncing first. Shellie shares when that is done…" with a moving bar: not whether the sync was
  queued, running, or paused.
- A sync paused by the brain's daily token cap (500,000 by default; a whole wiki can reach it) is neither `done` nor
  `failed`, so the card waited for good. A `stopped` sync did the same.
- Closing the card, or leaving the brain's page, forgot the wait: the sync went on, but nothing shared after it, and
  the card came back as a fresh form.

## What changed (`ShareDialog.tsx`, `BrainScreen.tsx`)

- **The sync's line** under the bar: "The sync is queued", "…queued behind a job that is running now", "The sync is
  running · m:ss", or, when the cap paused it, how many tokens of the cap were used today, where to raise the cap, and
  a **Resume** button (`brain:resumeQueue`, as What runs by itself has).
- **A stopped sync ends the wait** like a failed one, with its own message; the failed message now says where the job
  is (Add, Activity).
- **The wait is kept per brain** outside the card (renderer memory, with the home, name, address and any typed token):
  the brain's page opens the Share card again while one waits, and the card shares when the sync ends. A line under it
  says nothing is shared yet and that the page may be left. **Stop waiting** (Cancel while syncing) forgets it; the
  sync itself goes on.
- The Share button reads "Sharing…" while it waits.

## Verified

`npm run typecheck`, `npm run lint`, oxfmt, and the ShareDialog and BrainScreen tests: four new cases (the card comes
back after unmounting and shares when the sync ends; the cap message and Resume; a stopped sync; Stop waiting).

## Known gaps

- Memory only: quitting Shellie forgets a waiting share; Share has to be pressed again after a restart.
- Not seen in the running app, nor on Windows where the owner hit it; why the owner's DXP sync did not finish is not
  known (cap, a slow `/sync` over a whole wiki, or a failure) — the card now says which.
- Resume while the cap is still reached pauses the sync again at once; the message says to raise the cap first.
