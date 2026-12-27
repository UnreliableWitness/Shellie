# A way that is a rule of the repository is given once

Spec: `docs/superpowers/specs/2026-12-27-ways-and-repository-rules-design.md`, the first of two releases.

Agents get instructions from two places: the repository's own rules (`.apm/`, `CLAUDE.md`, `AGENTS.md`, the rule folders of
Claude and Copilot) and the brain's ways of working. A way that a dream had made a rule was given twice, nobody said which
of the two wins, and a way that changed left its rule behind.

- **Given once.** When every repository of a task has a rule that was made from a way, the brief and the files by moment have
  one line that points to that file, in place of the way's steps. It still counts as given, so its record goes on.
- **The repository goes first.** The brief and the Implementer's instructions say so: for its own code the repository's
  rules go before a way, and the agent says in a line where the two differ.
- **A rule follows its way.** When a person changed a pinned way after its rule was committed, the next dream proposes the
  change of that file, as a pull request like any other. Left out, it comes back only when the way changes again.

## How it works

`src/shared/ruleFiles.ts` says which files are rules. `src/main/brain/ways/ruleFiles.ts` reads them from a checkout (no
links, at most 200 files of 64 KB) and finds the line `From the project's brain: wiki/way-….md` that a dream ends such a
file with. `src/main/dreams/ruleWays.ts` compares when the way changed with the file's last commit; `ruledChanges` in
`dreams.json` keeps which change was proposed. The dream's prompts are version 7.

## Known gaps

- A rule whose pull request is merged after its way changed looks newer than the way, so that change is not proposed.
- Only rules a dream made are recognised. One that says the same in other words is for the second release.
- Rules of packages that `apm.yml` pulls in are not in the repository, and not looked at.
- No real dream was run with the new words.
