# The System map in the brain

Date: 2026-12-14. Spec: `docs/superpowers/specs/2026-12-14-brain-system-map-design.md`. Plan:
`docs/superpowers/plans/2026-12-14-brain-system-map.md`. Mock: `design/mockups/brain-system-map/Flat.dc.html`.

## What it is

A brain that holds Azure facts (`sources/azure/<environment>/`, see `2026-12-12-azure-facts-in-brain.md`) gets a
**System** tab after Sources: a flat map with icons of what Azure runs, by clicking from the environment's resource
groups to a group's resources to a resource's parts. A card's details list the pages that name that resource; a page
in Read that names resources gets a "Runs on" row of chips that open the map on that resource.

No AI and no `az` call: the map is drawn from the files the Azure read wrote, so it shows on any computer that has
the brain.

## How it works

- **Data.** `brain:azure:map` (`createBrainAzure().map` in `src/main/brain/azure/service.ts`) reads every environment
  folder that holds an overview and returns a `SystemMap` (`src/shared/brainSystemMap.ts`). `buildEnvironment`
  (`src/main/brain/azure/map.ts`, pure) turns the files into resources, parts and lines. For that
  `parseResourceFile` now also returns the `## Properties` object and `parseOverview` the subscription, the groups
  and the "not readable" and "failed" lists.
- **Parts** per type: container app (containers with their setting names, no values, scale rules), SQL server (databases,
  firewall rules), storage account (blob containers, queues), Service Bus (queues, topics with subscriptions),
  API Management (APIs, backends). Other types have none.
- **Lines**, three kinds, all read:
  - `may`: the file's `May` rows (role assignments of the resource's identity). Drawn when the target name is held
    by exactly one resource of the environment; a role on a resource group, or on a name held twice, shows as text
    in the details only.
  - `runs-in`: a container app's `managedEnvironmentId`, a web app's `serverFarmId`, equal to another resource's id.
    Drawn as a frame around the members.
  - `points-at`: an API Management backend whose address has exactly the host of one container app's ingress or one
    web app's default host name. An address the read scrubbed gives no line.
- **Pages.** `matchPages` (shared, pure): a page names a resource when the name stands in its text as a whole word
  (neighbours are not a letter, digit, `-` or `_`), case ignored. Names under 6 characters and a short list of
  common words (`COMMON_NAMES`) never match. Computed on each call; nothing is stored.
- **Drawing.** `systemKinds.ts` maps a type or part kind to a label, an icon path and a colour family
  (`--system-*` variables, dark and light). `systemLayout.ts` (pure) places cards, frames, arrows and labels for a
  given width; group-level arrows run only through the gaps between rows and columns, and a test checks on generated
  groups that no arrow passes through a card. A group with more than twelve resources shows a kind with four or
  more as one card that opens in place. `BrainSystem.tsx` draws buttons and one SVG; `SystemDetails.tsx` the strip.
- **Tab and route.** The tab shows when the brain has Azure overviews (`brain:azure:overviews`, files only, so
  opening a brain never starts `az`). Route:
  `go({ kind: 'brain', brainId, focus: 'system', resource: '<environment folder>/<file name without .md>' })`.
- **Read.** The chips under a page's head in Read (Sources, Linked from, Original, Runs on) are now small tags (a
  rule of the Add composer's file cards used to leak onto them).
- **Telemetry:** `view-system`, `system-look-inside`, `system-open-page`, `system-from-page` on
  `brain.screen.action`, no names (`docs/telemetry.md`).

## Verified

- Unit and component tests for the parsers, the map data, the matching, the layout (geometry on generated groups at
  several widths) and the view.
- The real app on a scratch data folder, no AI job started (a failing stand-in `claude` on the path recorded only
  version and sign-in checks): a sample environment written with the real renderer (two groups, twelve resources,
  an environment frame, roles, a backend address, parts) in dark and light, wide and at 960 × 600; the page list
  and "Runs on" with two hand-written pages; and a real read of the resource group `shellie-telemetry` (three
  resources, no connections, which the map says).

## Known gaps

- `runs-in` and `points-at` were derived from files written by the real renderer from hand-made properties and the
  repository's `az` fixture, never from a real container app or API Management read: the owner's check group has
  neither.
- A page that describes a resource without spelling its name does not link. A six-letter name that is also an
  ordinary word (`orders`) would match prose.
- Other links the files hold are not drawn, for example an Application Insights component's Log Analytics
  workspace: the spec allows three kinds of line.
- No pan or zoom; a very large group scrolls.
- Web apps have no parts (their settings are not listed as parts).
- The map is kept in main until the size or time of one of its files changes (the files are listed and their sizes and times read on each call, not their text).
- Nothing on Windows was run.
