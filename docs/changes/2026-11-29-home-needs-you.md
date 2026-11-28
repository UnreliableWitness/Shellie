# Needs you, at the top of Home

Date: 2026-11-29. Step 1 of `docs/superpowers/specs/2026-11-28-home-project-ordered-design.md` (the owner: "focus
on the 'home' and 'project' screens, they contain MANY things so we want that to be ordered and focused"; the
mockups were approved with "its perfect"); plan `docs/superpowers/plans/2026-11-29-home-step-1-needs-you.md`.

## What changed

- Home starts with one card, **Needs you**: a row per thing that waits for the owner, most urgent first, each
  with a kind word, a sentence, how long it waited when that is known, and one button.
  - **Shellie:** a token Azure DevOps refused ("Update the token", to the project's settings); AI usage not being
    measured, in the receiver's own words ("Open settings", to AI cost).
  - **Task:** a task whose nav mark says it waits (a blocked agent, a pull request's trouble, a broken task):
    Open; a merged one: Finish.
  - **Review:** a pull request that waits for the owner's review: Open, in the browser.
  - **Dream:** an open dream result: Review, and × as "Not now" did.
  - **Brain:** at most one reading nudge, for the active project's brains: Read.
  - **New:** a version's notes not seen yet: Show unfolds them by version (or says why there are none), × saves
    them as seen.
- Five rows show, then "n more". With nothing waiting the card says "Nothing needs you" and stays, so the page
  does not jump.
- The card replaces What's new, While you were away, Reading, the Reviews for me column (My pull requests keeps
  Team reviews) and the refused-token lines. Get started, when it shows, sits above it. A switched-off dream keeps
  its own notice.

## How it works

- `needsYou` (`src/renderer/home/needsYou.ts`) is pure: inputs in, ordered rows out, each row's button a plain
  target. `NeedsList` (`components/home/`) draws it; `NeedsYouCard` gathers the inputs from what Home and the nav
  already read (the store's connections, `useCaptureOff`, the nav's `useSignals` and `taskMark`, Home's snapshot,
  the dreams view with the "Not now" store now in `components/dreams/dreamHidden.ts`, the reading feed,
  `app:whatsNew`) and acts on a row.
- `useSignals` moved from the nav to `hooks/useTaskSignals.ts`. `WhatsNewBand`, `AwayBand` and `ReadingBand` are
  gone. Telemetry: `home.clicked` bands `needs-*`; `whatsNew.*` from the row; `reading.open` from Home is no
  longer sent (`docs/telemetry.md`).

## Rulings (Claude's, against the spec where noted)

- The nav's For you block keeps its own lines this step; it takes this list in step 2.
- An update ready to install stays a notice, not a row.
- Brain rows: the reading nudge only; conflicts and a colleague's arrivals come with Project (step 3).
- The card shows during first run too (the spec had Get started take its place): a refused token is not hidden
  while Shellie is set up.
- Dropped with the bands, on purpose: the quiet "a dream found nothing" line and the dream's model and usage line
  (on the Dreams page), each long read listed on Home (one row leads to them), a review's Draft and Conflicts
  badges and author (the pull request shows them).

## Verified

- `npm run typecheck`, `npm run lint`; the renderer tests pass (2214).
- A fresh reviewer read the change: its important findings are fixed (telemetry kept and listed; the capture-off
  sentence said twice; the notes' empty and failed states and their versions; the card without tests, now
  covered: capture off, a review opened, a removed project's review left out, the notes shown and put away), and
  so are a merged task's row, "Team reviews", the buttons' alignment, Show and Hide.
- In the running app on macOS, dark and light, no AI runs: the card with the seeded data (capture off, a dream),
  a refused token and a blocked agent set through the store, the notes shown and put away, six rows with "1
  more", each button, "Nothing needs you", 900 px, the rest of Home. That check found the doubled sentence and
  the buttons not lining up; both fixed after it.

## Known gaps

- The fixes after the app check were not seen in the app. Windows was not run.
- A task's row says "Waiting for you" where the nav names what a blocked agent asks for, and no time is shown
  for it.
- My pull requests keeps half the width with the other half empty until step 2 lays Home out in columns.
- Most of `needsYou`'s and `NeedsList`'s tests were written with the code, not seen failing first.
