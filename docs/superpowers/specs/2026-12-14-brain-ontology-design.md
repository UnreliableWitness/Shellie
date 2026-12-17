# Ontologies in the brain: design

Date: 2026-12-14. Status: approved by the owner, 2026-12-14 (design and mock).

## Intent

A brain's structure is implicit. Pages link to each other, but nothing says what kind of thing a page or a fact is,
or what a link means, so the agent guesses the structure again on every capture and every answer.

A sample brain (six made-up sources, the real `/capture`, one session per source, 21 pages) showed where the guesses
drift. Page types did not drift: every session used the file-name types of `SCHEMA.md`. The small facts inside pages
did: requirements, risks, actions and open questions are bullets under headings each session invented ("Raised",
"Requests", "Open", "Open points", "Requested, not agreed"), and every link is untyped ("Related").

An ontology is a small, explicit, shared description of the kinds of things a brain holds and how they relate. The
agent follows it when it writes and uses it when it answers; Shellie checks the brain against it. The markdown stays
the source of truth.

## Goals

- An ontology is plain YAML in the brain folder, so it syncs with the brain and colleagues share it.
- It is **generic**: Shellie knows types, records, relations and rules, never what any of them means. Every domain
  word lives in a module file.
- A module can type pages and also the facts inside a page (records), so questions like "which risks have no
  owner?" have an exact answer without splitting the brain into tiny pages.
- A `core` module ships with Shellie and describes what brains already contain.
- A brain gets its own module without anyone writing YAML: Shellie proposes one from the brain's pages, by itself,
  a person reviews and accepts it, and Shellie then tags the existing pages (owner, 2026-12-14: Shellie works the
  ontology out itself, starts the proposal by itself, and this ships together with the format and the validator).
- The feature is **visual first** (owner, 2026-12-14: "absolutely very visual"): a person sees the brain's
  ontology as a map, not as YAML or a list of findings.
- Nothing of a proposal is written to the pages or to `ontology/` before a person accepts it.
- Shellie validates the brain against its modules and reports what does not fit. Report only.
- An existing brain that receives `core` shows no new findings and needs no change to its pages.

## Non-goals (later projects, in this order)

1. Queries over the typed brain (a local graph, never committed).
2. A screen to edit an accepted module item by item. Until then it is changed by a new proposal or as a file.
3. A module for `sources/azure/` (the Azure files are sources, not pages; typing them is its own design).
4. A shared module library across brains, and with it import lists and version ranges.
5. Running the validator as a GitHub Action. The validator is a pure module so this stays cheap.
6. `reads/` (long reads and letters) are outside the ontology.

## Anti-goals

- A domain word (mapping, field, risk) anywhere in Shellie's code. Only module files name types.
- Restructuring an existing brain, or a flood of findings on one, because Shellie was updated.
- `/tidy` editing pages by itself to satisfy the ontology.
- A page per small fact.

## Constraints found in the code

- Every wiki page has front matter (`title`, `summary`, `sources`, `last_updated`, `confidence`, `verified`), parsed
  in `src/main/brain/pages.ts` with the `yaml` package. `zod` is a dependency.
- `SCHEMA.md` and the skills are managed templates (`src/main/brain/templates.ts`, `TEMPLATES_VERSION` 17), offered
  per brain through "Update skills" and merged between colleagues so they never go backwards (`isSkillsPath`,
  `skillsWinner` in `share/merge.ts`). Every skill starts by reading `SCHEMA.md`.
- Page types exist as file-name prefixes (`account`, `scope-*`, `subject-*`, `decision-*`, `meeting-*`,
  `component-*`, `lesson-*`, `glossary`, `digests/*`). The book, the index, `/settle` and several checks rely on the
  prefixes. They stay.
- `SCHEMA.md` says people are named by role, never by name. It stays: there is no `person` type.
- `check.ts` computes exact findings (`broken-link`, `stale`, `frontmatter`, `uncaptured`, `picture`) for the Health
  card; `TIDY_KINDS` are the ones `/tidy` repairs by itself.
- Links are ordinary markdown links with paths; pages are addressed by their path from the brain folder.
- A path without a merge rule takes the server's version on a clash.
- Skills run on Claude Code and on OpenCode.

## Approaches

What can a module type?

