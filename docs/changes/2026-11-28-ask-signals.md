# A next ask that waits, a sign when an ask ended elsewhere, and Mod+L

Date: 2026-11-28 (finished 2026-11-29). Step 5 of six of `docs/superpowers/specs/2026-11-28-ask-everywhere-design.md`
(the owner's sweep of thin features); plan `docs/superpowers/plans/2026-11-28-ask-step-5-signals.md`.

## What changed

- **A next ask can wait.** While a dream's ask or a brain question is being worked on, Enter (or "Ask next") keeps
  what is in the box as the next ask, shown as "Next: …" with a × to take it back. It is sent by itself when the
  run ends well; when the run is stopped or could not finish it goes back into the box. One waits at a time.
- **A sign when an ask ended while you looked elsewhere:** a notice ("The brain answered “…”", "The change to “…”
  is ready", "Your question about “…” is answered", "… could not …") with "Show", which stays until it is used or
  dismissed; a dot on the task's Brain tab; a line under For you in the nav. No sign for a thread on screen in
  the window in front. Seeing the thread any way takes the sign, the line and the notice away; so does coming
  back to the window with the thread on screen. A newer end replaces the notice of the one before.
- **Mod+L** puts the cursor in the ask box: on a dream's page, on a brain's page (switching to Ask), and in a
  task (showing its Brain tab). In a terminal the key is left to the shell (Ctrl+L clears it). It is in the
  palette as "Ask: go to the ask box".
- **About selected answer text.** Text selected in a brain answer becomes the follow-up's "About: “…”" (up to 600
  characters), shown under the question it was asked with, and given to the agent ahead of the question.
- **Add to the brain as a note** under an answer puts the question (as title) and the answer into the brain's
  Add, and opens it; nothing is sent.
- A dream page's half-written asks are kept while other pages show.

## How it works

- Store (`src/renderer/store.ts`): `askDrafts` and `askQueue` by thread key (`brainAskKey(owner)`,
  `dreamThreadKey(repoId, proposalId)`), `queueAsk` / `takeQueuedAsk` / `returnQueuedAsk`; `askOnScreen` (counted,
  from `useAskOnScreen`), `askUnseen`, `askEnded`, `showAsk`, `windowFocused`; `focusAsk` with `useAskFocus`
  (used once; a request no box takes lapses after 0.8 s). A notice may carry one action and then does not time
  out.
- The brain signs its own end in `askBrain` and sends the waiting follow-up from there (with its quote). Main
  tells of a dream ask's end (`ask:ended`, also for a stop) after the run is let go; `dreamAskEnded.ts` sends the
  waiting ask, or puts it back, and signs.
- The queue is kept in memory only (the plan said local storage): a reloaded window never sends an ask by
  itself.
- `Command.notInTerminal`: `useShortcuts` leaves such a key to a focused `.xterm`.
- `useSelectedQuote` (components/ask) takes the selection inside the answers and outside the box and its chips;
  `withQuote` (shared/brainAsk.ts) puts it ahead of the question.

## Verified

- `npm run typecheck`, `npm run lint`; the renderer tests (2213) and the main tests for dreams, brain and shared
  pass.
- A fresh reviewer read the branch: no critical finding; it confirmed a waiting ask is never sent after a stop,
  a failure or a reload, and that two ends give two signs. Its two important findings are fixed (a notice
  outliving its thread being seen, with a Show that then did nothing; a mark staying after the window came back
  to the front), and so are chip text taken as a quote and a Mod+L request lingering.
- In the running app on macOS, dark and light, the free OpenCode model only: the brain's and a dream's queue
  (sent by itself; back in the box on Stop; the chip's ×); the signs for both (dot, notice that stays, For you
  line, Show, nothing when on the page, the rail); Mod+L in all four places, the terminal untouched; About; Add
  as a note. Also seen fixed from step 4: compact notes, the head wrapping at 900 px.
- That check found the dream's ask area covering the proposal in a low window, a long For you line wrapping
  out of its row, the notice's × on a row of its own and the About line wider than the answer; all are changed,
  after the check.

## Known gaps

- The changes made after the app check were not seen in the app. Windows was not run.
- A dream that closes while an ask runs leaves its waiting ask in memory until the app restarts.
- Mod+L is taken from every other text field too (the Add view's editor loses its own Mod+L).
- Two For you lines for questions from different tasks can read alike.
- "Add to the brain as a note" does not switch the brain page to Add when that page is already open on another
  view after being opened for Add.
- DreamAsk keeps its own copy of the selection logic that `useSelectedQuote` now holds.
