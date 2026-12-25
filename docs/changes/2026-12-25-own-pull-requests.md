# The Implementer opens its pull requests, by its record

Release C, first part, of `docs/superpowers/specs/2026-12-25-factory-line-design.md`.

## What it does

The Implementer's page has a card "Pull requests by itself". It shows per kind of work (the item's type and size, as
"Bug, S") how the bot's last five pull requests ended. When all five were merged, at least four without a change asked,
Needs you says so once, and a person can let the bot open these by itself. Nothing switches on by itself. One that is
closed without merging, or taken over, stops it again, and Needs you says which. Merging stays with a person.

## How it works

- `src/shared/botRecord.ts`: the rule. The state of a kind (`building`, `ready`, `on`, `back`) follows from the record and
  the person's answer; there is no separate step that switches it off.
- The record is `sources/way-uses/` in the brain, with the `type` of the item added. The end of every build is written
  there now, also when its task was given no ways (`ends.ts`, `store.ts`).
- The answers are in the bots' settings of this computer (`opens`). `bot:opensOf` refuses a kind without the record.
- `lane.ts` `openThem`: each minute, a build that became ready after the switch goes the way of a person's press
  (`openPulls.ts`), with all its checks. It is tried once (`Build.byItself`). What stands in the way is then on the build
  for the person. Not while the bot is off, paused or practising, or when the branch changed after the last check.
- The pull request says that nobody looked at it before.

## Verified

- Tests of the rule, the record of builds without ways, the switch and its refusal, and the lane: opening once, off,
  practising, a stored secret in the push.
- The card looked at with made-up data, light and dark.

## Known gaps

- Not yet done for real: one pull request opened by itself on each test project. It needs a record of five first.
- How work ended is asked about every hour, so a bad end can take that long to stop a kind.
- A build whose task a person discards leaves no end in the record.
- Builds from before this version that were given no ways are not in the record.
