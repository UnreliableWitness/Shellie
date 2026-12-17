# The brain in a task: better pages, a smaller brief, a brain agent, and a count of its use

Date: 2026-12-16, branch `UnreliableWitness/brain-task-efficiency`. Asked by the owner in a session: review how a
task uses the brain, compare it with what leading tools do to get good answers fast for few tokens, then "do
everything, run unattended and release". No separate spec: the review's findings are the list below, each with what
was built for it and what was measured.

## What changed

1. **Which pages a task gets is ranked, not word-counted** (`src/main/brain/rank.ts`). The pages "closest to this
   work" in the task's brief, on the Brain tab and in a bot's `related.md` were the top five by "does the title or
   summary contain this word", with every word worth the same and parts of words matching ("test" in "latest"). Now:
   - a word few pages hold counts for more than one most pages hold, but never for nothing (in a small brain the
     project's own terms are in most pages);
   - a word no title or heading of the brain holds ("still", "receive") counts for less than one of the brain's terms;
   - the title, summary and headings count apart from the body, and the body can never add as much as a title; a long
     page gets no credit for its length;
   - whole words match by a rough stem (English, Dutch, German: `exports`, `exported`, `exporting`), three-letter
     words count (`VAT`, `SAP`) and so do two-letter names in capitals (`AX`);
   - a page is listed only when it holds one of the brain's own terms in its title, summary or a heading, or three
     different ones in its body, and scores at least a quarter of the best page. The everyday words of work items
     ("user", "need", "update") are not counted at all. A task that has nothing to do with the brain gets no list.
   A page now carries its headings and its text (20,000 characters at most) for this, kept in the same per-file cache.
   The reading list's match of a long read to a work item uses the same ranking, so which long read it names for an
   item can change.
2. **The brief is smaller** (`contextSection` in `src/main/brain/context.ts`). Beside a list of related pages,
   `task.md` gets the first 40 lines of the index, not 150: the agent reads this section once and then carries it on
   every turn of the task. Without a list it is 150 as before. The section now says to start from the listed pages and
   to read a page when the work touches it.
3. **The start prompt no longer says "read the brain before starting"** (`claudeContext` in `src/shared/naming.ts`).
   It said to read `index.md` and the pages it points to before any work or answer. It now says what the brain is, that
   the brief lists the closest pages, not to read it up front, and to use it when the work or a question touches it.
4. **A brain agent** (`src/shared/brainAgent.ts`, `src/main/brain/taskAgent.ts`). A task's Claude Code and OpenCode
   tabs get a helper that answers a question from the brain in a conversation of its own and gives back a short answer
   with file paths, so the pages it reads never fill the conversation the task is done in. It only reads (Read, Glob,
   Grep on Claude Code; edit, bash and web denied on OpenCode).
   - Claude Code: a plugin folder per brain under `<userData>/claude/brain-agents/<brain id>/`, passed with
     `--plugin-dir`; the agent is `shellie:brain` and runs on the brain's own model. A folder, not `--agents` JSON:
     Windows PowerShell 5.1 drops the quotes of JSON passed to a native command, and `--agents` takes a file only in a
     headless run.
   - OpenCode: an `agent.brain` entry (a subagent) in the config Shellie already gives the tab
     (`opencodeConfigContent`), on the brain's OpenCode model when the brain runs on OpenCode. A `brain` agent of the
     developer's own is left alone.
   - Only for a brain that gives tasks read access, as the folder itself. The prompt names the agent only when the tab
     has it.
   - Only when the installed Claude Code knows the flag: Shellie reads `claude --help` once, five seconds after it
     starts, and passes `--plugin-dir` only after that said yes. A tab started with a repo's own Claude command gets
     no agent (what that command runs is not known).
5. **A question on the Brain tab is given the index** (`src/main/brain/askGiven.ts`). Every question started by
   reading `index.md`. Shellie now puts it in the prompt of a conversation's first question and tells the agent to
   read the pages it needs in one step. Follow-ups are not given it again. The index sits between two lines with a
   mark made for that run, so a line in it cannot end the block.
6. **Brain jobs have six tools, not Claude Code's whole set** (`JOB_TOOLS` in `src/main/brain/jobs.ts`:
   Read, Glob, Grep, Write, Edit, Bash). Every tool a run has is described to the model on each request.
7. **How much a task's agent used the brain is counted** (`src/main/brain/taskUse.ts`, `src/shared/brainUse.ts`):
   from the task's Claude Code transcripts, the brain files it read itself, the searches in the brain's folder, the
   questions to the brain agent, and the characters that came back from those.
   - At Finish, as the anonymous event `task.brain.use` (counts only; `docs/telemetry.md`).
   - On the task's Brain tab, one line in the foot with a `?` that says what it counts and leaves out; nothing for a
     task without a Claude Code session.
   The transcript is streamed and only the lines that can matter are parsed (a long one passes 100 MB).

No brain template changed: no skills version bump.

## Measured (real agents, the 21-page sample brain of the ontology work, this Mac, 2026-12-16)

