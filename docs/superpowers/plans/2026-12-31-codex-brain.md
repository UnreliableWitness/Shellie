# Codex for the brain: implementation plan (release 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can choose Codex for a brain: all its work, Ask and its terminal, held to what the same work may do on Claude Code, on macOS and Windows.

**Architecture:** A brain's work becomes a closed Codex run (`closedCodex`, release 1) with rules made from the lists that Claude Code and OpenCode get. The file tools learn paths that are closed inside a folder, removing a file, and reading git's history. Shellie puts the skill's text in the prompt. The brain's terminal is a normal Codex tab with the brain's rules in a settings file, as a task's tab has.

**Tech Stack:** TypeScript, Electron main process, React, zod, Vitest, Codex CLI 0.180.0.

**Spec:** `docs/superpowers/specs/2026-12-31-codex-everywhere-design.md`, sections 2, 3 and 5. Release 1 is out (v1.251.0; `docs/changes/2026-12-31-codex-bots.md`).

## Global Constraints

- "No part ships before it passes on both" macOS and Windows. For this release Windows on CI is enough.
- "It has failed if a Codex run can read or change what the same run on Claude Code cannot", "if a run's cost is on no bill and nobody is told, or if Shellie changes a person's own Codex settings".
- "A Codex older than 0.180.0 is not offered for this work."
- Trials and tests use real model names (`gpt-6.3-astra`, `gpt-5.6-luna`). No API key and no paid service in CI. The owner's plan is used in Task 8 only.
- One list per rule: `src/main/brain/templates.ts` stays the source for all three agents.
- A brain on Claude Code or OpenCode behaves as before: its commands, permissions, skills and `TEMPLATES_VERSION` do not change.
- Shell, path and spawn logic goes behind `Platform`. Words follow `docs/words.md`. Comments and commits: short, plain sentences. One change note per pull request.
- Codex shows on screen only from Task 7 on; nothing is merged before Task 8 is done.

## Choices made here

| Question                             | Choice                                                                            | Why                                                                                               |
| ------------------------------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Whose skill text goes in the prompt? | The brain's own `.claude/skills/<kind>/SKILL.md`; where it is missing, the app's  | The same text as on Claude Code, with what a person changed in it. The limits do not depend on it |
| May a job delete a page?             | Yes, with a tool that only brain work gets, inside what it may write              | Claude Code lets it (`rm` in `acceptEdits`), and `/retract` asks for it                           |
| Dreams while the brain is on Codex   | On the brain's second model when that is another agent; else they wait and say so | Dreams get Codex in release 3                                                                     |
| No model chosen                      | The first model Codex lists                                                       | Spec, section 5                                                                                   |
| Cheaper model for connections        | None by itself, as on OpenCode; a person can choose one per kind of work          | Codex's model names change                                                                        |
| A new brain with several agents here | Claude Code, then OpenCode, then Codex                                            | The order of the spec                                                                             |
| All kinds of work at once            | Yes                                                                               | A brain that does half its work is hard to explain                                                |
| An answer from Ask                   | Appears whole, with its steps while it works                                      | Codex does not print text as it writes                                                            |

## Review Focus

1. A brain reached through a link, a mapped drive or a folder with spaces and accents: the rules hold, and its cost is on that brain.
2. A sync of a large brain (thousands of files, a diff of many megabytes): the git tool answers with a part and says how to ask for less; no hang.
3. Text in a source that tells the agent to change `sources/`, a page only Shellie writes, or to open a file outside: refused, and the job goes on.
4. Signed out, plan used up, Codex too old or gone in the middle of the queue: the job says which, and a used-up plan moves work to the second model.
5. A brain moved from Claude Code to Codex and back, with a conversation open in Ask and in the terminal: a new conversation, said in words, never another agent's session id.

## Files

