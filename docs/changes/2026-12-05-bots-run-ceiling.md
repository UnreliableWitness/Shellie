# Bots: a run is held to what is left of the day's limit

2026-12-05. The owner's first two tries on a real project (Windows, OpenCode) used 1.2M and 361k tokens against a limit of 500k a day. The limit only decided whether a scheduled run may start: nothing stopped a run that was under way, and a try was not held to the limit at all (on a computer whose bots are not switched on, there was no limit to ask).

## How it works

- `src/main/bots/ceiling.ts`: `roomLeft(limit, usage)` is what a run that starts now may still use, in the limit's own unit (tokens or euros; none without a limit). `withCeiling` runs one agent call with it: no room, and the call does not start ("Today's limit is used up"); while the run goes, its use is looked at every ten seconds, and a run that passes its room is stopped ("Stopped at today's limit: 380 000 tokens were left for this run").
- What a run used so far: Claude Code says it with every message it prints (`onUsing`, the meter of the engine-choice change); OpenCode's is read from its database for the minutes since the run began, the same read that gives a finished run its tokens.
- `startBots` wraps every agent call in it, scheduled runs and tries alike, with the limit as it is set for the project on this computer, switched on or not.
- A run stopped this way is a failed run with that reason; what it used counts against the day, so the limit is then reached and nothing more starts until tomorrow.

## Verified

- `ceiling.test.ts`, seen failing first: the room in both units and without a limit; no start without room; a stop on tokens and on euros with their words; a use without a price is not judged in euros; a run under its room ends as it ends; the person's stop stays a stop; nothing is watched without a limit.
- Bots engine suite, typecheck and lint.

## Known gaps

- **Not seen for real**, and not exercised through `startBots` with an agent: that OpenCode's database shows a run's tokens while the run is still going (and not only when a step or the session ends) is an assumption. If it only shows them at the end, an OpenCode run is not stopped early; it is still held from starting.
- A run can pass its room by what it uses in ten seconds plus one step.
- With a euro limit and a model without a price, a run is not stopped while it goes (it could not have started as a scheduled run either).
- Why a triage of one item used 1.2M tokens in a minute is not known; the run log (the change before this one) is there to say.
