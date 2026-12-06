# Bots: a report said instead of written is still a report (2026-12-06)

## Why

The owner's tries on Windows (OpenCode, `bifrost/zai/glm-5.3-flash`) all ended "The bot handed back no report". The
run log added in #464 showed why: the model read the item, the brain and the code, then put the whole report in its
last message as a fenced `json` block and never wrote `report.json`. The out folder was empty.

## How it works

- `reportSaid(line)` in `src/main/bots/report.ts` reads one printed line (OpenCode `text` parts, Claude Code
  `assistant` messages and its `result`) and gives the object in it when it has a `size` and a `risk`: from a fenced
  block, or from the first `{` to the last `}`.
- `work()` in `src/main/bots/triage.ts` keeps the last such object of the run. The written file wins; only when there
  is none is the said report used. It goes through `checkReport` like a written one, so it is trusted no more.
- The run then carries the note "The bot said its report instead of writing the file".

## Verified

- Unit tests: `report.test.ts` (both agents' line shapes, fenced and bare, other JSON ignored), `triage.test.ts` (a
  run that only says its report posts, the last said report wins, the note is there).

## Not known

- Whether the model never tried to write, or tried and was refused by OpenCode's edit rule on a Windows path (the
  owner's photo showed only the end of the log). If it was refused, the rule in `dreamPermission` still needs a fix.
- Not run on Windows, and not run against a real model.