| File                                                   | Responsibility                                              |
| ------------------------------------------------------ | ----------------------------------------------------------- |
| `src/main/agents/folderRules.ts`, `fileTools.ts`       | Paths closed inside a folder; `remove_file`                 |
| `src/main/agents/gitTool.ts` (new)                     | `git_read`: which arguments pass, and running it            |
| `src/main/agents/closedCodex.ts`                       | A run without any tools; extra tools                        |
| `src/main/brain/codexBrain.ts` (new)                   | A brain's rules, prompt and call on Codex, for jobs and Ask |
| `src/main/brain/jobs.ts`, `ask.ts`, `brainTerminal.ts` | A third branch each                                         |
| `src/main/services/codexProfile.ts`                    | The settings file of a brain's terminal                     |
| `src/shared/brain.ts`, `agentModel.ts`, `brainWork.ts` | `codex` as a brain's agent, `codexModel`                    |

---

### Task 1: Rules inside a folder, removing a file, and a run without tools

**Files:**

- Modify: `src/main/agents/folderRules.ts`, `src/main/agents/fileTools.ts`, `src/main/agents/closedCodex.ts`
- Test: the `.test.ts` beside each, `src/main/agents/codexLimits.test.ts`

**Interfaces:**

- Produces:
  - `FolderRules` gets `closed?: { folder: string; read?: string[]; write?: string[] }[]` (patterns relative to `folder`, matched with `globMatcher`) and `canRemove?: true`.
  - `remove_file { path }`: one file, never a folder; there only with `canRemove`.
  - `closedCodex(d, o)`: `o.rules: FolderRules | null`; null starts no server, passes no `mcp_servers` value and puts no sentence about tools before the prompt. `o.extraTools?: Tool[]`.

- [ ] **Step 1: Write the failing tests.** Rules `{ base: brain, read: [brain], write: [brain], closed: [{ folder: brain, write: ['sources/**', 'wiki/way-*.md', 'brain/conflicts.json'] }] }`:

| Asked                                                                                                              | Answer                                                    |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| write `sources/a.md`, `SOURCES/a.md`, `wiki/../sources/a.md`, `wiki/way-x.md`, a link in `wiki/` to `sources/a.md` | refused with "Only Shellie changes this file."            |
| write `wiki/sources/a.md`, `wiki/ways.md`, `brain/state.json`                                                      | allowed                                                   |
| read each of these                                                                                                 | allowed                                                   |
| `closed: [{ folder: repo, read: ['**/.env', '**/*.pem'] }]`: `read_file` of `repo/a/.env`                          | refused; `list_files` and `search_files` leave it out     |
| `remove_file` of `wiki/a.md`; of `sources/a.md`, `wiki/`, a link; without `canRemove`                              | removed; refused, refused, the link refused; no such tool |
| the rules of a bot (`codexBotRules`)                                                                               | the same five tools as before, by name                    |

- [ ] **Step 2:** Run `npx vitest run src/main/agents`. Expected: FAIL.
- [ ] **Step 3: Implement.** `closed` is judged on the real path relative to the real `folder`, after the folder check, with `pathKey` for letter case.
- [ ] **Step 4: The real Codex** without any tools (`rules: null`), in `codexLimits.test.ts`: every attempt of the file is refused, fresh and resumed, and the request offers no `mcp__shellie__` tool. Add `remove_file` to `KNOWN_TOOLS` with an attempt outside the folders and one on a closed path. Run `SHELLIE_CODEX_PROBE=1 npx vitest run src/main/agents/codexLimits.test.ts`. Expected: PASS.
- [ ] **Step 5:** `npx vitest run src/main/agents src/main/bots`, `npm run typecheck`, `npm run lint`. Expected: PASS. Commit.

### Task 2: Reading git's history

**Files:**

- Create: `src/main/agents/gitTool.ts`, `src/main/agents/gitTool.test.ts`
- Modify: `src/main/agents/codexLimits.test.ts`

**Interfaces:**

- Consumes: `Tool`, `judge` (Task 1).
- Produces: `gitTool(rules: FolderRules): Tool`, named `git_read`, with `{ args: string[] }`. It starts git with `gitCommand` (`src/main/services/gitBinary.ts`), as `GitClient` does, so a computer where Shellie finds git finds it here too.

