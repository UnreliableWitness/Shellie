# System map: a project's components and data flows, drawn from its brain

Date: 2026-12-10. Status: draft for the owner's approval.

## Intent

Someone who opens a project should see, in one picture, what the system is: its parts, how data moves between
them, and where they run. The owner's words: "super visual", "you instantly know what it is about", "like an entire
dependency graph", in three.js like the brain's Explore view, "but more from a component standpoint".

The brain keeps the knowledge. The map is drawn from it and is never a second thing to maintain.

## What the owner decided

- One dedicated screen in Shellie that always shows the most up-to-date version.
- The brain keeps structured data automatically, from everything it can gather, and the map is generated from it.
- Layers: big blocks first (website, e-commerce, Dynamics F&O, SAP); zooming into one shows what it is made of
  (an Azure Container App, a Cosmos DB, a Key Vault, Application Insights).
- Environments (dev, QA, production) can be told apart.
- Real names where they can be had (resource groups, Azure resource names), so the map ties back to the deployment.
- Best effort. With little information the agent infers from what the brain holds. Reading Azure itself is welcome
  but cannot be counted on. What is wrong is corrected by adding information to the brain in the normal way.

## Goals

1. A System screen per project that opens fast, costs no AI to open, and shows the latest state of the brain.
2. Components nested to any depth, flows between them, and both visible at every zoom level.
3. Per environment: whether a component exists there and what it is called there.
4. Every component and flow can say where it is known from, and whether it was read or inferred.
5. It keeps itself up to date: no button a person has to remember.

## Non-goals

- Editing the map by dragging or drawing. Corrections go through the brain (add a note, ask for a change).
- Monitoring: no live health, metrics, cost per resource or alerts.
- Changing anything in Azure. Reading only, and only in step 3.
- Other clouds' live reading (AWS, GCP). Their components can still be on the map from the brain and the repos.

## Anti-goals

- A map that looks sure of things nobody knows. An inferred line must look inferred; an unknown must be absent.
- A map that asks the person to fix it file by file, or in a terminal.
- A second copy of the truth that drifts from the brain's pages.
- AI cost every time the screen is opened.

## Approaches

1. **Facts on the component pages (chosen).** Each `component-*` page carries structured lines in its header:
   kind, parent, flows, and per environment its real name. Agents write them as part of the work they already do,
   and Shellie assembles the map from the pages without an agent. In step with the brain by construction; a shared
   brain merges page by page as today; a wrong fact is corrected like any other in the brain.
2. **One map file an agent rewrites.** Easier to start, but it drifts from the pages, and two people's changes to a
   shared brain clash in one file.
3. **Generated when the screen opens.** Always fresh, but slow, paid for at every open, and two opens can differ.

The owner asked for a structured file the brain keeps and a map generated from it; approach 1 gives that with the
structure spread over the pages it describes. Shellie may cache the assembled map, but the cache is never the truth.

## The data

A component page's header gains (all optional, so today's brains stay valid):

```yaml
kind: container-app        # free word from a known list, else shown with a plain box
part_of: component-website # the parent's page name; absent = top level
flows:
  - to: component-ods
    what: orders, stock levels
    how: REST, every 5 minutes
    known: read            # read | inferred
    sources: [sources/2026-11-02-architecture.md]
environments:
  production:
    name: ca-web-prod
    group: rg-acme-prod    # resource group or its like
    id: /subscriptions/…   # only when read from Azure (step 3)
    known: read
  qa: absent               # known not to exist there
```

- Kinds Shellie draws with their own shape and icon: system (a big block), website, api, function, container-app,
  app-service, database, storage, queue, cache, key-vault, monitoring, cms, erp, identity, external, person. Unknown
  kinds are allowed.
- A flow is written on the page of the component it leaves from. Zoomed out, the flows between two blocks' parts
  show as one line between the blocks, carrying what they carry.
