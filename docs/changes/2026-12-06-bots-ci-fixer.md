# Bots that start on a failed build, and the CI fixer

Date: 2026-12-06. Asked by the owner: "a bot to fix ci", with the choice that **the fix waits for a person**:
nothing a bot changed leaves the computer unseen. Step 4 of
`docs/superpowers/specs/2026-12-06-bots-from-blocks-design.md`. It builds on bots made of blocks
(`2026-12-06-bots-from-blocks.md`) and on the pull request start (`2026-12-06-bots-pull-request-reviewer.md`).

## What changed

- A bot can **start on a failed build** (`starts: failed-build`), **read its log** (`reads: build-log`, with
  `repos`, and `brain` if wanted) and **make a fix** (`writes: fix`). The three go together and with nothing else:
  such a bot reads no work items or pull requests and writes no comment or tag.
- The crew offers a ready-made **CI fixer** (id `ci-fixer`, the shrimp). Its job is a page in the brain like any
  bot's. A bot made by asking can be one too (the menu the ask's agent gets names the start and its rules).
- It runs once per failed build, across computers: on the newest finished build of a pipeline for an open pull
  request, or for the main branch of a repository the computer has in Shellie, that failed after the bot was
  added. Builds of other branches, of tags and of repositories outside Azure Repos are left.
- The fix is **one commit kept on the computer that made it**. Under "Waiting for you" on the Bots page a card
  shows the step that failed, why, the files, the diff and what Shellie put back. The colleague chooses:
  **Push to `<branch>`** (a pull request's build), **Open a pull request** (a main branch's build; the fix goes to
  a new branch `bot/ci-fix-<build>`), or **Discard**. When the branch moved since the build, the fix is **stale**
  and can only be discarded.
- Nothing is run: the agent cannot run tests, the build or any command. The next build is the proof, and the card
  says so.
- **Try it on a failed build** lists the failed builds of the last 30 days; a try makes a fix that waits like any
  other, and leaves no mark on the build.

## How it works

- **Listing** (`AdoClient.failedBuilds`). Failed, finished builds since a time, newest first, one per pipeline and
  ref. A pull request's build runs on a merge Azure DevOps makes (`refs/pull/<n>/merge`) and names only the pull
  request's number: Shellie reads the pull request for its branch (it must be open) and takes the merge commit's
  second parent as the commit the build ran on. The token needs **Build (read)**; without it the bot's line says so.
- **The mark** (`buildMark` in `src/shared/botFix.ts`). A build has no place for a lock the way a pull request
  has statuses, so the claim is a git ref in the build's repository:
  `refs/shellie/bots/<bot>/build-<id>`, created with "must not exist yet". `tools/ado/build-claim-check.mjs`
  showed on the test project that of six writers at once exactly one succeeds, in five rounds of five. The mark is
  never taken back: a build is tried once, by one computer, whatever came of it.
- **The folder** (`fix/prepare.ts`, `<userData>/bots/<project>/fix`): a detached worktree of the colleague's clone
  at the build's commit (hooks and symlinks off; their checkout and branches are never moved), with
  `.shellie-build/` beside the code: `build.md`, the end of each failed step's log (three steps, 400 lines each,
  timestamps taken off), and the brain if the bot reads it. When the branch on origin is no longer at the build's
  commit, no agent runs and the run says "The branch moved since the build".
- **The agent** may read, search and edit inside that worktree and nothing else: Claude Code gets
  `Read, Glob, Grep, Write, Edit` with edits allowed in the worktree only and `.git` and `.claude` denied;
  OpenCode gets the same folder without the read-only rule. No shell, no web.
- **Collecting** (`collectFix`). The worktree's `.git` file must be as it was (else the run fails). `.shellie-build`
  is removed. Paths a fix may not change are put back and listed as "Left as they were": the file the pipeline is
  defined in, `azure-pipelines*.yml`, `.azuredevops/`, `.github/`, `.husky/`, `.claude/`, `.opencode/`,
  `opencode.json` (`isFixProtected`). If that was all the agent changed, the run fails and says so. What remains is committed on top of the build's commit and kept as
  `refs/shellie/fixes/<run>` in the colleague's clone; the run keeps the diff (a fix whose diff is over 60 000 characters is not kept).
- **Acting** (`fix/act.ts`, channel `bot:fix`). Push: fetch, check the branch is still at the fix's base, then a
  plain `git push <commit>:refs/heads/<branch>` (git refuses it if the branch moved in between). Open: push to
  `bot/ci-fix-<build>` and create a pull request to the build's branch, not a draft, no work item. Discard: delete
  the kept ref. Each records the fix's state on the run. Throwing a try away discards its fix.
