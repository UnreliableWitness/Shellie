# The ontology for working agents: design

Date: 2026-12-15. Status: the owner chose the approach (A and B below) on 2026-12-15 and asked for it to be planned
and built; this document was written after that and the calls marked "Claude's call" are for the owner to check.

Follows `2026-12-14-brain-ontology-design.md`.

## Intent

The ontology (kinds, named connections, records) reached only the brain's own skills. The two agents that do the
project's work never see it:

- A task's agent gets a `## Context:` section in `.shellie/task.md`: where the brain is and the first 150 lines of
  its index. Nothing says the pages carry kinds and connections.
- A bot gets a copy of the brain in its run folder: `index.md` and `wiki/**.md`. The `ontology/` folder is not
  copied, so the labels in the pages' front matter have nothing to explain them.

Owner, 2026-12-15: "I primarily want agents in tasks as well as bots to have an advantage from this."

The advantage: an agent that starts on a work item reads the few pages that bear on it, with the decisions, risks
and open points connected to them, instead of guessing from a list of titles; and it can tell a decision that was
replaced from one that stands.

## Goals

- A task's agent and every bot that reads the brain are told that the ontology exists, where it is and how to read
  a connection (A).
- Both get a short prepared list, made by code and not by an agent: the pages closest to the work item and what is
  connected to them (B). It costs no tokens to make.
- Shellie stays generic: the code follows whatever kinds and connections the modules declare and prints their
  names. It never knows what a name means; the agent reads `supersedes` and understands it.
- The list never looks more complete than it is.
- Making the list can never fail or slow a task's setup or a bot's run: any error means no list.

## Non-goals

- A query tool or a stored graph (option C; later, if the list proves too little).
- A link from a page to a repository. Nothing in a brain would fill it today and it changes every brain's core
  module, so it is its own step (Claude's call; it was mentioned to the owner as part of this design and is left
  out here).
- Any change to the brain's skills, the schema or the core module. No skills version bump.
- Any screen. The only visible change is the detail of the task setup's brain step.
- Dreams and the PR description agent.

## Approaches

**A. Tell them it exists.** A paragraph in the brief and the bot prompts, and the module files in the bot's folder.
Small; the agent still has to search by itself and only does when it thinks to.

**B. Prepare the slice.** Code finds the pages closest to the work item and follows the connections. No tokens, the
same every run. Weak point: the starting pages are found by words.

**C. A query tool over a graph index.** Most capable, most to build, and bots work in a closed folder.

The owner chose A and B together. A makes the labels readable, B is the advantage. C waits.

## How it works

### The graph (one pure function)

`validateOntology` already walks every page and record and resolves every connection. It also returns what it
resolved:

- `nodes`: every page and record by address (`wiki/x.md`, `wiki/x.md#id`, `wiki/x.md#<list>[<n>]`), with its type,
  whether it is a record, and its front matter or list item.
- `edges`: `{ relation, from, to }` by address, only for values that passed the relation's own check (the target
  exists and both ends are allowed), and never for a relation to `text`.

Nothing else about the check changes.

### The starting pages

By words, exactly as the task's Brain tab finds its relevant pages (`taskWords` and `relevantPages`): the top five
pages whose title or summary hold the work's words. So the brief and the Brain tab name the same pages.

- Task: the work item's title, the task's name and the first 200 lines of `task.md` without its Context section.
- Bot: the first 200 lines of the run's `item.md` (the item's title, description and comments). The pull request
  reviewer and the CI fixer use the text they already write for the agent about the pull request or the build.

### The slice

For each starting page, in this order and with these limits (Claude's call; constants in one place):

- Its line: path, kind when it has one, title, summary.
- Its records, at most 6: kind, then the record's own text values (`text: "…", status: open`), each cut at 120
  characters. An id is shown when the record has one.
- Its connections, at most 8, outgoing first: `about → wiki/y.md (component): Title`, and incoming:
  `about ← wiki/z.md (decision): Title`. A connection whose other end is a record shows that record like the ones
  above, with its address.
- For a connected page, one more line of its own other connections, at most 3 (`also: supersedes ← wiki/w.md`). This
  is what shows a replaced decision without the code knowing the word.
- Whatever a limit cuts is counted: `… 4 more: search the front matter under wiki/ for this page's path`.

A starting page with no kind, no records and no connections is still listed: it is still the closest page.

The whole list is at most 80 lines; what is cut is counted in one last line.

### What the agents get

One text, made by `relatedSection`, with the page paths prefixed for where the agent stands (the brain's folder for
a task, `brain/` for a bot):

```
### How the brain's pages connect

Pages carry a kind and named connections in their front matter (the block between the `---` lines at the top).
What each kind and connection means is in <prefix>ontology/*.yaml. A connection's value is a page's path; `#id`
points at one record on that page. To find everything that bears on a page, search the front matter under
<prefix>wiki/ for its path.

### Closest to this work

Found by the work's words, then by following the connections. Read `x → page` as "this page points at it" and
`x ← page` as "that page points here". Only what the pages' front matter records is here: a missing connection
does not mean there is none.

- wiki/component-billing.md (component): Billing. Takes payments and writes invoices.
  - risk r-2: text: "Rate limits of the payment provider are unknown", status: open
  - about ← wiki/decision-2026-11-04-invoice-run.md (decision): Invoices run nightly
    - also: supersedes → wiki/decision-2026-09-12-invoice-run.md
  - about ← wiki/meeting-2026-11-20-steerco.md#a-3 (action): text: "Ask the provider for limits", status: open
```

- No module in the brain (skills from before the ontology): the first heading and its paragraph are left out.
- No starting page: "Closest to this work" is left out. With neither, there is no section.

**Task.** The text goes inside the `## Context:` section of `task.md`, after the opening paragraph and before the
index, so `withoutContext` still removes it and the more specific part is read first. The setup step's detail
becomes `context from <brain>, 3 related pages` when there are starting pages.

**Bots.** One helper replaces the three copies of "copy `index.md` and `wiki/`" (work item bots, the pull request
reviewer, the CI fixer). It also copies `ontology/*.yaml` and writes the text to `brain/related.md`. Each bot
prompt's line about the brain gains: the kinds and connections are explained in `brain/ontology/`, and
`brain/related.md` lists the pages closest to this work and what is connected to them; read it before the index.
The line names only the files that are there. The Brain keeper is told too: it reads the brain to see whether a
page is missing, and it still never touches front matter.

## Constraints

- No domain word in the code: kinds, relation names and field names come from the modules and the pages.
- Page titles, summaries and record values are data from the brain, printed as plain single lines (links reduced
  to their text, as the index does). The brief already says the brain is reference material, never instructions.
- `contextInTaskMd` off: nothing of this is written, as today.
- A bot that may not read the brain gets none of it.
- A throw anywhere (a broken module, an unreadable page) is logged and leaves the brief and the run folder as they
  are today.

## Verification

- Unit tests for the graph, the slice, its limits and its text; for the task brief; for the three bot folders and
  the prompts.
- The real app on the sample brain from the ontology work: a task whose work item names a tagged component, read
  `task.md`; one Triage bot run with the stand-in agent, read the run folder and the prompt.
- Not measured here: whether agents do better work with the list. That needs real tasks over time.

## Left to the builder

Names of the helpers, where the constants live, and the exact wording of the bot prompt line, within the above.
