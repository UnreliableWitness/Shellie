# The looker takes the steps of a way that need another system

Second part of the lock (`docs/superpowers/specs/2026-12-25-the-lock-design.md`).

A way of working can have steps such as "look at the errors of the app". The Implementer's builder is told those are not
its to do. Now the agent that reads the app's log gets them first, for the ways the task was given, and finds out what it can
with its one tool. It has no command line, so the words of a step cannot run anything.

- `outsideSteps` (`src/main/brain/ways/offer.ts`) picks them, at most eight; `lookPrompt` lists them.
- Only when an environment is switched on. Without one nothing changes.

Verified with tests. Known gap: a step for something else than the log of the app (a portal, a database) stays undone, and
the builder still names it as not checked.
