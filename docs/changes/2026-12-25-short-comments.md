# Comments are short and in everyday words

The owner, 2026-12-25: comments "should always be eli18 and short", as a rule for the entire application.

## What it does

Every bot whose words end up on a work item, a pull request or a build is told the same: explain it as to an 18-year-old
who is new here, the point first, no code terms. They are also asked for much smaller texts (`SHORT`) than a comment
can hold. So is the agent that writes a task's pull request
description. The words are in one place, `src/shared/commentWords.ts` (`COMMENT_WORDS`), and the rule is in
`docs/words.md`. A page a bot changes in a brain or wiki keeps its own words.

## Verified

- A test that every bot's prompt and the pull request description have the rule.
- Real Triage runs with Claude Code (Haiku) on the Azure DevOps test project. With the rule alone the comment stayed
  long and named functions. With the smaller sizes asked as well it was clearly shorter and had no code terms.

## Known gaps

- A model is told this, not held to it: a longer text is still taken, up to the old sizes.
- Only Triage was run for real; the other bots have the same words and are covered by tests.
- The team's own job text for a bot can ask for more, and then the bot gets both.
