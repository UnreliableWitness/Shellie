# The ontology as text

Date: 2026-12-16. Follows `2026-12-14-brain-ontology-design.md` (PR #525) and replaces its tab.
Mocks: `design/mockups/brain-ontology-text/Main.dc.html` and `Reason.dc.html`
(canvas https://claude.ai/artifact/TzLjGfEUfMn2vyntHMgmkS, plain page
https://claude.ai/artifact/Kc5HrtnxZPFbcEdvzZTQeD).

## Why

The owner, 2026-12-16: the Ontology page is not clear. It shows three sets (pages that are in every
brain, facts inside pages that hold nothing, and the brain's own) and it does not say how the
ontology process works. They want a simpler view, a text editor for the ontology, to reason about
what an ontology should be, and to define it in a fine-grained way.

What is wrong today, as read from the code and the tab:

- The three frames show where a definition is stored, not what a person needs to use it.
- A record kind ("fact inside a page") is a line in a list at the top of a page; an empty card does
  not say so.
- Propose, accept and tag only show while they run. The page never says where the brain is.
- The text that is the ontology (`ontology/*.yaml`) is not on the page.

## Goals

- One page that says what kinds this brain has, in words a person can read and change.
- A person defines a kind precisely: its fields, which are required, allowed values, its relations
  and how many, and the questions the brain should answer.
- The page always shows the process and where the brain is in it: Describe, Check, Tag.
- A person can think a change through with Shellie, with evidence from the pages, before it is in
  the text.

## Not goals

- A new ontology engine. Modules, the validator, the pass, accept, take back, the list for agents
  (`related.ts`) and the skills stay as they are unless a section below says otherwise.
- A map. The cards-and-arrows view goes (owner did not object to that call).
- Free prose read by an agent as the ontology. The owner chose a fixed set of sentence shapes read
  by code (2026-12-16).

## Must not happen

- A text that saves but means something else than it reads. A sentence Shellie does not know is
  refused with a hint, never guessed.
- A domain word in Shellie's code. Kind names live only in module files, fixtures and the core
  template (owner's rule of 2026-12-14).
- A hand edit that silently fails pages: before saving, the page says how many pages would stop
  fitting.

## Approaches considered

1. **Edit the real YAML** in the page. Exact, no translation, but the owner asked for a plainer
   form.
2. **Plain sentences in fixed shapes, read by code** (chosen). Instant, no tokens, the same text
   always gives the same rules; a sentence outside the shapes is refused with a hint. The person
   writes within the shapes.
3. **Free prose read by the agent.** Any wording, but every save costs tokens and time, the
   reading can differ between days, and each save needs a "Shellie understood this as" confirm.

Free reasoning keeps a place in approach 2 as "Think it through with Shellie" (step 3 below),
which writes the fixed sentences for the person.

## The design

### The file stays the source (my call)

`ontology/<brain>.yaml` stays the one source of truth; the sentences are a rendering of it and are
parsed back into it. Nothing new is stored. Why: agents, skills, sharing, merging, the guards and
the validator already work on the YAML; a second file would have to be kept in step. Cost: what the
YAML can say and the sentences cannot must not exist, so the two directions are tested as a round
trip (module → sentences → module is the same module; a module the renderer cannot say in full is
shown with a notice and edited as YAML, see "Show the file").

A pure module in `src/shared/` (no domain word, no I/O): `toSentences(module, ontology)` and
`fromSentences(text, moduleName, ontology)`, the second returning the module or a list of
`{ line, text, hint }`.

### The sentences

One block per kind, a blank line between blocks. Names of kinds, fields, lists and relations are
taken from the text as written; a relation's name in the file is its words in camel case
(`decided by` ↔ `decidedBy`; a leading "is" or "are" belongs to the sentence, not the name).

| Sentence | Means in the module |
| --- | --- |
| `A mapping is a page, in files named mapping-*.` | `types.mapping: { kind: page, file: mapping-* }` |
| `An action is a fact inside any page, in its actions list.` | `kind: record, list: actions` |
| `… inside meeting or decision pages, in its actions list.` | `in: [meeting, decision]` |
| (second line, free text) | `description` |
| `It must have a source and a target.` | fields, `required: true` |
| `It may have a note.` | field, not required |
| `It must have a status: draft, agreed or live.` / `It may have a status: …` | field with `values` |
| `It is decided by exactly one decision.` | relation, `cardinality: one`, in the kind's `required` |
| `It is decided by at most one decision.` | `cardinality: one`, not required |
| `It is part of one or more components.` | `cardinality: many`, required |
| `It is about any number of pages.` | `cardinality: many`, not required; `pages`, `facts`, `things` are the words page, record, any |
| `It is owned by at most one role (plain text).` | `to: text` |
| `At least one decision is about it.` | `incoming: [about]` |
| `Icon: cube.` | `icon` |
| `Question: Which mappings have no decision? Counts mappings that are not decided by anything.` | question with rule `{ type, missing }` |
| `Question: … Counts components that no decision is about.` | rule `{ type, incoming }` |

Rules that hold for every shape (my calls after the builder's read):

- **Names.** A name of several words in the text is camel case in the file, for kinds, fields,
  lists and relations alike (`field mapping` ↔ `fieldMapping`). In a list of names each carries its
  article ("a source, a target and a field mapping"), so the split is never a guess. A plural in a
  count or a question ("decisions", "policies") is made by rule (s, es, ies) and read back by
  matching the word against the known kind names, so no plural is stored.
- **A relation sentence has a subject.** Inside a kind's block the subject is "It". Outside a
  block the subject is written out, which is how a relation that starts at a built-in kind or at a
  word is said: `A meeting is attended by any number of roles (plain text).`,
  `Any page is about any number of pages.`, `Any fact is owned by at most one role (plain text).`
  The built-in text is rendered with these, so core round-trips.
- **A relation several kinds share** (`from` a list) is written once per kind and is one relation
  in the file; two sentences that give it different ends or counts are refused, naming both lines.
- **A built-in relation used in an own block** (say `about` under `mapping`) does not define it
  again. When the kind is one the relation may start at and the count matches, "exactly one" and
  "one or more" add it to the kind's `required`; "at most one" and "any number of" add nothing and
  are refused as saying nothing new. When the kind is not one it may start at, or the count
  differs, the sentence is refused: "decided in is built in and starts at a decision; give yours
  another name". `fromSentences` therefore gets the merged ontology.

The exact wording of each shape and hint is the builder's, held to: reads as a sentence, parses
one way, round-trips. The mocks' wording ("decided by one decision") predates the exactly / at
most shapes; the table wins.

### The page

As `Main.dc.html`, at 1440 × 900 and usable at 960 × 600 (the right column moves below the text):

- **Steps** across the top, always shown: `1 · Describe`, `2 · Check` with "n pages don't fit" or
  "all pages fit", `3 · Tag` with "n of m pages done", "waiting for the daily token cap", or the
  states the tab has today. Each has an information icon saying what it does and what it costs
  (owner's rule on figures, 2026-12-12).
- **Kinds**, one list: every kind that has pages or facts in this brain, each marked `built in`,
  `yours` or `fact in a page`, with its count and an amber mark when something does not fit. Folded
  below: built-in kinds not used here yet, and the relations. `+ New kind` adds a block to the text.
  Choosing a kind scrolls the text to its block and fills the right column.
- **The text**, in the app's Monaco editor: the brain's own sentences, editable, and the built-in
  ones, read only, as two tabs. Problems are marked on their line with the hint; Save is off while
  any stands.
- **What Shellie makes of it**: for the chosen kind, in this brain now: how many pages or facts,
  which fit, which do not and why (the validator's findings in words), each opening the page in
  Read. It follows the unsaved text: the validator runs on the parsed draft.
- **Show the file**: the YAML, read only, and editable only when the module holds something the
  sentences cannot say.
- **Save** writes the module and commits `Brain: ontology edited`; History names it "edited the
  ontology". Before writing it says "n pages will stop fitting" when n > 0 and asks once.
- The questions row of today's tab stays, above the text, with its answers.

Health's "Doesn't fit the ontology" rows keep opening this tab, now on the kind.

### Tagging after a hand edit

A save is a new generation of the ontology, as an accept is: `brain/ontology.json` gets a new
`acceptedAt` and an empty `offered`, so **Take back** (Health) puts the module and the pages tagged
since back to before the save, with the refusals it has today. The record's merge on sync is
unchanged (later generation wins).

Nothing is tagged by itself after a hand edit (it may be half done). Step 3 offers `Tag pages`
with two choices, each with what it reads:

- **The pages that don't fit (n)**: the existing `/ontology apply` batches over exactly those.
- **All pages (m)**: the same back-fill as after an accept. This is how pages move into a new
  kind: a page's kind is its `type:` when it has one, else its file name (`typeOfPage`), so the
  agent tags a lesson page that is an incident with `type: incident`. No page is renamed.

Both run under the existing daily cap and guards. "n of m pages done" counts the pages offered
since the latest generation, as today. The automatic back-fill after accepting a proposal stays.

### A proposal arrives as text

A waiting proposal is no longer drawn as cards. The tab is marked as today; the page shows
"Shellie read n pages and proposes these kinds" and, in the text, each proposed kind as a block of
added sentences with Keep and Drop (and "Same as …" where the proposal says so), the examples and
counts in the right column. Accept, Dismiss and Propose again stay in the header and call what they
call today (`acceptProposal` by kept candidates). Proposed blocks are read only until accepted;
after Accept they are ordinary text.

### Adding to a built-in kind

The module format gains `extend:` (kind name → `fields`, `required`, `incoming` to add), so a
brain's own text can say `A decision must also have an owner.` Only additions; a built-in rule
cannot be removed or changed. The loader merges it, the validator treats the result as one kind,
the skills' Ontology section says so (templates version up by one), and `core.yaml` stays
untouched. A brain shared with a computer on an older Shellie: that computer reports the module as
invalid on Health (the module schema is strict) until it updates; said in the change note.

### Think it through with Shellie (outline; its own design before it is built)

As `Reason.dc.html`: a panel beside the text where a person asks about a kind, a field, a relation
or what a question would need. Shellie answers with evidence from the pages (counts and page
names) and, when a change follows, the sentences to add or change. The app parses them with
`fromSentences`; only a change that parses is offered as "Put it in the text", which edits the
unsaved text. The job writes nothing in `wiki/` or `ontology/`. The mock's "become incidents
(renamed …)" is wrong: pages are tagged, never renamed.

Open and settled in that later design, not here: whether a conversation is one continuing agent
session (the job runner has none today, and a fresh read of all pages per question costs about
500k tokens on the sample brain), whether it counts against the daily cap, and who in a shared
brain may run it.

## Steps

Each is its own plan and pull request, usable alone:

1. **The page and the sentences.** Shared sentence module with round-trip tests, the new tab
   (steps, list, text, right column, Show the file, Save), the map components removed
   (`components/brain/map/`, `ontologyLayout`, `ontologyIcons` where unused, `brain:ontology:map`
   reshaped to what the list and right column need), tagging after a hand edit, a proposal as text.
2. **Adding to a built-in kind** (`extend:`), with the skills update.
3. **Think it through with Shellie.**

## Left to the builder

- Exact wording of sentence shapes and hints, within the table.
- How the right column and the list get their data (one channel or two); what of `map.ts` is kept.
- Monaco set-up for line problems; reuse what the Add composer has.
- The fate of unused icon names once no card draws them (`Icon:` may be dropped from the shapes
  and kept in the file untouched, if nothing shows icons any more).

## Verification

- Unit: round trip over the core module, the fixtures and generated modules; every refusal has a
  hint; no domain word in `src/` outside fixtures and the core template.
- Component: the tab at 1440 × 900 and 960 × 600, dark and light.
- The real app on a sample brain with backdated pages: edit a kind, see pages stop fitting, save,
  tag, a proposal as text, take back.