- The environment names of a project are the keys people used; Shellie lists those it finds, in a sensible order
  (dev, test, qa, acceptance, production first, the rest by name).
- `known: inferred` is how the agent says "the brain suggests this, nothing states it". Drawn dashed.
- Each fact keeps the brain's citation rule: it names the source or the repository file it came from.

Shellie's own check (the one behind Health and the tidy) learns the new lines: a `part_of` or a flow's `to` that
names no page, a loop of parents, a malformed block. These are things the tidy fixes by itself.

## How the brain learns it

- **Capture and sync** (existing skills, new instructions): whenever a source says something about a part of the
  system, the agent writes or updates the component page's header lines along with its prose. A diagram in a
  source is already read as components and relationships; it now lands in these lines too.
- **A map pass** (new skill `/map`, a brain job like the others): reads the wiki and the project's repositories
  (infrastructure files and their parameters per environment, compose files, pipelines, connection settings, never
  secret values) and fills what is missing: components nobody wrote a page for, parents, flows, declared names per
  environment. It may infer, and marks what it inferred. It runs by itself on a local brain and on the keeper's
  computer: once when a brain has component pages or repositories and no map yet, then when the repositories or
  the wiki changed since its last run, at most once a day. Members get "Update the map now".
- **From Azure (step 3, best effort):** where the person's computer is signed in to Azure (`az` already logged
  in), Shellie lists, read-only, the resources of the resource groups the map names, and records the real names
  and ids on the pages (`known: read`). Not signed in, no rights, no `az`: nothing happens and nothing is asked.
  What runs in a group but is on no page is offered to the next map pass as a hint, not drawn as fact.
- **Corrections:** adding a note to the brain, as today. The System screen has "Something is wrong here" on a
  selected component or flow, which opens the brain's Add with the subject filled in.

A fact a person stated (in a source they added) wins over an inferred one; the map pass never overwrites a `read`
fact with an `inferred` one.

## The screen

Reached from the project (a "System" entry beside the brain) and from the brain's own switch.

```
 Acme · System                              [ Dev | QA | Production ]   ⌕
 ┌────────────────────────────────────────────────────────────────────────┐
 │        ╭───────────╮   orders, stock    ╭──────────────╮               │
 │        │  Website  │ ─────────────────▶ │ Dynamics F&O │               │
 │        ╰─────┬─────╯                    ╰──────────────╯               │
 │              │ content                                                 │
 │        ╭─────▼─────╮   - - prices - - ▶ ╭──────────────╮               │
 │        │    CMS    │      (inferred)    │     SAP      │               │
 │        ╰───────────╯                    ╰──────────────╯               │
 └────────────────────────────────────────────────────────────────────────┘
  Website · rg-acme-prod · 4 parts · known from 3 sources        Open page
```

- Three.js, in the manner of Explore: blocks with depth, lines along which data visibly moves in the flow's
  direction, soft motion, calm colours from the app's palette in light and dark.
- Zoom or click into a block: it opens and shows its parts and their flows; the rest steps back. A trail
  (Acme › Website) leads out again.
- The environment switch changes names and greys out what does not exist there. "All" shows the design alone.
- Selecting a component or a flow shows, in a strip below: what it is, its real name and group in the chosen
  environment, what travels, where it is known from (links to the sources and pages), "Open page",
  "Something is wrong here", and from step 3 "Open in Azure".
- Search finds a component by name, kind or real resource name.
- An empty state that explains itself: a brain with no components says what the map needs and offers
  "Build the map" (the map pass) where skills allow it.
- Keyboard and screen reader: the same content as an outline (a tree of components with their flows), reachable
  without the canvas.

## Steps

Each ships on its own.

1. **The map from the brain.** Header lines, the check, assembling, the System screen with layers, flows,
   sources and the outline; capture and sync write the lines.
2. **The map pass and environments.** `/map` over the repositories, declared names per environment, the switch,
   by itself on a schedule.
