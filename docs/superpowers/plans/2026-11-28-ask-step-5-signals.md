# One ask everywhere, step 5: a queued ask, a sign when it is done elsewhere, and the way to the box

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** You can write the next ask while one runs, you are told when a run finished while you looked
elsewhere, and one key puts the cursor in the ask box.

**Spec:** `docs/superpowers/specs/2026-11-28-ask-everywhere-design.md`, "Queue", "Done while you were elsewhere",
"Keys", and from "The brain": selected text as "About", "Add to the brain as a note".

## Global Constraints

- No signal for something you are looking at: a thread that is on screen in a focused window gets none.
- A notice with an action stays until it is dismissed or acted on. No sound, no system notification.
- One next ask per thread. It is sent only when the run before it ended in Done; otherwise it goes back into the
  box. It is sent whether or not the thread is on screen.
- Mod+L does nothing while a terminal has the focus (Ctrl+L clears a shell).
- Telemetry: new actions in `docs/telemetry.md`; never the text of an ask, a quote or an answer.

## Review Focus

- A queued ask when the run it waits for is stopped, fails, or its window is reloaded: never sent by itself.
- Two asks ending at once (a brain's and a dream's): two signals, each to its own thread.
- The signal for a thread whose task, brain or dream is gone by the time "Show" is pressed: nothing breaks.
- Selected text that is very long, or spans the answer and something outside it: bounded, or not taken.
- Mod+L pressed in a terminal, in the palette, in another text field: only the first two are left alone.

---

### Task 1: A notice with an action; what is unseen

- `Notice` gains `action?: { label: string; run(): void }` (`src/shared/types.ts`, renderer-only use);
  `notify(level, message, action?)`; `Notices.tsx` draws the button and never times such a notice out.
- Store: `askOnScreen: Record<string, number>` (how many views show a thread, by key) via
  `useAskOnScreen(key, showing)` in `components/ask/`; `askUnseen: Record<string, { label: string; go(): void }>`;
  `askEnded(key, sign)` marks unseen and notifies unless the thread is on screen in a focused window;
  showing a thread clears it.
- Brain: `askBrain` calls `askEnded(brainAskKey(owner), …)` when a run ends (done or failed, not stopped).
- Dream: main sends `ask:ended { key: dreamAskKey(repoId), repoId, proposalId, title, outcome }` from
  `finishAsk` (changed, answer or failed; not stopped); `App.tsx` turns it into `askEnded`.
- The Brain tab in a task's tab row carries a dot while its thread is unseen; the nav's For you block lists each
  unseen thread as a line that goes to it.

### Task 2: The queue

- `AskComposer`: `queued?: string | null`, `onQueue?()`, `onUnqueue?()`. While `waiting` with `onQueue`: Enter
  and the button queue the text (button reads "Ask next"); a queued ask shows as a chip with ×; with one queued
  the button is off and the line says so.
- Store: `askQueue: Record<string, { text: string; quote: string | null }>` by thread key, mirrored to
  `localStorage`. Brain: sent from `askBrain`'s end. Dream: sent on `ask:ended` with `changed` or `answer`
  (`dream:adjust`), by key `dream:<repoId>:<proposalId>`; the dream page's per-proposal drafts stay in the page.

### Task 3: Mod+L

- `commands/types.ts`: a command may say `notInTerminal`; `useShortcuts` leaves the key alone then when the
  focus is inside a terminal. A command "Ask: go to the ask box" (Mod+L) is contributed by the dream page, the
  Brain page (switching to Ask) and a task's Brain tab (showing the tab).

### Task 4: About, and a note from an answer

- Brain: text selected inside an answer (or a page opened from the thread) becomes the follow-up's About chip
  (cut at 600 characters); the exchange keeps `quote`; main gets the question prefixed `About “…”: `.
- "Add to the brain as a note" on a finished answer puts the question (as title) and the answer (as text) into
  the Add composer's draft and opens Add; nothing is sent.

### Task 5: The change note, the app, the review, the release
