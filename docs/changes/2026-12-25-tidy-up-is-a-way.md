# Tidying up before the review is a way of working (step 8, release B, part 2)

Design: `docs/superpowers/specs/2026-12-25-factory-line-design.md` §2 and `2026-12-24-how-we-work-design.md` ("The
Implementer").

## What changed

- **"Tidy up the change before the review" is a rule in the brain**, no longer a setting of one computer. It is a page,
  `wiki/way-tidy-up-before-the-review.md`, under Ways of working. So it holds for the whole team, and a person can change
  what the agent does then, for example "Update the changelog".
- The tick on the Implementer's page stays. It makes the way a rule, or an idea again, and leads to the page.
- What Shellie does around it is the same: the change is kept aside first, checked again, and put back when the tests
  fail, when it took more than 20 minutes or when something was left uncommitted.

## How it works

- The page says `at: review`: it is about a change that is ready, not about a kind of work. `reviewRules` (`offer.ts`)
  gives the rules for that moment; the prompt has their steps. As an idea it is not done.
- A bot is not given such a way before the review, where it is told not to tidy. A person's agent gets it as any way.
- Where the setting was on, the next build makes the page and switches the setting off (`moveTidySetting`). A page
  that is there already stays as the team has it, also when they took it off.
- A page that is not written as steps is no rule for a bot; the tick then says so.
- An older Shellie reads the page as any rule and goes by its own setting.

## Verified

- Tests of the page, the tick, the old setting that moves over, the prompt, and the whole lane with real git: a change
  that got simpler, one that broke the tests, one left uncommitted, and nothing to do.
- A real build on the GitHub test project with Claude Code (Haiku) and tidying on, from item to pull request. The rule
  ran in 7 seconds and found nothing to tidy.
- The Implementer's page and the way looked at with made-up data, light and dark.

## Known gaps

- On a shared brain the rule of one person makes the builds of all take longer. The tick says that it is for the team.
- How often it helped is not counted: a rule keeps no record of its own for this moment.
