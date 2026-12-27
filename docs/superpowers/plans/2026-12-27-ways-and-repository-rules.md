# Ways and Repository Rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A habit is written in one place: a repository's rule or a way in the brain; agents never get both or two answers.

**Architecture:** One module says which files are a repository's rules and reads them from a checkout or from its main branch. Release 1 uses it to point at a rule in place of repeating it, and lets a dream update a rule after its way changed. Release 2 shows those rules to the existing `ways` job, which names the rule a way repeats or contradicts; code checks that and drops or asks.

**Tech Stack:** Electron main (TypeScript), React, zod, Vitest, git through `GitClient`.

**Spec:** `docs/superpowers/specs/2026-12-27-ways-and-repository-rules-design.md`

## Global Constraints

- Two pull requests. Release 1: tasks 1-4. Release 2: tasks 5-9. Each has its own change note in `docs/changes/`, never in `CLAUDE.md`.
- No new setting, no extra AI run. The same for Claude Code and OpenCode.
- Rule files, by path in the repository: `.md` files under `.apm/` (no `hooks` folder at any depth), `.claude/rules/`, `.claude/skills/`, `.github/instructions/`; and `CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md`. Not: files of packages `apm.yml` pulls in.
- Ways stay ideas, except pinned ones. "Not followed" is never a mark against a way.
- Rule text is masked (`maskFor`) before it goes into a prompt, and never goes into logs, telemetry or the brain.
- Words per `docs/words.md`: "rule", "way of working", "repository".
- Checks: `npx oxfmt src`, `npm run lint`, `npm run typecheck`, `npx vitest run --project main|renderer <files>`.

## Review Focus

- A good way that is only *close* to a rule: it is kept (task 9, real models).
- A rule file that is huge, unreadable, or a link out of the repository: skipped, the brief and the look go on (task 1).
- A task with two repositories of which one has the rule: the steps are given and the way is kept (tasks 2 and 6).
- A repository with no local main branch, or a git error: the look runs as today, without rules (task 5).
- A clash whose rule file changed or went away before the person answers: the answer still works (task 7).

---

## Release 1

### Task 1: Which files are rules

**Files:** Create `src/shared/ruleFiles.ts`, `src/main/brain/ways/ruleFiles.ts`; test beside each.

**Produces:**
- `isRuleFile(rel: string): boolean` (shared; forward slashes)
- `type RuleFile = { file: string; text: string }`
- `rulesIn(dir: string): Promise<RuleFile[]>` (main): from a checkout, sorted by path, at most 200 files of at most 64 KB each; links are not followed; never throws
- `ruledBy(dirs: readonly string[], pages: readonly string[]): Promise<Map<string, string>>`: page to the full path of the rule file in the first checkout, only for a page that a rule file in *every* checkout names; empty without checkouts

- [ ] **Step 1: Failing tests.** `isRuleFile`: true for `.apm/instructions/tests.md`, `.claude/skills/x/SKILL.md`, `AGENTS.md`; false for `.apm/hooks/a.md`, `.apm/x.json`, `docs/AGENTS.md`, `.claude/settings.json`. `rulesIn` in a temporary folder: finds those, skips a 65 KB file and a link, gives `[]` for a folder that is not there. `ruledBy`: with the line `From the project's brain: wiki/way-a.md` in both checkouts gives the first path; in one of two gives nothing; `wiki/way-a.md` is not found in a file that only names `wiki/way-a.md.bak` or `wiki/way-aa.md`.
- [ ] **Step 2:** Run them: FAIL, modules missing.
- [ ] **Step 3:** Implement with `fs.readdir`/`lstat`, walking only the rule folders.
- [ ] **Step 4:** Run them: PASS. **Step 5:** Commit.

### Task 2: A way that is a rule there is given once

**Files:** Modify `src/main/brain/ways/offer.ts` (`GivenWay`, `wayLines`), `src/main/brain/ontology/related.ts`; tests `offer.test.ts`, `momentFiles.test.ts`, `src/main/brain/context.test.ts`.

**Consumes:** `ruledBy`. **Produces:** `GivenWay.ruleFile?: string`.

- [ ] **Step 1: Failing tests.** `wayLines({...way, ruleFile: '/w/.apm/instructions/tests.md'}, false)` equals ``['This is a rule of the repository: `/w/.apm/instructions/tests.md`. Read it there and follow it.']``. In `appendBrainContext` with a real folder that has the rule: `task.md` holds that line and none of the way's steps, and the returned `ways` still hold the page with its number of steps and `full: true`. With two checkouts and one rule: the steps are there.
- [ ] **Step 2:** FAIL. **Step 3:** In `relatedFor`, call `ruledBy(o.dirs, pages of the live ways)` once and set `ruleFile` on `given` and on each moment's ways, not for `o.bot`. A path with a backtick is not used, as in `withExamples`.
- [ ] **Step 4:** PASS. **Step 5:** Commit.

