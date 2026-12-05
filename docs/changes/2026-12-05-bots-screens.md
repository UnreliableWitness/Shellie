# Bots 3 of 4: the screens (2026-12-05)

Spec: `docs/superpowers/specs/2026-12-05-bots-design.md` (sections "Each colleague's settings", "Try it", "Screens and entry points"). Plan: `docs/superpowers/plans/2026-12-05-bots-3-screens.md`. Boards: https://claude.ai/artifact/JLFGiJ3fQzkMN7JFomK8r1.

With this change a colleague can add the Triage bot to a project, let their own computer run the project's bots, try the bot on an item without posting, read a run and say whether it was right. The engine is #458 and #460; nothing in it changed here beyond what the screens needed to ask it.

## Where it is

- **The door** is a band "Bots" on the project page, above Repos (`src/renderer/screens/project/BotsBand.tsx`). There is no navigation entry; Home, For you, the palette and telemetry come in the fourth pull request.
- **Bots** (`BotsScreen.tsx`): four facts (this computer, today's use, the team, now), what waits for you, the bots, and the runs of every computer, newest first.
- **A bot** (`BotScreen.tsx`): its job as the team wrote it, shown as text and edited in a plain text field; what it may read and write and what it cannot; switching it off on this computer; the tick a new bot waits for.
- **Switching on** (`BotSetupScreen.tsx`): model with a test, limit a day, when, in your name; "Switch on" needs a tested model and the tick.
- **Try** (`BotTryScreen.tsx`): pick an item, run, read what it would post; post it, run again or throw it away.
- **A run** (`BotRunScreen.tsx`): the comment as colleagues see it, what it rests on, what it opened, "Was this right?". A colleague's run shows what Azure DevOps has: the comment and the tags.

## How it works

- `src/shared/botView.ts` holds what the screens read. `bot:get` answers from this computer alone (settings, brain, runs) and is cheap; `bot:team` asks Azure DevOps what colleagues' computers did and may fail. When it fails the Bots page shows this computer's runs and one quiet line.
- `src/main/bots/botHandlers.ts` answers the twenty `bot:*` channels. Only `bot:switchOn` sets `enabled`, and only with a tested model, a brain, at least one bot and the tick; `bot:save` cannot change `enabled`, the model or what was accepted, whatever it is sent.
- `useBots.ts` keeps one view per project and reads it again on `bot:changed`; the step of a running run arrives on `bot:progress` (`src/main/bots/progress.ts` turns an OpenCode line into words such as "Reading the brain: wiki/exports.md").
- The words for every state are in `src/renderer/components/bots/botWords.ts`, one function per place, with a test per state. Board 7's "three times" is "twice": the engine leaves an item alone after two failures.
- `LimitStep` (shared with dream setup) takes the words for what reaching the limit does; a bot takes no new item, a dream is stopped.
- Styles: `src/renderer/styles/bots.css`, tokens only.

## Verified

- `src/main/bots/botHandlers.test.ts` (33 tests) on a real `BotStore`, a temporary brain repository and the stand-in Azure DevOps: every refusal, the card states, the week counts, claims without this computer's own run.
- `src/renderer/screens/BotScreens.test.tsx` (44 tests) by role and exact words: the band, the five pages, the keyboard path from the tick to "Switch on", a refused switch-on, a failed run, a colleague's run, Azure DevOps not answering.
- `botWords.test.ts` (17 tests). The whole renderer suite, typecheck and lint.
- Looked at: all five pages and the band, each in light and dark and two at 820 px wide, in Chrome with the app's real styles and sample data. That found a dream sentence in the limit step and a header that cut off its buttons on a narrow window; both fixed.

## What the review found

A fresh review of the whole branch found three defects, fixed here, each with a test that fails without the fix:

- The run page read the picked project, not the active one, so with one project and a switcher never used every run opened as "There is no run to show."
- A brain that is gone, or written by a newer Shellie, while bots are on: the Bots page hid this computer's runs and still said "Takes work while Shellie is open", and a brain from a newer Shellie was answered with "New brain". The view now says which of the two it is (`brainOutdated`), and the pages say so.
- A try that was posted showed "Nothing was posted" and a live "Post it" again after leaving the page, or in a second window. The Try page now shows what main has stored about the run, and reads it again whenever the view changes.

Also fixed: saving feedback no longer blanks the run page while the run is read again; a job, a reason or a step that is one very long word wraps.

## Known gaps

- **Not seen in the running app.** The app only accepts dev.azure.com and visualstudio.com addresses, so a dev app cannot be pointed at the stand-in, and connecting one to the real project is the owner's to do. The pages were seen in a browser on sample data, the handlers are tested against the stand-in, and the engine ran for real in #460; the three have not run together.
- A real model's answer to the triage prompt is still unseen (the free models' daily limit, see `2026-12-05-bots-first-real-run.md`), so the run page has only shown hand-written comments.
- A colleague's comment is shown as plain text: bold and code from Azure DevOps' HTML are dropped rather than trusted.
- The Euro limit is not offered for bots; tokens or no limit.
- Feedback stays on this computer and nothing reads it yet.
- Not run on Windows.
- Left from the review, each small: a failed try counts as a failed run in the week's numbers and gets a "Try again" that does nothing useful; a try queued for the very item the scheduler is triaging is taken for the try; the run page says "tried once more" for failures where that is not true (a try, a setup failure, a second failure); a comment that names an HTML tag such as `<span>` is shown with the tag stripped; two setup changes within a fraction of a second can revert each other; `bot:botOff`, `bot:try`, `bot:teamRun` and `bot:retry` do not check the type of their ids; switching off with a brain from a newer Shellie leaves this computer on the colleagues' list; a switch-off reason that contains "token" is read as a sign-in problem; with every bot switched off here the team line can read "Only this computer takes work"; moving between bot pages may flash "Loading…".
- "Post it" on a try posts in the colleague's name without bots being switched on or the tick. It is one explicit click on a comment they have just read, and the spec's "Try it" allows it; said here so it is a known choice.
- Three places mention dreams on purpose, because they answer a question a person has there: "Dreaming keeps its own limit", "dreaming has its own", "Waiting: a dream is running".