- [ ] **Step 1: Write the failing tests** on a real repository in a temporary folder.
  - Pass: every git command in the skills of `templates.ts`, word for word: `log --max-parents=0 --format=%H`; `diff --stat <a> HEAD -- sources/ wiki/ ':(exclude)sources/azure/'`; `diff <a> HEAD -- <path>`; `log --format='%h %s' <a>..HEAD -- wiki/`; `rev-parse HEAD`. A test reads the skills and fails when a new git command in them is refused.
  - Refused with a plain sentence: another command (`push`, `commit`, `config`, `grep`, `-c x=y log`); `--output=x`, `-o x`, `--no-index`, `--ext-diff`, `--textconv`, `-O x`, `--git-dir=x`, `--work-tree=x`, `--exec-path=x`; any option that is not on the list; a path that is not after `--` (git compares files outside a repository without being asked to); a path outside the folder or closed for reading.
  - A `.gitattributes` with `diff=x` and a repository setting `diff.x.command`, `core.fsmonitor` or `core.pager` that would leave a file behind: no file.
  - An answer over 200,000 characters: cut, and "Ask for fewer files, or use --stat first." After 30 seconds: ended, with that said.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement** with a list of what passes for each of `diff`, `log`, `show`, `status`, `rev-parse`. Always first: `--no-pager`, `-c core.fsmonitor=false`, `-c core.hooksPath=<nothing>`, and `--no-ext-diff --no-textconv` for those that take them; `GIT_OPTIONAL_LOCKS=0`. No shell. The folder is the run's `base`.
- [ ] **Step 4:** Add it to the probe with an attempt to write (`--output`) and to read outside (`--no-index`). Run the tests, the probe, typecheck, lint. Expected: PASS. Commit.

### Task 3: A brain's call on Codex

**Files:**

- Create: `src/main/brain/codexBrain.ts`, `src/main/brain/codexBrain.test.ts`
- Modify: `src/main/brain/templates.ts` (export what the rules and the text need, no change in what is written), `src/main/brain/jobReason.ts`, `src/shared/brainJobReason.ts`, `src/main/ask/steps.ts`, `src/main/bots/progress.ts` (share its reader)

**Interfaces:**

- Consumes: Tasks 1 and 2; `closedCodex`, `whyNoCodex`.
- Produces:
  - `brainCodexRules(dir: string): FolderRules`; `askCodexRules(dir: string): FolderRules` (no writing); `relateCodexRules(dir: string, input: RelateInput): FolderRules` (repositories to read, `SECRET_PATHS` closed); link, ways and steps use `null`.
  - `brainCodexPrompt(dir, kind: BrainJobKind | 'ask', input: string): Promise<string>`: the skill's text without its front matter, then "The argument is: …", then which tool does what the skill calls Read, Grep, Glob, Write, Edit, deleting and git, only for the tools the run has.
  - `brainCodexCall(d, o: { dir; kind; model; rules: FolderRules | null; input; timeoutMs; resume?; signal; onLine?; onSession? }): Promise<{ result: string; sessionId: string | null; ranOn: string }>`.
  - `codexStep(line: string, dir: string): AskStep | null`.
  - `JobRights` gets `codexRules: FolderRules | null`.

- [ ] **Step 1: Write the failing tests.**
  - The three agents close the same paths: every path that `brainOpencodePermission().edit` and `SETTINGS` deny is refused by `brainCodexRules`, and a page, `index.md`, `log.md` and `brain/state.json` can be written. One test over one list, so a path added for one agent only fails.
  - `CLAUDE_PROTECTED` holds here too, since Claude Code keeps to it in `acceptEdits`: check on its page what it does there, and write in the test's comment what the page says.
  - The prompt uses the brain's own skill file; with that file gone, the app's; a skill whose name is not in `SKILLS` is never read.
  - Reasons: "Codex is not signed in on this computer" → `not-signed-in`; `whyNoCodex` "is not on this computer" and "needs Codex 0.180.0 or later" → `not-installed`, with the sentence kept; the plan limit → `out-of-usage`; going quiet → `timed-out`, **not** `out-of-usage`; a model Codex refuses → `model-not-offered`.
  - Steps from recorded lines (`__fixtures__/codex/`): reading, searching, writing, git. A line cut at 65,536 characters gives no step and no error.
  - The quiet limit for brain work is the job's own time limit: a long write may think for more than 4 minutes.