- **A. Pages only; a small fact becomes its own page.** One rule for everything, but a meeting with five actions and
  three risks becomes nine files, the index, book and reading views fill with one-line pages, and existing brains
  must be restructured.
- **B. Pages, and records inside a page.** A type is either a page or a record. A record lives in a list in its
  page's front matter; the body keeps the readable text. Pages keep their size; the validator checks records as it
  checks pages. Cost: a record is written twice on its page (list and text) and the agent keeps them in step.
- **C. Pages only; small facts stay free text.** Smallest change, but a module can say nothing about facts below
  page level, which is where the sample showed the drift.

The owner picked **B** (2026-12-14).

## Design

### Files

- `ontology/core.yaml`: the core module. A managed template: shipped with Shellie, updated with "Update skills",
  merged like the skills (added to `isSkillsPath`). Nobody edits it in a brain.
- `ontology/<name>.yaml`: a module of this brain. Written by Shellie from an accepted proposal, or by a person. Never touched by a
  template update. Every `.yaml` file directly in `ontology/` is in use; there is no import list (Claude's call:
  an import list is only useful once modules come from outside the brain, non-goal 4).
- Each module has `module` (its name, equal to the file name) and `version` (a whole number, raised by whoever
  changes it; informational for now).

### A module

```yaml
module: example
version: 1

types:
  meeting:
    kind: page
    description: Decisions, actions and open questions from one meeting.
    file: meeting-*             # which wiki pages have this type without saying so
  finding:
    kind: record
    description: Something an audit found.
    list: findings              # the front matter key holding the records
    in: [meeting, subject]      # page types that may hold it; absent means any page
    fields:
      text: { required: true }
      severity: { values: [low, high] }
    required: [foundIn]

relations:
  decidedIn: { from: [decision], to: [meeting], cardinality: one }
  foundIn:   { from: [finding], to: [component], cardinality: one }
```

- `file` is a pattern on the page's path under `wiki/` without `.md`, where `*` stands for any run of characters
  except `/`: `meeting-*`, `account` (that one page), `digests/*`. A page type without `file` is only had by saying
  `type:`.

- `kind` is `page` or `record`.
- `fields` are plain values of a type: `required`, and optionally `values` (the allowed ones). Front matter keys
  Shellie already owns (`title`, `summary`, `sources`, `last_updated`, `confidence`, `verified`) are not declared.
- A relation has `from` and `to` and a `cardinality` (`one` or `many`, default `many`). `from` and `to` are a list
  of types, or one of the words `page`, `record` or `any`, which include the types of every module (so a brain's
  own record type can use core's `ownedBy` without core knowing it). `to` may also be `text`: a free value such as
  a role.
- `required` on a type lists the fields and relations every instance must have.
- `incoming` on a type lists relations of which every instance must be the target at least once
  (`incoming: [maps]` on a type says: each of these must be mapped by something). This is the generic form of a
  coverage check.
- A type or relation name is defined in exactly one module. A module may use the types of another module in `from`,
  `to` and `in`. Two modules defining the same name is a finding.

### On a page

```
---
title: Steering committee, 20 October 2026
summary: …
sources: [sources/2026-10-20-steerco.md]
last_updated: 2026-10-20
confidence: medium
type: meeting
risks:
  - id: go-live-slips
    text: The go-live date may slip
    ownedBy: programme manager
    status: open
---
```

- **A page's type** is its `type:` field, else the type whose `file` pattern its path matches (the longest
  pattern wins), else none. So today's pages already have their core type and nothing is back-filled.
- **A relation to a page** is written as the page's path from the brain folder (`wiki/meeting-2026-10-20-steerco.md`),
  one value for `one`, a list for `many`.
- **A record** is an item of its type's list. It may have an `id` (lower case, hyphens, unique on its page), needed
  only when something points at it. **A relation to a record** is `<page path>#<id>`.
- The body still says in prose what the records say, so the page reads as before. The front matter is not shown to
  readers today and that does not change.

### The core module

`ontology/core.yaml`, version 1. It describes what brains already hold and requires nothing, so an existing brain is
valid as it is.

- Page types, each with its `file` pattern and the description `SCHEMA.md` has today: `account`, `subject`, `scope`,
  `component`, `decision`, `meeting`, `lesson`, `glossary`, `digest`.
