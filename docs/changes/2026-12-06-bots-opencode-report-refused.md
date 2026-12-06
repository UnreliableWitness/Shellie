# Bots on OpenCode: the report file was refused on every computer

The owner's tries of Triage on Windows kept ending in "The bot handed back no report", after hundreds of thousands
of tokens each.

## Cause

A bot runs in a plain folder (`work`), with its report folder (`out`) beside it. The rules it borrows from dreams
allow edits in `../out/**`: the report folder as seen from the worktree. A dream's worktree is a git folder; a bot's
is not. In a folder without git OpenCode 1.19.3 takes the disk's root as the worktree and asks about a file by its
path from there (`private/tmp/…/out/report.json`, read in its log: `evaluated permission=edit pattern=private/tmp/…
action.pattern=* action.action=deny`). The `../out/**` rule never matched, so every write of the report was refused,
on macOS as on Windows. The model then tried other ways until it gave up or said its report in a message (which
#467 picks up when it does).

It was never seen before because no real OpenCode bot run had got that far: the free models stopped at their daily
limit after the first reads, and the Claude Code path, which was run for real, has its own rules.

## The fix

- `dreamEnv` takes `plainFolder` (bots pass it): the report folder is then also allowed by its path from the disk's
  root, in the forms `path.relative('/', file)` gives: without the leading slash; on Windows without the drive (a
  file on the run's drive) and with it (another drive). Both the real path and the path as given, because OpenCode
  names the file as the model typed it. OpenCode turns backslashes into slashes on both sides before it matches
  (read in its code), so one spelling covers Windows. Dreams are unchanged.
- Both prompts (Triage and the Brain keeper) now say what to do when the write is refused: say the same JSON as the
  whole last message and stop, instead of trying other places.

## Verified

- A scratch run of OpenCode 1.19.3 with a free model, a plain `work` folder and `out` beside it: with the old rules
  the write of `out/report.json` was refused; with the new rule it was written, and a write in `work` was still
  refused.
- Unit tests: the rule on a macOS and a Windows path, nothing but the report folder allowed, a dream's check run
  without the new rule.

## Known gaps

- Not run on Windows. The Windows forms follow from Node's `path.relative` and OpenCode's matching; a report folder
  reached through a junction or a short (8.3) name could still be named differently.
- No full Triage run through OpenCode was finished here: the free models hit "Free usage limit reached" after a few
  steps.
- OpenCode's matching is case-sensitive: a model that types the drive or a folder in another case is refused, and
  falls back to saying its report.
- A run that is refused still has no ceiling of its own beside the day's limit.
