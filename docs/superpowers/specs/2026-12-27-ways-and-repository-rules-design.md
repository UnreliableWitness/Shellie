# One home per habit: ways of working and a repository's own rules

Status: approved by the owner on 2026-12-27 ("Ok"), with approach 1.

## Why

The owner: "I'm worried about our apm and the brain ways, I fear they overlap." They do. Agents get instructions from two
places: the repository (`.apm/`, `CLAUDE.md`, `AGENTS.md`) and the brain's ways. Four things go wrong:

1. **An echo.** An agent follows a repository rule, Shellie reads that session and can learn the rule back as a way. The
   look back is not shown the repository's rules.
2. **A clash.** Nothing compares a way with a rule, and no agent is told which one wins.
3. **Drift.** A pinned way that became a rule can change; its rule is not proposed again (`ruledWays`).
4. **Twice.** An agent gets such a way in its brief and as a rule.

Since #711 ways go in by themselves, so nobody sees 1 and 2 happen.

**Goal:** a habit is written in one place, and an agent never gets two answers. **Not a goal:** moving rules into the
brain or ways into repositories. **It fails when** real ways are lost because they look like a rule, or when the owner
gets a pile of questions again.

## Who owns what

| | Repository's rules | Brain's ways |
|---|---|---|
| About | this repository's code | how the team works, in any repository |
| Changes by | a pull request | what work shows, measured by how it ends |
| Read by | everybody, also without Shellie | agents Shellie starts |

## Approaches

1. **Show the look back the rules (recommended).** The job that learns ways also gets the repository's rules and names the
   one that says the same or the opposite. No extra AI run, some more tokens in each look.
2. **A check of its own before a way goes in.** Easier to measure apart, but one more run per look, and the ways are
   learned first and thrown away after.
3. **Compare the words in code.** Free, but it misses the same thing said differently, which is the usual case.

## What changes

**1. Nothing is learned back.** The look back gets the rules of the repositories the task touched, under a fixed budget:
those closest to the work in full, the others by name, as it gets known ways today.
- The rule says the same: the way is dropped. Shellie keeps a count, so we can see how often.
- The task touched more repositories and one of them lacks the rule: the way is kept, because there it is news.
- It must name a rule file it was given. Shellie checks that; otherwise the way counts as new.

**2. A clash is asked, once.** A way that says the opposite of a rule never goes in by itself. The Dreams tab shows both:

    When you test a call to another system
    The way:   let the integration tests connect to dev
    The rule:  "Mock every call" (.apm/instructions/tests.md)
    [ Keep the rule ]   [ The way is right ]   [ Both, in different cases ]

- **Keep the rule:** the way is left out and not proposed again.
- **The way is right:** the way goes in as a rule on this project (pinned), and the next dream proposes the change to the
  file, as a pull request.
- **Both:** the person says when the way applies, and it goes in with those words.

**3. Agents know who wins.** One line in the brief and in the Implementer's instructions: the repository's rules go before
an idea from the brain. Where a rule there clashes with a rule on this project, follow the repository's for its code and
say so in the report. The Implementer does not stop for it.

**4. Given once.** When a rule file in the task's checkout names the way (dreams already write that line), the brief has
one line that points to the file, in place of the steps. The way still counts as given, so its record goes on. With more
repositories, only when each of them has the file.

**5. Rules follow their way.** When a person changed a pinned way after its rule was last committed, the next dream gets it
again and proposes the change to that file. A change that is left out is not proposed again until the way changes again.

**6. The ways that are in already.** The weekly look gets the rules too, once per brain after the update and then only when
rules or ways changed. It reports clashes, as in 2. It takes no way away for being a double: another repository may
need it.

## Calls Claude made, to correct

- "Rules" are the committed `.apm/` files (not `hooks`), `CLAUDE.md`, `AGENTS.md`, `.claude/rules` and `.claude/skills`,
  `.github/copilot-instructions.md` and `.github/instructions`. They are read from the repository's main branch, so this
  works after a task's checkout is gone.
- Unpinning or removing a way leaves its rule alone. A rule is taken out by a pull request.
- It works the same for Claude Code and OpenCode. No new setting.

## Left out

- **Rules from packages that `apm.yml` pulls in.** They are not committed in the repository, so an echo of those is still
  possible. First we look at how often it happens.
- Comparing the rules of two repositories with each other.

## To check before it ships

- With real models on made-up sessions, each case several times: a rule that was followed (dropped), the opposite of a
  rule (asked), a habit close to a rule but different (kept). The last one matters most.
- The ways found today in `realRead.test.ts` are still found.
- What the rules add to the tokens of a look, in figures.
- A brief with a way that is a rule already: shorter, and the agent still follows it.

## Size

Two pull requests: first 3, 4 and 5 (no AI job changes), then 1, 2 and 6.
