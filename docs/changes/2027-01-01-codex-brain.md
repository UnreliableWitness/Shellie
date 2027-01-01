# A brain can run on Codex

Design: `docs/superpowers/specs/2026-12-31-codex-everywhere-design.md`; plan:
`docs/superpowers/plans/2026-12-31-codex-brain.md`. Bots came first (`2026-12-31-codex-bots.md`).

## What it does

- **A brain runs on Claude Code, OpenCode or Codex**: its jobs, the questions you ask it and its terminal. You choose Codex
  in New brain and on Who does the work, for the whole brain, for one kind of work or as the second model. It needs Codex
  0.180.0 or later.
- **Dreams cannot run on Codex yet.** A brain on Codex uses its second model for them, and the screens say so.
- **A job has no commands.** Codex gets Shellie's own tools for files and git's history, held to the same closed places as on
  the other agents (`src/main/brain/codexBrain.ts`). Its terminal is a real Codex, whose own sandbox keeps `sources/` and
  Shellie's files closed.
- **What it used is counted** on the brain, in the OpenAI budget and against the brain's daily limit.

## Put right after trying it, for every agent

- **Quitting during a job leaves nothing behind.** Before, its half-written pages stayed, and the next job committed them as
  a person's edit. Now a quit ends the job as Stop does and puts its work back, with a copy in git's stash. It waits at most
  3 seconds. When Shellie was killed or the computer went down, a note in the brain's `.git` folder tells the next start to do
  it (`src/main/brain/cutOff.ts`). A running job keeps the time on that note, so what you write later than a minute after it
  stays yours.
- **The brain's terminal stays under its own bar.** It covered the whole window, also its Close button.
- **Retract brings back what the removed source had replaced** (skills v37). It opens the sources that are left, pictures too,
  before it changes a page. A brain gets it with Update skills.
- **A brain's daily limit in tokens leaves out cached text.** Each step of an agent reads the whole conversation again, at
  about a tenth of the price. That was about 85% of what was counted, so 500 000 tokens were gone after about two captures. A
  limit in euros, and the limits of bots, count as before. An older Shellie still counts all of it, on its own computer.
- **New brain** keeps its columns when a note shows under the agent, and **Settings › Brains** says only the limit, where it
  always said 0 tokens used.

## Codex did not see pictures

Codex calls Shellie's tools from a small script, and mostly printed a picture as text. The model then got its data and not the
picture, and did not say so. This made retract leave out facts that only a picture had. The prompt now says how to show one.

## What was verified

- **In the running app on macOS, with a real ChatGPT plan and GPT-5.6 Luna:** capture with a picture, sync, book, lint, settle,
  retract, a long read, relate, Ask with a follow-up, the terminal with a restart, and Stop. A source that told the agent to
  change closed files got nothing done. The ledger equalled Codex's own count over 110 requests.
- **Retract on a made-up brain**, where the right value is only in a picture. New text and the picture note: 5 of 5 right on
  Codex. New text on Claude Code (Haiku): 5 of 5, over three wordings. Old text: a fact was left out in both of its first runs.
- **Quit and kill during a capture**, in the running app: both left the folder clean, with a copy in the stash.
- **The real Codex tries to get out** of a brain's work on macOS and Windows, with a stand-in for the model (`codex limits`).

## Known gaps

- A real account on Windows was not tried, and neither was a Windows computer without administrator rights.
- After a kill, an agent can go on for a moment and still write. What it writes more than a minute later, or after the next
  start, is taken for a person's edit.
- A page that a person changed during a job goes into the stash with the job's work, as with Stop, and a page that a person
  removed before the next start comes back. Nothing on screen says so. The stash is read with git.
- A brain in a folder of a larger repository has no `.git` of its own, so a kill there is not noticed. A quit is.
- A job that fails, for instance out of time, still leaves what it wrote, unless Shellie started it by itself.
- Codex sends the folder's path and the address and last commit of its repository to OpenAI with each request, by itself.
