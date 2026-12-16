# The ontology for working agents

Date: 2026-12-15. Spec: `docs/superpowers/specs/2026-12-15-brain-ontology-for-agents-design.md`. Plan:
`docs/superpowers/plans/2026-12-15-brain-ontology-for-agents.md`. Follows `2026-12-14-brain-ontology.md`.

## What it is

The ontology reached only the brain's own skills. A task's agent and the bots, the agents that do the project's
work, now get it too:

- They are told the pages carry kinds and named connections, and where the modules are.
- They get a short list made by code, not by an agent: the brain pages closest to their work and what is connected
  to them (decisions about a component, a decision that replaced another, records such as risks and open questions).

No brain template changed: no skills version bump, no change to the schema or the core module. No screen changed;
the task setup's brain step says `context from <brain>, 3 related pages` when it found some.

## How it works

**The graph.** `validateOntology` (`src/main/brain/ontology/validate.ts`) already resolved every connection. It now
also returns `nodes` (every page and record by address) and `edges` (`{ relation, from, to }`, only for values that
passed the relation's own check; never for a relation to free text). An edge can therefore not disagree with Health.

**The starting pages.** Found by words with `taskWords` and `relevantPages`, the rule of the task's Brain tab: the top
five pages whose title or summary hold the work's words.

- Task: the first 200 lines of `task.md` without its Context section (`taskWordsText`, which `brain:relevant` now
  uses too, so the brief and the Brain tab name the same pages).
- Work item bots (Triage, your own bots, the Brain keeper): the item's title and the item text.
- Pull request reviewer: the pull request's title and description, and its linked work items' titles when it reads
  work items.
- CI fixer: the pipeline's name and the failed steps with their issues.

**The list** (`src/main/brain/ontology/related.ts`). `relatedText` is pure: for each starting page its line (path,
kind, title, summary), its records, its connections out and in, and under a connected page one `also:` line with that
page's other connections. That last line is what shows a replaced decision; the code never knows what a relation
means and prints its name. Limits are in `RELATED_LIMITS` (records and connections per page, values per record,
lengths, 80 lines in all); whatever a limit cuts is counted on a line of its own, and every starting page keeps its
line. `relatedFor(brainDir, texts, prefix)` loads the modules and pages and never throws: any error is logged and
gives no list.

**A task.** `appendBrainContext` (`src/main/brain/context.ts`) puts the text inside the `## Context:` section of
`.shellie/task.md`, after the opening paragraph and before the index (which then gets a `### Index` heading), so
`withoutContext` still removes all of it. The list is given 5 seconds; without it the brief is what it was.

**A bot.** `placeBrain` (`src/main/bots/brainFolder.ts`) replaces the three copies of "copy `index.md` and `wiki/`":
it also copies `ontology/*.yaml` and writes `brain/related.md`. `brainReading` writes the prompt's line about the
brain and names only the files that are there. A report that cites `related.md` as a brain page is treated as one
citing a page that does not exist.

**Brain text is data.** Everything printed from the brain (titles, summaries, record keys, ids, values, type and
relation names, addresses) is made one line and cut, so a page or a module cannot put a heading or a free line into
an agent's brief.

## Verified

- `npm test`: 9,406 passed, 40 skipped, none failed (618 files). `npm run typecheck` and `npm run lint` clean.
- The list was made for real on the 21-page sample brain of the ontology work (its own module accepted, pages
  tagged), for two made-up work items, and read: five starting pages, their records, the decisions and meetings
  connected to them, about 2,000 tokens. Reading it led to three changes in the fix wave: a page's own records left
  out of the `also:` lines, a record's connections printed as `key → page` and not as quoted text, and the intro
  naming the form a path has in the front matter.
- Every task had its own review; a whole-branch review on the most capable model found one critical point (a record
  id, a key, a type or relation name with a newline printed real headings into the brief; confirmed with a hostile
  brain) and four important ones. One fix wave, then a re-review: all addressed.
- A hostile test pins the one-line rule: an id, a key, a type name, a relation name and a record address holding
  `\n\n## Heading` leave no line that starts with `#` beyond the text's own two headings.

## Not verified

- A real task in the running app: the eight-line caller in the task setup (`brainContext` in `handlers.ts`) is
  covered by reading and by the tests of `appendBrainContext` on real folders, not by a task made in the app. The
  seeded test app has no Azure DevOps connection, which a task needs before it gets a brief.
- A real bot run with a real agent, on Claude Code or OpenCode.
- Windows.
- Whether agents do better work with the list. Nothing here measures it; that needs real tasks over time.
- How long the list takes on a large brain with a cold cache (bounded at 5 seconds in a task's setup; not bounded in
  a bot's preparation, which already copies the whole wiki).

## Known gaps

- **Starting pages are found by words.** A work item that names nothing the brain's titles and summaries hold gets no
  list, or a loosely related one. A link from a page to a repository, so a task starts from its repository's page,
  was considered and left out: nothing in a brain would fill it today and it changes every brain's core module.
- **Only as good as the tagging.** A brain with few connections gives a list of plain page lines. The list says that
  a missing connection does not mean there is none.
- **No query tool.** An agent that needs more than the list searches the front matter itself; the brief says how.
- A connection to one record of a starting page (not to the page) is not listed.
- The task prefix is the brain's path and a `/`, so on Windows the list's paths mix `\` and `/`. They open.
- A brain with no module gets a prompt line that still says "what is connected to them" for a list of page lines.
- Dreams and the pull request description agent do not get the list.
- Work item bots take their words from the item as it is written for the agent, so its field labels ("state",
  "description") count as words too and can pull in a loosely related page. The reviewer and the fixer take theirs
  from the data only.
- A brain whose path holds a run of several spaces prints with one space in the list's paths.
- A relation key whose list mixes page paths and free text prints only the pages.
- The Brain tab now shows an empty summary, not "(no summary)", for a page whose `summary:` is blank (one rule for
  a page's summary, shared with the list). `index.md` is unchanged.