### Task 3: Agents know who wins

**Files:** Modify `src/main/brain/ways/offer.ts` (`RULES`, `IDEAS`), `src/main/brain/ways/momentFiles.ts` (`HOW`), `src/main/bots/implement/buildPrompts.ts` (`ideasNamed`); their tests.

**Produces:** `REPOSITORY_FIRST` in `src/shared/ways.ts`, exactly: `The repository's own rules and skills go before these for its code. Where one says the opposite, follow the repository's and say so in a line.`

- [ ] **Step 1: Failing tests:** the line stands exactly once in `waysText` output, once in the brief's part on moments when there is no `waysText`, and once in `ideasNamed` with one or more ideas; not in a text without ways, nor for a bot that only reads.
- [ ] **Step 2:** FAIL. **Step 3:** Add it under the title of each. **Step 4:** PASS, with the snapshots and character counts of other tests brought up to date. **Step 5:** Commit.

### Task 4: A rule follows its way; note and pull request

**Files:** Modify `src/main/dreams/ruleWays.ts`, `src/main/dreams/DreamStore.ts`, `src/shared/dreams.ts`, `src/main/dreams/prompts.ts`, `src/main/dreams/DreamRunner.ts`; tests `ruleWays.test.ts`, `DreamStore.test.ts`, `prompts.test.ts`, `DreamRunner.test.ts`. Create `docs/changes/2026-12-27-ways-given-once.md`.

**Produces:**
- `RuleWay` gains `changed: string | null` and `ruleFile?: string` (path in the repository)
- `DreamRepoState.ruledChanges: Record<string, string>` (page to the `changed` a change was proposed for), default `{}`; `setResult` fills it for each proposal with a way
- `DreamWay.changed?: string`, so that the store knows it

A way comes back when a rule file in the allowed folders names it, `changed` is later than that file's last commit (`git log -1 --format=%cI -- <file>`), and `ruledChanges[page] !== changed`. That it is in `ruledWays` does not hold it back then.

- [ ] **Step 1: Failing tests** with a real git repository: rule committed, way changed after: given, with `ruleFile`; way changed before: not given; `ruledChanges` has this `changed`: not given; changed once more: given again. `ways.md` says ``It is a rule here already, in `.apm/instructions/tests.md`. The way changed since: bring that file in line with it.`` A runner test: a `changed-rule` proposal for such a way without a quote passes the check and is remembered.
- [ ] **Step 2:** FAIL. **Step 3:** Implement; `DREAM_PROMPT_VERSION` goes up by one; `newRules` says that a way marked so is a change of the file it names.
- [ ] **Step 4:** PASS, then the whole suite in parallel parts.
- [ ] **Step 5:** Write the note. Known gap to name: a rule merged after its way changed looks newer than the way. Commit, open the pull request, merge when macOS and Windows are green.

---

## Release 2

### Task 5: The rules a look back is shown

**Files:** Modify `src/main/brain/ways/ruleFiles.ts`; create `src/main/brain/ways/shownRules.ts` and tests.

**Produces:**
- `rulesAt(git, repoPath: string, ref: string): Promise<RuleFile[]>`: the same limits as `rulesIn`, through `ls-tree` and `show`; `[]` on any error
- `type RepoRules = { repoId: string; repo: string; rules: RuleFile[] }`
- `shownRules(repos: readonly RepoRules[], texts: string[], mask: (s: string) => string): { text: { rules?: {id,repo,file,text}[]; rulesByName?: {id,repo,file,title}[] }; byId: Map<string, { repoId: string; repo: string; file: string; text: string }> }`, ids `R1`, `R2`, …; `RULES_MAX = 16_000` characters in full, those closest to `texts` first (`rankPages`), at most 60 by name

- [ ] **Step 1: Failing tests:** a real repository with a committed rule and an uncommitted one gives only the first; an unknown ref gives `[]`; over the budget the closest stay in full and the rest are named; a stored secret in a rule is masked; no rules gives `{}`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit.

### Task 6: The look back says what a rule says already

**Files:** Modify `src/main/brain/templates.ts` (the `ways` skill, `TEMPLATES_VERSION` from 31 to 32), `src/shared/brain.ts` (`RULES_TEMPLATES = 32`, `rulesReady`), `src/main/brain/ways/waysAnswer.ts`, `src/main/brain/ways/waysHooks.ts`, `src/main/brain/brainHandlers.ts`, `src/shared/ways.ts`, `docs/telemetry.md`; their tests.

