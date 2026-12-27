# A way that is a rule of the repository is given once

Spec: `docs/superpowers/specs/2026-12-27-ways-and-repository-rules-design.md`, the first of two releases.

Agents get instructions from two places: the repository's own rules (`.apm/`, `CLAUDE.md`, `AGENTS.md`, the rule folders of
Claude and Copilot) and the brain's ways of working. A way that a dream had made a rule was given twice, nobody said which
of the two wins, and a way that changed left its rule behind.

- **Given once.** When every repository of a task has a rule that was made from a way, the brief and the files by moment have
  one line that points to that file, in place of the way's steps. It still counts as given, so its record goes on. When a person
  changed the way since, the agent gets the way's own words, and is told that the rule is older.
- **The repository goes first.** The brief and the Implementer's instructions say so: for its own code the repository's
  rules go before a way, and the agent says in a line where the two differ.
- **A rule follows its way.** When a person changed a pinned way after its rule was made, the next dream proposes the
  change of that file, as a pull request like any other. Left out, it comes back only when the way changes again.

## How it works

`src/shared/ruleFiles.ts` says which files are rules. `src/main/brain/ways/ruleFiles.ts` reads them from a checkout (no
links, at most 200 files of 64 KB) and finds the line that a dream ends such a file with:
`From the project's brain: wiki/way-….md, as of <moment>`. A way changed after that moment is newer than its rule, also when
the rule was merged later. A rule from before has no moment: a dream takes its last commit, a brief takes it as older.
`src/main/dreams/ruleWays.ts` picks what a dream is given; `ruledChanges` in
`dreams.json` keeps which change was proposed. The dream's prompts are version 7.

## Verified

Whole dreams with Claude Sonnet on made-up sessions (`src/main/dreams/realDream.test.ts`, never part of the suite), with a
pinned way that says the opposite of its older rule: in 3 of 3 the file was changed to the new words, kept its other line
and got the new moment, and all else was found as before. 75 to 81 s and €0.33 to €0.35 each.

## Known gaps

- Only rules a dream made are recognised. One that says the same in other words is for the second release.
- Rules of packages that `apm.yml` pulls in are not in the repository, and not looked at.
- A way that is no longer pinned keeps its rule, and the brief then calls it both an idea and a rule.
- A large `node_modules` inside a rule folder slows the brief down.
- The Implementer cannot see the step numbers of a way it is only pointed to, so a step it leaves out may be noted wrong.
