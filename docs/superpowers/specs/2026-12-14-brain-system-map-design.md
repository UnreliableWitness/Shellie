# The System map in the brain, and its bridge to the pages

Date: 2026-12-14. Status: for the owner's approval.

Mock: https://claude.ai/artifact/KAmhwUQeqaVPuydbfqqp66, board "System map · flat, with icons" (snapshot
`design/mockups/brain-system-map/Flat.dc.html`). The second board there, 3D spheres, was tried and dropped.

## Why

The brain now holds what Azure runs (`docs/changes/2026-12-12-azure-facts-in-brain.md`): one file per resource
under `sources/azure/<environment>/`. Those files can be read and searched, but nothing shows the system as a
whole, and nothing connects a running component to what is written about it.

The owner wants to see all components and subcomponents, click a component to get the next level of detail down
to a single resource, and get from a component to its pages and back.

## What the owner decided

- A flat map with icons, in the look of the System map mock of 2026-12-10: raised cards with an icon, name and
  kind, moving dashed arrows, an environment switch, a details strip. Not 3D: spheres and built 3D shapes were
  tried on 2026-12-14 and "did not work well".
- Levels by clicking: environment › resource group › resource › its parts.
- Combined with the brain's pages as two views with a bridge (option 1 of three): the map is its own view; a
  card leads to the pages about it, a page leads to the cards it names. No overlay of knowledge on the map and
  no merged graph for now.

## Goals

- Every resource of an environment that was read is on the map, and every part a deep read lists is one click
  further.
- Everything drawn is read, not inferred. A line that is not backed by the read is not drawn.
- From a card: the pages that name it. From a page: the resources it names.
- No AI: the map is drawn from the files the Azure read wrote.

## Not goals

- No picture of data flows ("orders go from A to B"). The read does not know them. This was the old System
  map's weak point: it drew flows an agent wrote down.
- No knowledge overlay (undocumented resources, pages that name things Azure does not have). It was option 2;
  the page matching built here is what it would need later.
- No editing of Azure, and no "Open in Azure" link in this step.
- Nothing for systems outside Azure.

## Anti-goals

- A map that looks complete while a read failed or an environment was only partly read. The map says what was
  not read, as the overview file does.
- A map that only works on the sample. It is checked on a real read of the owner's own subscription
  (resource group `shellie-telemetry`) before it ships.

## The view

A tab in the brain, **System**, after Sources. It is offered only when the brain has Azure facts; a
brain without them shows the tab with one line and a link to Sources › Azure. (Claude's call: a tab, because the
owner wants daily places visible; the alternative was a button on Sources › Azure only.)

- **Environment switch** at the top right: one button per environment that has been read.
- **Overview**: the environment's resource groups as cards with their resource count, and between them one
  arrow per direction that has connections, labelled with what crosses ("3 × AcrPull").
- **Inside a resource group**: its resources as cards, each kind with its own icon and colour family. A
  resource that others run in (a container apps environment, an App Service plan) is drawn as a frame around
  them. Resources of another group that something here connects to are dashed cards at the right.
- **Inside a resource**: the parts its deep read lists (containers, settings by name, scale rules, databases,
  firewall rules, blob containers, queues, topics and their subscriptions, APIs, backends). A resource with no
  parts opens nothing.
- **Selecting** a card (one click) fills the details strip: name, kind, the file in the brain, the facts from
  the file's table, the connections that were read, and the pages about it. A second click, or "Look inside",
  goes a level in. The trail at the top goes back.
- Only the selected card's arrows are bright and labelled; the others are dim. (Claude's call, from the mock's
  busiest level.)