3. **From Azure, best effort.** Read-only listing through the signed-in `az`, real names and ids, "Open in Azure",
   hints for what runs but is on no page.

## Constraints

- No AI cost beyond the owner's Claude subscription and the brain's daily token cap; opening the screen costs none.
- Nothing secret is written to the brain: names and ids of resources, never keys, connection strings or tokens.
- Works on Windows and macOS; all process spawning behind `Platform`.
- Shared brains: only the keeper's computer runs passes by itself; members see the result after a sync.
- Skills get a new version; a brain on older skills shows the map from what its pages already hold and offers the
  skills update, as other brain features do.
- Telemetry: screen opened, zoom level changed, environment switched, counts only; never names of components,
  resources or groups. `docs/telemetry.md` kept in step.

## Calls made after the builder's read (Claude's, for the owner to check)

1. **Repositories.** The map pass reads the project's repositories from their main clones on that computer, at the
   default branch as last fetched (Shellie fetches first, quietly; a failed fetch uses what is there). A repository
   with no clone on that computer is skipped and named in the job's result. "Changed" means the default branch's
   commit differs from the one the last pass recorded. A repository file is cited as
   `repo:<repository name>/<path>@<short commit>`: text, not a link, so it reads the same on every computer and the
   link check leaves it alone. The pass may read the repositories and write only in the brain.
2. **Where a fact is known from.** `kind` and `part_of` each may carry `known: inferred`; without it they count as
   read. A component page the map pass made from inference alone says so in its header (`known: inferred`) and is
   drawn dashed, like an inferred flow. The page's own `sources` and `confidence` stay what they are today.
3. **When facts disagree.** A name read from Azure is the real one: it replaces a declared or stated name, and the
   old one is kept as `declared:` beside it so the difference shows. Two sources that disagree about a flow or a
   parent are a contradiction like any other in the brain and go to Settle; the map draws the one on the page
   until it is settled. Nothing is overwritten silently except inferred by read.
4. **Unknown in an environment.** No entry for the chosen environment means not known: the component is drawn as
   normal, without a name, and its strip says "not known for QA". Only `absent` greys it out.
5. **Step 1 and environments.** Step 1 already reads and checks `environments` and shows names in the strip when a
   page has them, and capture and sync write them when a source states them. Step 2 adds the switch and the
   pass that fills them from the repositories. One skills version per step.
6. **From Azure.** Shellie itself writes the names and ids to the page headers and commits them
   (`Brain: map from Azure`), with no agent. On a shared brain only the keeper's computer does it by itself; a
   member has "Read from Azure now". The subscription is recorded once per environment in the brain
   (`brain/map.json`: environment → subscription id and name), found from the first group that matches in the
   signed-in account, and asked of the person only when two subscriptions hold a group of that name. Hints (what
   runs in a group but is on no page) are kept in the same file, so every member's map pass sees them.
7. **The tidy and the new findings.** A `part_of` or flow that names a missing page: the tidy looks for the page
   that was meant (renamed, misspelt) and repoints; if there is none, it leaves it standing for a person, it never
   removes the line and never makes a stub. Every flow endpoint has a page; for an outside system mentioned once
   that is a short `component-*` page of kind `external`, written by the agent that recorded the flow.
8. **One parent.** `part_of` names one parent in step 1. A shared resource sits at the level of the components
   that share it, with flows to each. This may become a list later if real brains ask for it.

## Left to the builder

- The layout algorithm (stable between opens, so the map does not reshuffle when one component is added).
- The exact header grammar and how it is parsed alongside today's frontmatter.
- How large maps stay readable (limits, clustering) and stay fast.
- The list of repository files the map pass looks at first.
- How `az` is found and asked, and what is cached from it.

## Open, to be seen with real data

- How much the owner's repositories and brains actually state; the first run on IML HUB decides how much the map
  pass must infer.
- Whether one resource serving several components (a shared Key Vault) reads better as one box with many parents
  or as a box outside them.
