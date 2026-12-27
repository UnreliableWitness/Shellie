# Ways beside the rules of the repositories

Release 2 of `docs/superpowers/specs/2026-12-27-ways-and-repository-rules-design.md` (points 1, 2 and 6). Release 1 is
`2026-12-27-ways-given-once.md`.

## What changed

- **Nothing is learned back.** A look back (a session, a review, an agent's own route) is shown the rules of the
  repositories the work touched: `.apm`, `CLAUDE.md`, `AGENTS.md`, `.claude/rules`, `.claude/skills`, Copilot's files.
  They are read from the main branch with git, so it works when the checkout is gone. When every repository of the work
  has a rule that says the same, the way is dropped and counted (`isRule`). A way the brain has is still counted as seen.
- **A clash is asked, once.** A way that says the opposite of a rule never goes in by itself. The card on the Dreams tab
  shows the rule's own words and asks: _Keep the rule_, _The way is right_ (it becomes a rule on this project, and the next
  dream changes the repository's rule in a pull request) or _Both, in different cases_ (the person says when the way
  applies).
- **The ways that are in already.** The weekly look compares them with the rules of all repositories of the project, and
  again only for a way or rules with other words. At most five questions a look; what did not fit has its turn in the next. Nothing goes without an answer.

## How it works

- `shownRules.ts`: the rules closest to the work, at most 16,000 characters (some 4,000 tokens); a file over 4,000
  characters by its sections. The agent answers with `rules` on a way, or `clashes` in the weekly look (skills version 32).
- `besideRules` in `waysAnswer.ts`: only a rule that was shown counts, and only with 10 to 200 characters that stand in it
  word for word. Text of a rule never backs a step.
- `ways.json` (this computer) has `settled`: page, repository, file, a hash of the rule's text, and the answer. The same
  pair is not asked again until the rule has other words. `rulesLooked` says which ways were compared with which rules. An
  agent's own route is checked when it is held and again when it is let go, as the answer can come in between.
- One repository that cannot be read costs the others nothing (`rulesOfAll`); a way is then never dropped as a repeat.
- A dream is told in `ways.md` which file here lost from the way (`RuleWay.against`), once per text of that rule, and only
  when it may change that file.

## Verified

- Real models on the Claude subscription (`realRules.test.ts`, never part of the suite), each case 5 times with Haiku and
  5 with Sonnet, always beside all rules: a way a rule says already was dropped 10 of 10, the opposite was asked 10 of 10, a
  habit close to a rule was kept 10 of 10, one only about the same subject 10 of 10, and the weekly look found the one
  clash among three ways 10 of 10. Haiku: 11 to 18 s and $0.004 a look; Sonnet: 8 to 12 s and about $0.06.
- The cases of `realRead.test.ts` twice with both: the ways they show are still found.
- The card on sample data in the app's own styles, dark and light.

## Known gaps

- OpenCode gets the same prompt and the same checks; no model of it was measured.
- The made-up rules were short. A repository with more rules than fit is compared with those closest to the work.
- A rule in a file that dreams may not change (Settings) stays as it is after _The way is right_: agents follow the
  repository's rule until a person changes it. The help text on the card says so.
- The answers are kept on this computer: a colleague who shares the brain can be asked about the same pair.
- A brain with one way gets no weekly look, as before.
- A change of a way that is kept together with _Keep the rule_ for the same way is saved and then goes with the page. It can
  be put back from Removed.
- A rule that a person corrected by hand after _The way is right_ is shown to each dream until one proposes a change.