- Under the map: what was not read (from the overview's "not readable" and "failed" sections) and the read date,
  with "Read now" linking to Sources › Azure.

### Lines that are drawn

| Line | From | Status |
|---|---|---|
| may use (a role) | role assignments of a resource's identity, already in each file's `May` rows | exists |
| runs in (frame) | `managedEnvironmentId` of a container app, `serverFarmId` of a web app, in Properties | new: read from the stored properties, exact id |
| address points at | an API Management backend's URL whose host equals a resource's ingress host | new: exact host match only |

Nothing else. In particular no line from a setting's value to a resource unless the host matches exactly, and
then only for the backend case above; widening it is a later decision.

## The bridge

- **Card to pages.** A page is about a resource when its text contains the resource's name as a whole word
  (case ignored). Names shorter than 6 characters, or equal to a common word, are not matched (Claude's call,
  to keep `web` or `api` from matching everything). The details strip lists up to five such pages, most
  recently updated first, with "and N more"; a click opens the page in Read.
- **Page to cards.** In Read, a page that names resources gets a line under its title: "Runs on" and a chip per
  resource (icon and name, at most six, then "and N more"). A chip opens the System tab on that resource,
  selected, in the environment the name belongs to.
- The chips sit under the page's summary in Read (`brain-page-head` in `BrainPage.tsx`).
- A name that exists in several environments is one chip; it opens the environment the map last showed, else
  the first that has it (Claude's call).
- The matching is done in main, because the renderer has no page text (`brain:pages` carries titles and
  summaries only): `brain:azure:map` reads the brain's pages when asked and returns both directions (pages per
  resource, resources per page). Nothing is stored in the brain; main may keep the answer until the brain
  changes. The map says "pages that name this resource", never "documentation".

## How it gets built (Claude's calls)

- **Resources as data.** The renderer gets no resources today, only markdown. A new IPC `brain:azure:map`
  returns, per environment that was read (keyed by its folder name): its groups, resources (id, name, type,
  group, location, the table's facts, the deep read's parts), the three kinds of line, what was not read, and
  the page matches. It is built in main from the written files, so the map always shows what the brain holds,
  also on a colleague's computer that never ran `az`. The existing parsers (`parseResourceFile`,
  `parseOverview` in `src/main/brain/azure/render.ts`) are extended for it: `parseResourceFile` skips
  `## Properties` today, where the ids and the ingress host are, and `parseOverview` does not return the
  "not readable" and "failed" sections.
- **Only what survives the read's cleaning.** The plan first confirms on the fixtures that
  `managedEnvironmentId`, `serverFarmId`, `configuration.ingress.fqdn` and a backend's `url` are still in a
  written file. A backend URL the cleaning replaced by "secret, name only" gives no line; a web app whose plan
  id is not kept gets no frame. The map never guesses in their place.
- **Kinds.** One table maps a resource type and a part kind to an icon, a short name and a colour family. An
  unknown type gets a neutral icon and its type as text. The 48 drawings of the removed System map
  (`systemKinds.ts`, in git history before PR #507) are reused where they fit.
- **Layout.** Computed, not stored: framed resources in a row at the top, the rest in rows of four, outside
  cards in a column at the right, arrows as right-angle paths in lanes. A group with more than twelve resources
  groups its cards by kind with a count ("7 storage accounts") that opens to the list. No pan or zoom in this
  step.
- **Plain HTML and SVG**, no three.js.
- **Route:** `go({ kind: 'brain', brainId, focus: 'system', resource: '<environment folder>/<file name>' })`.
- **Telemetry:** `brain.screen.action` with `view-system`, `system-look-inside`, `system-open-page`,
  `system-from-page`; fixed names only, no resource or page names.

## Steps

1. The map data (`brain:azure:map`), the two new lines, the kinds table.
2. The System tab: overview, group, resource, details strip, environment switch.
3. The bridge: pages on a card, "Runs on" on a page.

One pull request per step, or one for all three if they stay small; the plan decides.

## Checks before it ships

- Fixtures: a group with a container apps environment, a group with none, a group with twenty resources, a
  read that failed halfway, an environment with one group.
- The real app on a real read of `shellie-telemetry` (read-only, the owner's default subscription only), in
  dark and light at 960 × 600 and wide, compared against the mock.
- A real-shaped brain: many pages, few of which name a resource.

## Known limits

- "Runs in" and "address points at" have never been derived from a real read; the fixtures are raw `az` output.
- A page that describes a resource without its name does not link.
- Each deep list holds only its first page; the map says "and more not listed" where the file does.
- Secrets: the map shows only what the files hold, which the read already scrubbed; setting values are shown
  only where the file shows them.