- Record types, any page may hold them: `action` (`text`, `status`: open, done), `risk` (`text`, `status`: open,
  closed), `question` (`text`, `status`: open, answered), `request` (`text`, `status`: asked, agreed, declined). A
  `request` covers what sources call a requirement, a feature request, a change request or a wish.
- Relations, all optional: `decidedIn` (decision → meeting, one), `about` (`any` → `page`, many),
  `supersedes` (decision → decision, many), `raisedBy` and `ownedBy` (`record` → text, one; a role, as `SCHEMA.md`
  requires).

`SCHEMA.md`'s "Page types" section keeps the file-naming rule and points to `ontology/core.yaml` for the list, so
the descriptions live in one place.

### What the skills do

`SCHEMA.md` gets an "Ontology" section, and the skills that write pages follow it:

- Read every `ontology/*.yaml` before writing.
- Give a new page a `type:` when its file name does not already say it. Write relations and records exactly as the
  modules declare them; keep a record's list entry and the page's text in step.
- Never invent a type, a relation, a field or a value. A fact that fits no type stays plain text, and the takeaways
  say so. A required value the source does not give is left out, never guessed; Shellie reports the gap.
- A job never edits a file under `ontology/`. This is a rule in words for a brain's own modules, because a person
  may ask the agent in the brain terminal to write or change one; `ontology/core.yaml` is
  also denied in `.claude/settings.json` and the OpenCode permissions, like the other files nobody edits.
- `/ask` reads the modules and uses front matter (types, relations, records) to answer questions about structure,
  with Grep over `wiki/`.
- `/tidy` does not act on ontology findings.

`/ontology` (with `propose` and `apply`) is a new skill beside the others, for Claude Code and OpenCode.

Templates go to version 18.

### Validation

