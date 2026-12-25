# Dreaming runs on the brain's agent, model and daily limit

Step 4 of `docs/superpowers/plans/2026-12-25-one-story.md`, after `2026-12-25-one-read-of-a-task.md`. Spec:
`docs/superpowers/specs/2026-12-25-one-dreaming-loop-design.md`; the owner decided on 2026-12-25 that dreaming follows
the brain.

## What changed

- **A dream runs on what the project's brain runs on**: Claude Code or OpenCode, with the brain's model. The setup no
  longer asks for a model, its test and a limit; it says what the brain uses and links to the brain's settings.
- **One daily limit holds both.** What the brain's own runs and the dreams of its projects use on this computer count
  against the brain's daily limit. A dream starts by itself while half of the day is left, so the brain keeps room;
  "Dream now" may use what is left. A dream the limit stopped reads half as many tasks the next time, down to one.
- **Euro limits and "no limit" for dreams are gone**: a brain's limit is in tokens. Bots keep theirs.
- **No brain, or a brain that leaves its model to OpenCode: no dreaming.** The setup says which of the two it is.
- A project that dreams today goes on by itself on its brain's model; the old model and limit in the settings are
  dropped.

## How it works

- `src/main/dreams/dreamRun.ts` makes every dream call and picks the agent by the model's name. OpenCode's part is
  unchanged.
- `src/main/dreams/claudeDream.ts` is the lock for Claude Code: only the read, search and write tools, no shell, web,
  sub-agents, MCP servers or skills; none of the person's or the repository's settings, hooks or CLAUDE.md; reading in
  the worktree, the data folder and the brain's worktree; writing in the same places an OpenCode dream may write. What
  is not allowed is refused, never asked. The check of what a dream changed, after the run, is the same for both.
- **Claude Code writes nothing in a `.claude` folder without asking a person**, whatever a rule allows, and many
  repositories keep their rules there. So the agent leaves such a file in the data folder and Shellie puts it in the
  dream's worktree, except settings, hooks, `.git` and anything a link would take outside it.
- Claude Code says itself what it used, with every message, so the limit also stops a run under way. The day's total is
  kept in `dreams.json` per project (`reported`); OpenCode's is read from its database as before.
- `src/shared/agentModel.ts` holds the agent-and-model string bots and dreams share.
- Telemetry: `dream.enabled` sends `agent` in place of `limit`; `dream.test` is gone.

## Verified

- The lock, with real Claude Code runs (2.1.358, macOS) in scratch folders: writing, reading, searching and listing
  outside the folders were refused, also through a link; so were the brain's `index.md` and `sources/` and every
  `hooks` folder. A `SessionStart` hook of the repository did not run.
- Whole dreams over three made-up sessions with four facts planted in them (`src/main/dreams/realDream.test.ts`, never
  part of the suite, on the subscription). Claude Code with Sonnet, three runs: 4 of 4 each time, 65 to 74 s, 263,000 to
  311,000 tokens, about €0.33. OpenCode with a free model: 4 of 4 once, 465 s, 706,000 tokens; its second run stopped
  after a second, and why was not looked into.
- The setup and the status strip of the Dreams tab were seen with test data in a browser, dark and light. The line in
  Settings was not.

## Known gaps

- The lock was not tried on Windows with a real Claude Code; its rules and the staging are tested there.
- A brain's standard limit is 500,000 tokens a day. A dream of many long sessions may need more than what is left of
  it: it is stopped, and reads less the next time.
- Changing the brain's model changes where the sessions of a dream are sent, without asking again. The setup's sentence
  names the model of that moment.
- Rules for a repository do not start from a pinned way yet: that is the last part of step 4.