- **Against loops.** A branch gets at most two fixes a day from one computer, and the same step failing again on a
  branch that was fixed today is left "for a person". A fix's own build that fails is a new build like any other,
  so these two are what stops a bot from fixing its own fixes forever.
- **The model's words** (`fixText`). In Shellie and in the commit message they are one line of text without
  addresses, `@`, or `#12`/`!12` (which Azure DevOps would link). In a pull request's description they also go
  through the plain-text rules of every bot's comment.
- A build's run is keyed under `buildKey` (two billion and up) beside work items and pull requests (`prKey`).
  The scheduler routes a bot by `starts === 'failed-build'`. A fix run's cost is not put on a work item.

## What was verified

- Tests: `src/main/bots/fix/fix.test.ts` (look rules; one of two computers runs; one commit with the pipeline, a
  hook and the pipeline's own file put back; `.git` touched; pipeline only; branch moved; the loop limits; push,
  stale, discard, open, against a bare origin), `AdoClient.bots.test.ts`, the menu's rules in `bots.test.ts`,
  the scheduler's routing, the handlers (`bot:items` for builds, `bot:fix`, the fixes in the view) and the
  screens (card, try, run page, the bot's page).
- **A real run** (`src/main/bots/fix/realRun.test.ts`, never part of the suite) on the Azure DevOps test project
  with Claude Code Haiku on the owner's subscription: the script
  made a small module with its test, a pipeline that runs the test and a build validation for a throwaway target
  branch, and opened a pull request that broke the test (the retry loop ran twice where three tries were
  promised). The hosted build failed; the bot found it, claimed it, read the log and the code, changed the loop
  bound back to three and left the test alone ("The test was right and was not changed"), about 51 000 tokens.
  Nothing had left the computer. The fix was then pushed as a colleague would, and **the next build of the pull
  request succeeded**. Looking again, no computer takes the build. The pull request was abandoned and the policy,
  the pipeline, the branches and the mark deleted. Two earlier attempts of the same script are what showed how
  Azure DevOps names a pull request's build (above), that a fetch that fails must not read as "the branch moved",
  and that the reason was shown with markdown escapes in it.
- Renders of the Bots page with two fixes waiting, the bot's page and a run's page, dark and light.

## Known gaps

- A build is tried once. A run that fails (a model error, a refused report) leaves the build marked; the
  colleague can still **Try** the bot on it.
- Only the computer that made a fix sees it. Colleagues see the build's mark, not "a fix waits on Dries's
  computer".
- The loop limits are per computer, read from that computer's own runs.
- Making a ref under `refs/shellie/` needs the right to create refs there. The owner's token had it; a team whose
  contributors cannot create refs outside `heads/` would see the claim fail (the bot then does not run; it says
  why).
- Runs are kept up to the store's limit; a waiting fix whose run falls off the end leaves its ref in the clone.
- OpenCode's edit rules for the worktree were not run for real here (the real run used Claude Code).
- GitHub-hosted repositories and GitHub Actions are not covered: Azure Pipelines on Azure Repos only.
- The agent cannot run the tests it fixes. That is the point of the choice ("nothing leaves unseen", no code of a
  pull request runs on a colleague's computer), and it means a fix can be wrong: the next build says.

## From the review of the branch

Fixed:

- A folder named `.git` written deeper in the worktree (with a gitlink in the pull request's commit) made git run a
  command from that folder's config when Shellie asked for the status. Any `.git` below the root now fails the run
  before git is asked anything, and Claude Code is denied writing one.
- The work folder was reused: edits of a run that failed could become the next run's fix, and a nested repository
  survived `git clean`. The folder is now made new for every run.

- A diff longer than the card can show (60 000 characters) was cut while Push and Open stayed enabled. Such a fix
  is not kept now: the run fails with "The fix is too large to show in full".
- Any folder named `hooks` counted as protected, so a fix in `src/hooks/` was put back with an untrue reason. Only
  a `hooks` folder inside a dot folder (`.apm/hooks/`) is protected now, and the reason names all three kinds of
  file.
- Open: when the branch was pushed and creating the pull request failed, the branch stayed on the server while the
  card said the fix was only local. The branch is taken back; if that fails too, the reason says to delete it.
- Throwing a try away discarded the fix of any run; now only of a try.
- When the pipeline's file could not be looked up, its protection was dropped silently. The run fails instead.
- A pull request from a fork was claimed and then failed. Its builds are left.

Left:

- Not confirmed either way: whether Claude Code reads a `CLAUDE.md` a pull request commits when the agent opens
  files beside it. Such text could steer the agent as the log can; it has no shell, and what it changes is on the
  card.
- Templates and scripts a pipeline calls (a `package.json` test script) can be edited by a fix. They show in the
  diff.
- Between the check and the push a branch could be rewound to an ancestor; the push then puts the fix on it.
