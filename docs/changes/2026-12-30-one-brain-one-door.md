# One brain, one door

Date: 2026-12-30. Asked by the owner. Design: `docs/superpowers/specs/2026-12-30-one-brain-one-door-design.md`.

## Why

Sessions and questions read the whole brain, bots only its pages: no Azure facts, no traffic, no documents. And where to look
for each source was written out in four separate texts, so every new source had to be added to each of them.

## What changed

- **Every agent that reads the brain gets all of it**, bots too. A bot that is set not to read the brain still gets nothing.
- **A source is described once**, in `src/shared/brainSources.ts`: what it holds, when to read it, how far to trust it, and
  whether its text may leave the team. `index.md` has the list under `## Sources`; no agent's instructions name a source. A
  folder under `sources/` that Shellie does not know is listed too, by its name.
- **Skills 34**: the schema and `/ask` point to that list. A task's brief, a question and a bot's copy get the list as it is
  now, also in a brain with older skills.
- **What bots write is checked** (`src/main/bots/outbound.ts`), as they read mails and documents now. From a comment, a thread,
  an answer, a pull request's title and text and a page of the team's wiki, Shellie takes out eight or more words in a row that also stand in a mail, a
  document, a dream or an unknown source, and every e-mail address found there. What the work item or that wiki page says already
  may stay. When the sources cannot be read, nothing is posted. Every bot is also told not to quote them or name the people.
- Opening a brain or pulling it writes no list by itself: every colleague would commit the same line. The next job does.
- `index.md` follows the version of the brain's own skills, so two versions of Shellie do not keep rewriting it.

## Known gaps

- **What a bot retells in its own words is not caught.** The owner took this risk knowingly.
- The code the Implementer writes is not checked for copied text, nor its commit messages.
- Text for a new work item from the Security auditor is not checked: a person reads it and presses the button.
- Up to seven words in a row, and text in a picture, are not recognised.
- `/ask` in a terminal reads `index.md` itself, so it knows a new kind of source only after the next job.

## Verified

Tests, typecheck and lint. No real bot was run, nothing was posted to a real tracker, and it was not tried by hand on Windows.