A pure module (`src/main/brain/ontology.ts`: parse modules with Zod, resolve a page's type, validate) called from
`checkBrain`. `WikiPage` gains the page's raw front matter. Findings have the new kind `ontology` and are not in `TIDY_KINDS`. Report only: nothing is blocked.

On the Health card they get their own section, "Doesn't fit the ontology · N", apart from "Needs you" so they never
crowd out a contradiction. One row per page (or module file) with its findings in plain words under it; a click
opens the page. No other button in this step (Claude's call).

| Found | Reported on |
|---|---|
| A module that is not valid YAML or not a valid module; a name defined twice; a relation or `in` naming an unknown type | the module file |
| `type:` naming no declared type | the page |
| A missing required field or relation | the page (the record's id or position named) |
| A field value outside `values` | the page |
| A relation whose target does not exist, is of a type the relation does not allow, or is given twice for `one` | the page |
| A relation or record list on a page whose type may not carry it | the page |
| A record id used twice on a page | the page |
| An instance of a type with `incoming` that nothing points at | the page |

A page without any type is not a finding, but a record list or relation it carries that is restricted to
certain types is (only a brain's own module can cause this; core restricts nothing). A front matter key no module declares is ignored (pages may carry other
keys). A module file that is invalid switches off the checks that depend on it and is itself reported; the other
modules still apply.

### Shellie proposes the brain's own module

**When.** By itself, as a brain job, when all of these hold: the brain has at least 20 wiki pages, it has no module
of its own and no proposal waiting, the brain option "Propose an ontology" is on (default on, with the other
switches), and on a shared brain this is the keeper's machine. It runs through the job runner like every job: one at
a time, under the daily token cap, its cost on the brain. After a module exists, a proposal of additions is made
when 15 pages were created or changed by jobs since the last proposal; when it finds nothing to add, nothing is
shown. A proposal a person dismissed is not made again until another 15 pages changed. (The numbers are Claude's
calls.)

**Propose.** A new skill, `/ontology propose`, reads the modules in `ontology/`, then the pages in batches, and
writes `brain/ontology-proposal.json`: candidate types (page or record), fields and relations that are not already
declared, each with a plain description, how many it found, up to three examples (page and the text), and for a
candidate that looks like an existing type, which one. It follows the handoff's rules: only what recurs; a dozen
solid types beat fifty fuzzy ones; when the module has `questions`, only what those questions need. It writes
nothing else.

**Review.** A waiting proposal is reviewed on the Ontology tab's map (below). Each candidate shows what it is, the
count, the examples, and a choice: keep, drop, or "same as" another type. Below them, optional "Questions this brain should answer"; with questions changed, **Propose again**
runs the skill again with them. **Accept** needs at least one kept candidate; **Dismiss** removes the proposal. The
Brain's navigation marks a waiting proposal the way it marks conflicts to settle.

**Accept.** Shellie (no agent) writes or extends `ontology/<brain name as a slug>.yaml` from the kept candidates,
with the questions as a `questions:` list in the module, validates it, removes the proposal file and commits. One
own module per brain; splitting it is something a person does in the files.

**Back-fill.** After an accept, Shellie queues `/ontology apply` jobs, each with a JSON list of page paths (as
`/pictures` gets its list), until every page was offered once. The skill writes `type:`, relations and records
into those pages' front matter for what the pages already say, changes no prose, and for a page it is unsure about
changes nothing and names it with the reason. Shellie keeps those in `brain/ontology.json` (its own record: what
was proposed when, which pages were offered, which were unsure) and lists them in the Health section. Each batch
is one commit, so an accept and its back-fill can be taken back like a tidy.

**Sharing.** The proposal file, the module and `brain/ontology.json` sync like any brain file (the server's version
on a clash); any member may review and accept.

### The Ontology tab

Mock (design canvas "Shellie brain ontology"): https://claude.ai/artifact/S1Vgthnr3N9NNUf6hFx8Wf, snapshot in
`design/mockups/brain-ontology/` (approved 2026-12-14). Build the approved mock, not a reinterpretation.

The Brain gets an **Ontology** tab. It reuses the System map's look and parts as far as they go (owner,
2026-12-14): the same cards with an icon, flowing dashed arrows whose name shows when lit, frames with a label, the
legend line, the details bar under the map with its buttons, the trail in the header and "look inside".

- Three frames: page kinds of core, record kinds of core ("facts inside pages"), and the brain's own module. A
  kind is a card with an icon in its family's colour, its name, how many the brain holds ("8 pages", "23 on 3
  pages") and, in amber, how many are missing something.
- A relation is an arrow between two cards. Selecting a card lights its arrows and shows their names.
- The details bar for the selected kind: what it is, core or the brain's own and the module file, its relations,
  and what is missing. **Look inside** (or a second click) shows the pages that hold that kind as cards, each with
  its count and what is missing; a page card has **Open in the brain**.
- The module's `questions` are a row of buttons at the top of the map. Choosing one lights the kinds and relations
  it runs over, fades the rest, and shows its answer beside the row. Only questions Shellie can answer exactly
  from the validator's data are shown (a required relation or field that is absent, an `incoming` nobody
  satisfies); the wording is the person's, the rule behind it is recorded with the question in the module.
- A waiting proposal is drawn on the same map: its candidates as dashed cards in the third frame, Dismiss and
  Accept in the header, and Keep, Drop or "Same as" in the details bar with what Shellie found. A dropped
  candidate fades with its arrows. This replaces the separate Settle-style list described above.

No AI runs to draw the map: it is the modules plus the validator's result.

### Sharing

`ontology/core.yaml` merges like the skills. A brain's own module has no rule and takes the server's version on a
clash (Claude's call: modules change rarely and by few people). Page front matter merges with its page as today.

## Left to the builder

- The exact Zod schema and wording of findings (`findingWords.ts`), within the table above.
- How the skills' steps are worded, and which of them need more than the `SCHEMA.md` section.
- Caching of parsed modules (the file cache is there).
- Tests: the validator on fixtures for each row of the table; an existing-style brain with `core` gives no findings.

## How it is checked

- Unit tests as above.
- The sample brain (`/private/tmp/claude-501/s/722853768174/scratchpad/brain`, a git folder made from the real
  templates and six real captures; if it is gone, any scaffolded brain with a few captured sources does), with
  `core` and one project module the builder writes by hand for it: the validator's report read by a person.
- On the sample brain in the running app: the proposal arriving by itself, the review view, an accept, the
  back-fill commits and the unsure list, with the real agent.
- One real `/capture` on that brain with the new templates, to see the agent write a type, relations and records, and
  one real `/ask` of a structural question.

## Known limits

- Whether a record's list entry and the page's text say the same is not checked by Shellie; only the agent keeps
  them in step.
- A proposal is the agent's reading of the pages: its counts are what it found, not an exact count, and the view
  says so.
- A change to an accepted module beyond additions (renaming or removing a type) is done in the file; pages already
  tagged with a removed type then show as findings.