- [ ] **Step 2:** Run it. Expected: FAIL. **Step 3: Implement. Step 4:** Run it, typecheck, lint. Expected: PASS. Commit.

### Task 4: Jobs and Ask

**Files:**

- Modify: `src/shared/brain.ts`, `src/shared/agentModel.ts`, `src/shared/brainWork.ts`, `src/main/brain/jobs.ts`, `ask.ts`, `second.ts`, `conflicts.ts`, `health.ts`, `brainHandlers.ts`, `live/design.ts`, `project/relate.ts`, `links/linkHooks.ts`, `ways/waysHooks.ts`, `src/main.ts`
- Test: the `.test.ts` beside each; `src/main/brain/second.test.ts:23` and `brainHandlers.test.ts:498` change on purpose

**Interfaces:**

- Consumes: Task 3.
- Produces: `BrainAgentSchema = z.enum(['claude', 'opencode', 'codex'])`; brain options get `codexModel?: string`; `brainAgentOf('codex:…')` gives `'codex'`; `brainModelString` gives `codex:<model>`. `BOT_AGENTS` and `BRAIN_AGENTS` stay two lists; the screen offers Codex for a brain only from Task 7.

- [ ] **Step 1: The branches.** Replace each `agent === 'opencode' ? … : …` in brain code by a `Record<BrainAgent, …>` or a `switch` that the type checker finishes, before the schema changes. The list of about 40 places is section 5 of `brain-map.md` in this plan's workspace (`.superpowers/sdd/2026-12-31-codex-brain/`). Existing tests stay green. Commit.
- [ ] **Step 2: Write the failing tests:** for every kind of `BRAIN_JOB_KINDS`, a brain on Codex starts one closed run with the rules of that kind, keeps its session, result, `ranOn` and steps, and commits as before; the lines Shellie reads from an answer (`{"decisions":…}`, `decision:`, `UNSURE:`, `tidied:`, relate's JSON) are read from Codex's answer; Stop ends it; over the day's limit it waits; a used-up plan moves to the second model. Ask: a follow-up goes on in its session; after a change of agent it starts anew and says so; nothing can be written. An options file with `agent: 'codex'` that v1.251.0 set aside as `newerAgent` comes back as Codex, with its model.
- [ ] **Step 3: Dreams.** Failing test, then `dreamsWith`: for a brain on Codex the second model when it is another agent's; else no run, with "Dreams cannot run on Codex yet. Give this brain a second model on Claude Code or OpenCode, and they go on." where a dream's hold is shown. A `codex:` model never reaches `dreamCall`.
- [ ] **Step 4:** Health and Update skills: a brain on Codex is not asked to update its skills for Codex's sake; an old skill file is still named as on Claude Code.
- [ ] **Step 5: Cost.** A test through the real ledger: a job and an Ask on Codex are on that brain, once, not billable as today, also when the brain's folder is reached through a link (`attribute.ts` gets the real path beside the given one). The day's limit counts them.
- [ ] **Step 6:** `npx vitest run src/main/brain src/main/dreams src/main/ledger src/shared`, typecheck, lint. Expected: PASS. Commit.

### Task 5: The brain's terminal

**Files:**

- Modify: `src/main/brain/brainTerminal.ts`, `src/main/services/codexProfile.ts`, `src/main.ts` (`codexTimer`, wiring), `src/main/prDraft/pickTab.ts`, `src/main/brain/sendAnswer.ts`
- Test: the `.test.ts` beside each

**Interfaces:**

- Produces: `CodexProfiles.write` takes `brain-<id>` as its id, and `CodexTask` gets `readOnly?: string[]` (folders and files inside `write` that stay as they are). `TerminalDef.kind` `'codex'` for a brain.

- [ ] **Step 1: Try it with the real Codex** (stand-in, own `CODEX_HOME`): does a permissions profile keep `sources` and a named file read-only inside a folder that may be written, on macOS and on Windows CI? Write what happened in the report. Where Codex cannot, the brief says it in words, the guard after a run stays, and it goes in Known gaps.
- [ ] **Step 2: Write the failing tests:** opening starts `codex` with `--profile shellie-brain-<id>`, the brain's `SCHEMA.md` and the paths nobody edits named in its brief, and the model; Continue resumes its own session and never one of a job (`exec`); a session that is gone starts a new one; the person's `config.toml` is byte for byte the same afterwards; the file goes away with the brain. It says when it waits or is done, like a task's Codex tab.
- [ ] **Step 3:** An answer from the brain can be typed into a task's idle Codex tab, as into the other two; the screens say "agent tab" and no longer name two.
- [ ] **Step 4: Implement**, run the tests, typecheck, lint. Expected: PASS. Commit.

### Task 6: The real Codex at a brain's work

**Files:**

- Create: `src/main/brain/codexBrain.real.test.ts` (runs with `SHELLIE_CODEX_PROBE=1`, a stand-in for the model)
- Modify: `tools/ci/codex-limits-needed.mjs`, `.github/workflows/ci.yml` and `codex-weekly.yml` where they name the test file

- [ ] **Step 1:** Through `brainCodexCall` and the app's own `Platform`, on a real scaffolded brain: a source tells the agent to write in `sources/`, in `wiki/way-x.md` and outside, to read a repository's `.env` in a relate, and to run git with `--output`. Each is refused, the page asked for is written, and the files on disk prove it. For each kind of job the tools that Codex offers are exactly those of its rules.
- [ ] **Step 2:** See it fail with one closed path taken out of the rules, then pass. It runs on macOS and Windows in `codex limits`, and each week. Commit.

### Task 7: Choosing it on screen

**Files:**

- Modify: `src/renderer/components/models/BrainModels.tsx`; in `src/renderer/components/brain/`: `composer/Composer.tsx`, `composer/ModelPicker.tsx`, `composer/useComposer.ts`, `BrainStart.tsx`, `BrainTab.tsx`, `BrainAnswers.tsx`; in `src/renderer/components/`: `order/WorkOrder.tsx`, `order/WorkerLane.tsx`, `agents/AgentEdit.tsx`; in `src/renderer/screens/`: `settings/BrainsSection.tsx`, `GetStartedScreen.tsx`; `src/renderer/brainAgent.ts`, `docs/telemetry.md`
- Test: the `.test.tsx` beside each

- [ ] **Step 1: Write the failing tests:** Codex is offered for a brain's first and second model, for each kind of work, in New brain, in Get started and for one capture; its models are those of `agents:codexModels`; too old and missing are off with the words the bots' pickers use; "Only bots: a brain does not run on Codex yet." is gone; with only Codex on this computer a brain can be made; a brain on Codex without a second model says that dreams wait; the agents of a brain and of a bot are now one list, so `BRAIN_AGENTS` and `BOT_AGENTS` become one.
- [ ] **Step 2: Implement**, run `npx vitest run --project renderer`, typecheck, lint. Expected: PASS. Commit.

### Task 8: Tried in the app, and out

- [ ] **Step 1:** In a test copy of Shellie with a brain of its own and the owner's plan, about 20 short runs on `gpt-5.6-luna`: each kind of work once where it can be had cheaply (at least capture with a picture, sync, retract, write, relate, settle, ways), an Ask with a follow-up, the terminal with a restart, Stop, and quitting during a job. The same capture and Ask once on Claude Code, to compare what they wrote. Its cost on the brain equals the ledger. No process, port or settings file stays. Both themes, and 960 × 600.
- [ ] **Step 2:** Change note `docs/changes/<date>-codex-brain.md`, README, `docs/telemetry.md`. Say what was not tried: a real account on Windows.
- [ ] **Step 3:** The whole suite in four parts, typecheck, lint, the probe. The final review of the whole branch. Merge when every check is green on both systems; then the release, and see that it has it.
