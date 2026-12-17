# Bots: what the first real run found (2026-12-05)

Before building the screens that let someone switch a bot on, the engine (#458) was run for real: the Azure DevOps test project `unreliablewitness/Shellie` and a real OpenCode model, through `triageItem` as the app calls it (`src/main/bots/realRun.test.ts`, never part of the suite). It found three faults the stand-in server could not show. All three are fixed here, and the stand-in now behaves the way the real service was seen to.

## 1. Two computers could both win a claim

The claim was the tag `triaging`, written behind the item's revision. Azure DevOps answers the second of two such writes with 412 when they come one after the other. Sent at the very same moment with the very same tags, it accepted both in 5 of 59 tries: the second is answered 200, as "nothing to change". Two computers would then both triage the item and both comment.

With a different tag value per sender it refused one in 95 of 95 tries. So a claim is now two tags: `triaging` and a mark no other claim has, `triaging-3fa9c1` (`withClaim(tags, token)` in `src/shared/botTags.ts`). After the write the item is read back, and the claim only counts when the mark on it is this computer's (`claim()` in `src/main/bots/triage.ts`). `withoutClaim` takes both tags off, so a finished, failed or taken-over item keeps neither.

The loser of a real race is told 409 `TF26071` more often than 412 `VS403351`; `AdoClient.updateWorkItemTags` now reads both as "another computer was first". Before, the 409 was an error.

Colleagues see `triaging; triaging-3fa9c1` on an item in Azure DevOps while a run goes. The spec says "three tags" for what a bot writes; that still holds for what stays.

## 2. A released claim stayed on the item

Azure DevOps answers 200 to `add /fields/System.Tags ""` and changes nothing. An item with no other tag kept `triaging` after a failed or stopped run, until another computer took it over half an hour later. Clearing the tags is now `replace` with `""`.

## 3. A model out of usage held the item for ten minutes, and the item took the blame

When the model cannot be reached or is out of usage, `opencode run` prints nothing and does not exit (seen with "Free usage limit reached", which is only in OpenCode's own log). The run sat until the ten-minute cap and counted as a failure of the item; two of those and a healthy item is tagged `triage-failed`.

`botCall` now ends a run that says nothing for four minutes (`QUIET_MS`), with the reason "OpenCode went quiet: the model may be unreachable or out of usage". That is a failure of the setup, not of the item: the item is not counted, and the usual setup accounting applies (tried again in an hour, bots switch off here after repeated failures and say why).

## Verified

- `tools/ado/bot-claim-check.mjs` has a new fact, F5 (how the last tag comes off), and was run: `add ''` answered 200 with the tag still there, `replace ''` cleared it.
- The race, on the real project: 55 races with the same tags (4 with two winners, plus one seen in the claim check), 95 with a tag per sender (none).
- The real run after the fixes: claim on, run, claim off again (tags `[]`), item closed.
- `src/main/test-helpers/adoItems.ts` now answers like the real service in all three points, in its worst case: a stale patch that changes nothing is always answered 200. Before the fixes that made 13 tests fail, among them the two-computer races; after, all pass. New tests: a claim answered "done" that is another computer's, a leftover mark taken off, a quiet run ended, a run that keeps talking left alone.

## Known gaps

- **A real model answer to the triage prompt is still unseen.** OpenCode's free models stopped after the first step on the day's free limit, on every free model tried. The rerun is one line (top of `realRun.test.ts`) once the limit is back or with a paid model.
- The four minutes are a guess: a model that thinks longer than that without printing a line is ended too.
- Dreams and brain jobs wait out the same silence; not changed here.
- The test items this made in the test project (about 180, titled "Bot race check", "Bot claim check", "Bot rev check" or "(bot real run)") are closed and tagged `bot-claim-check`, not deleted.