- **Ranking**, five made-up work items read by hand: each got the pages a person would pick (the VAT decision for a
  VAT task, the blocked-flag decision for "blocked customers still receive orders", the ship-to decision for a
  ship-to story written with acceptance criteria), and "Update the README and bump the npm dependencies" got none.
  Three rounds of tuning came from reading these lists (three-letter words, stems that agree, terms over incidental
  words, title apart from body).
- **Ask** (Sonnet, one question, run several times): before, 4 round trips to the model (index; a page and a search;
  a page and a search; the answer), 13 to 15 s, $0.07 to $0.09. With the index given: 2 round trips (five reads in
  one step; the answer), 12 s, $0.09. The answers were equally good.
  - Also tried and **not built**: giving the question its closest pages in full. With two to four pages it cost
    $0.11 to $0.13 for no better and no faster answer. Told to answer from what it was given it took one round trip
    and 9 s, and missed the main open point because the page that held it was not among the given ones.
  - Most of an answer's time is writing it (about 1,600 tokens), not reading.
- **Brain jobs**: the first request of a run is 26,747 tokens with the full toolset and 10,266 with the six tools
  (16,481 less on every request of every job; a job makes 6 to 15). A real `/lint` on the sample brain ran to the end
  with the six tools (7 git commands, 3 reads, 2 writes, 1 edit).
- **The brain agent, Claude Code**: a session started the way a task tab starts (the plugin folder, `--add-dir`, the
  start prompt, the brief in `.shellie/task.md`) and asked "where does the VAT number live in AX, and is anything
  about its mapping to SAP still undecided?" read `task.md`, asked `shellie:brain`, and answered from its report with
  the paths. The helper ran on the brain's model (Sonnet) while the session ran on Haiku, read five brain files, and
  none of them entered the session's conversation. The count for that transcript: 1 question, 0 files read itself.
- **The brain agent, OpenCode 1.19.3** (`opencode/big-pickle`): with the config entry, the session called the
  `brain` subagent through its task tool and answered from its report.
- **Starting interactively**: `claude --plugin-dir <folder>` starts without a question. The "Adding a new directory …
  Yes, add it" question a tab can show comes from `--add-dir` of a brain folder Claude Code has not worked in, as
  before this change.

## Review

One review of the whole branch by a fresh agent before the merge. It found no way for a tab to fail on a current
Claude Code or OpenCode, and these, all fixed in one wave: no check for a Claude Code without `--plugin-dir`;
everyday words and two-letter capitals ("AS A USER I WANT TO") giving unrelated tasks a list (and so a cut index);
the ranking redoing its page scan per word and per page (1.4 s for a thousand pages and 900 words); the counter
missing Windows paths written with another case or with forward slashes, and counting a relative search path; a
fixed tag around the index in a question. Left as gaps: the OpenCode points and the stems, below.

## Verified

- `npm test`: 9,042 passed, 40 skipped, none failed (626 files). `npm run typecheck` and `npm run lint` clean.
- New tests: the ranking (`rank.test.ts`), the brief, the start prompt, the agent's text and its plugin files, the
  OpenCode config entry, the tab start with and without the agent, what a question is given, the job flags, the
  transcript counter, the Finish event, the IPC call and the Brain tab's line.

## Not verified

- **The running app**: no task was made in the app, so the tab start with `--plugin-dir`, the brief in a real
  worktree and the Brain tab's line were not seen there. The pieces were run for real one level down (the same flags,
  prompt, plugin folder and brief, by hand).
- **Windows**: unit tests only. The plugin folder is a plain path, passed like `--add-dir` and `--settings`.
- **Whether tasks go better.** The count exists to find out; nothing here shows it yet.
- A real capture, sync, pictures, write or ontology job with the six tools (only lint ran). None of the skills names
  another tool; a skill that reached for one (a web fetch, a subagent) would now be told it has none.
- Stop, a failing run and the daily cap with the given index.

## Known gaps

- A Claude Code tab started in the first seconds after Shellie starts, or while `claude --help` could not be read,
  gets no brain agent; its later tabs do.
- On OpenCode the prompt names the `brain` agent whenever the brain can be read, also when the developer's own
  config kept Shellie's entry out. A `brain` agent in the developer's `opencode.json` (not the environment variable)
  is merged with Shellie's. The helper there is denied edits, commands and the web, but keeps the developer's MCP
  tools.
- The count reads Claude Code sessions only: not OpenCode, not Copilot. On the Brain tab it is read when the tab
  opens and not kept up to date while it shows.
- A question to the brain agent that Claude Code runs in the background counts, but the characters of its answer do
  not (the answer arrives later, not as that call's result). Seen in the headless check.
- The helper's own cost is the task's, as its session's is. Nothing shows it apart.
- Stems are rough and for three languages (`customer` and `custom` are one word, `used` and `user` are not); a
  compound word (`klantnummer`) matches only itself. A heading's words count as heading and as text.
- The count waits at most 4 seconds at Finish; a task whose sessions take longer to read sends no event. A read
  that failed still counts as a read.
- The brain's own skills (`/capture`, `/sync` and the rest) load into a task's Claude Code tab because the brain's
  folder is added to it. Found here, there before, not changed.
- Dreams and the pull request description agent still get no list of pages.