**Consumes:** `rulesAt`, `shownRules`. **Produces:**
- Answer field of a way: `"rules":[{"id":"R2","says":"same"|"against","quote":"<words of the rule>"}]`
- `StagedWay.against?: { repoId: string; repo: string; file: string; quote: string }[]`
- Drop reason `isRule`, in the `brain.ways.job` counts
- Hook dependency `rules?: (repoIds: string[]) => Promise<RepoRules[]>`, read from each repository's base branch as a dream picks it (`DreamRunnerDeps.baseBranch`)

Rules of the check in code: an id that was not given, or an `against` whose quote is not in that rule's text (whitespace evened out, 10 to 200 characters), is ignored. `same` drops the way only when every repository of the work has a rule that says the same. A way that is only seen again is never dropped. Text from a rule is never enough backing for a step.

- [ ] **Step 1: Failing tests**, one for each sentence above, and: a brain with older skills gets no `rules` in its prompt; `rules` that throws gives today's prompt; a review look and a session look both get them; a bot's work without `own` does not.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. The skill's text: name a rule only when somebody who follows it does the same thing in the same situation, or cannot do both; "about the same subject" is neither; when in doubt leave it out.
- [ ] **Step 4:** PASS. **Step 5:** Commit.

### Task 7: A clash is asked, with three answers

**Files:** Modify `src/shared/waysReview.ts`, `src/main/brain/ways/byItself.ts`, `src/main/brain/ways/training.ts`, `src/main/brain/ways/WaysQueue.ts`, `src/renderer/components/brain/ways/Proposal.tsx`, `lookStore.ts`, `useProposals.ts`, the IPC types of `accept`; tests beside each.

**Produces:**
- `ReviewRow.against: NonNullable<StagedWay['against']>` (empty for none)
- a kept way may be sent with `pin?: true`
- `ways.json` gains `settled: { page, repoId, file, rule }[]`, `rule` a sha256 of the rule's text at that time

| Button | What it does |
|---|---|
| Keep the rule | drops the way, as Leave it out does today |
| The way is right | accepts it with `pin: true`; the next dream changes the file |
| Both, in different cases | opens the form on "when"; accepts with those words; the pair is settled |

- [ ] **Step 1: Failing tests:** `sortStaged` gives `ask` for a row with `against`, also when shared and also for a change; accept with `pin` leaves a pinned page in one brain commit; "Both" cannot be saved with an unchanged "when"; the card shows the rule's words, repository and file, and exactly these three buttons with a `HelpTip`; an answer works when the rule file is gone.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. Look at the card with sample data in a browser, dark and light. **Step 5:** Commit.

### Task 8: The ways that are in already

**Files:** Modify `src/main/brain/ways/reflect.ts`, `waysHooks.ts`, `WaysQueue.ts`, `training.ts`, `src/shared/waysReview.ts`, `src/main/brain/templates.ts`; tests.

**Produces:** answer field of a weekly look `"clashes":[{"page","id","quote"}]`; `ReviewRow.kind` gains `'clash'`; `ways.json` gains `rulesLooked: string` (sha256 of the ways' words and all rules).

For a `clash` row: Keep the rule sets the way to removed; The way is right pins it; Both saves the person's words. Each settles the pair.

- [ ] **Step 1: Failing tests:** rules are in the prompt only when the hash differs from `rulesLooked`, which is set after a look that succeeded; a look that shows a part of the ways sets it only once every part had its turn; a settled pair is not asked again until the rule's text changes; at most 5 clashes a look; nothing is removed without an answer.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit.

### Task 9: Measure with real models, note, pull request

**Files:** Modify `src/main/brain/ways/realRead.test.ts`; create `docs/changes/2026-12-27-ways-beside-repository-rules.md`; update `docs/telemetry.md`.

- [ ] **Step 1:** Add made-up cases, never part of the suite: a rule that was followed; the opposite of a rule; a habit close to a rule but different; a rule about the same subject only. Subjects other than those named in the skill's text.
- [ ] **Step 2:** Run each 5 times with Haiku and with Sonnet, on the subscription, and the cases that are there today twice. **It ships when** the close-but-different habit is kept in 10 of 10, the clash is asked in at least 8 of 10, the repeat is dropped in at least 8 of 10, and the ways found today are still found. Otherwise change the skill's text and measure again; if the first is not met, "same" asks a person in place of dropping, and the owner hears that.
- [ ] **Step 3:** Write down the added tokens of a look and the results in the note. OpenCode's models: measured, or named as a gap.
- [ ] **Step 4:** Whole suite, pull request, merge when green on macOS and Windows, confirm the release.
