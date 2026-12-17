# The System map in the brain: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "System" view in a brain that draws what the Azure read wrote (environment › resource group › resource › parts) as a flat map with icons, with a bridge to the wiki pages that name a resource, in both directions.

**Architecture:** Main builds one plain object (`SystemMap`) from the files under `sources/azure/` and the wiki pages, with pure functions, and returns it over a new IPC `brain:azure:map`. The renderer turns it into positioned cards, frames and right-angle arrows with a pure layout function and draws them with HTML buttons and one SVG. No AI, no `az` call, no three.js, nothing stored.

**Tech Stack:** Electron main (TypeScript, node:fs), React, Vitest, plain CSS in `src/renderer/styles/brain.css`.

**Spec:** `docs/superpowers/specs/2026-12-14-brain-system-map-design.md`. The mock to match is `design/mockups/brain-system-map/Flat.dc.html` (its `renderVals()` holds the icon paths, colours, sizes and the arrow routing of the sample; read it before any renderer task).

## Global Constraints

- Everything drawn is read. A line whose source value is missing, scrubbed (`(secret, name only)`) or ambiguous is not drawn; nothing is guessed in its place.
- Three kinds of line only: `may` (role), `runs-in` (frame), `points-at` (API Management backend host equals a resource's own host, exact).
- No AI job is started anywhere, in code or in checks. No `az` call is added.
- Cards look as in the mock: `border-radius: 8px`, a 28px stroke icon (`stroke-width: 1.6`, `viewBox 0 0 24 24`), bold 15px name, 12px kind; arrows dashed `10 6`, moving (`flow` 1.1s linear), still under `prefers-reduced-motion`. Colours come from CSS variables that have a dark and a light value; the mock's values are the dark ones.
- Wording: "pages that name this resource", never "documentation". Plain words, sentence case, no em dashes.
- Telemetry: `brain.screen.action` with `view-system`, `system-look-inside`, `system-open-page`, `system-from-page`; no resource, page, group or environment names. Add them to `docs/telemetry.md`.
- Format with oxfmt (`npm run lint`), `npm run typecheck`, tests with Vitest next to the file. Nothing is added to `CLAUDE.md`.
- The view must work at a 960 × 600 window, in dark and light.
- A new brain view needs its own `.brain-view-system` rule (padding, scroll) in `brain.css`.

## Review Focus

1. A resource name that exists twice in one environment (two types, or two groups): a `may` line to it is not drawn (ambiguous), the role still shows in the details strip.
2. A hand-edited or half-written resource file (no frontmatter, broken JSON in Properties): that file is skipped or shown without parts; the map still loads.
3. A resource group with twenty or more resources at a 720px wide map: cards wrap, no arrow crosses a card, the area scrolls.
4. A short or common resource name (`web`, `api`, `shared`): no page matches it.
5. A brain whose last read failed as a whole: the map shows the earlier read with "not refreshed" and the earlier date, not an empty map.

---

## File structure

| File | Responsibility |
|---|---|
| `src/shared/brainSystemMap.ts` | The `SystemMap` types and `matchPages` (pure, shared so tests on both sides use one shape) |
| `src/main/brain/azure/render.ts` | `parseResourceFile` also returns `props`; `parseOverview` also returns `notReadable`, `failed`, `subscription`, `groups` |
| `src/main/brain/azure/map.ts` | `buildEnvironment` (resources, parts, lines) from parsed files: pure |
| `src/main/brain/azure/service.ts`, `brainHandlers.ts`, `src/shared/ipc.ts` | `map(id)` and `brain:azure:map` |
| `src/renderer/components/brain/system/systemKinds.ts` | type or part kind → label, icon path, colour family |
| `src/renderer/components/brain/system/systemLayout.ts` | pure layout: cards, frames, arrows, labels, size |
| `src/renderer/components/brain/system/BrainSystem.tsx`, `SystemDetails.tsx`, `useSystemMap.ts` | the view |
| `src/renderer/screens/BrainScreen.tsx`, `src/renderer/store.ts`, `BrainPage.tsx` | tab, route, "Runs on" |

---

### Task 1: The map data in main

**Files:**
- Create: `src/shared/brainSystemMap.ts`, `src/main/brain/azure/map.ts`, `src/main/brain/azure/map.test.ts`
- Modify: `src/main/brain/azure/render.ts` (+ `render.test.ts`)

**Interfaces — Produces:**

```ts
// src/shared/brainSystemMap.ts
export type SystemFact = { label: string; text: string };
export type SystemPart = { kind: string; name: string; facts: SystemFact[]; parts: SystemPart[] };
export type SystemResource = {
  key: string;        // '<environment folder>/<file name without .md>'
  file: string;       // brain-relative: 'sources/azure/<folder>/<file>.md'
  id: string; name: string;
  type: string;       // lowercased ARM type
  group: string; location: string;
  facts: SystemFact[];          // the file's table rows, in order, 'May' rows included
  parts: SystemPart[];
  moreNotListed: string[];      // part kinds whose list was cut ('queue', 'API', ...)
};
export type SystemLine = { kind: 'may' | 'runs-in' | 'points-at'; from: string; to: string; text: string }; // keys
export type SystemEnvironment = {
  slug: string; name: string;
  readOn: string | null; notRefreshed: boolean;
  subscription: string; groups: string[];   // groups = sorted distinct resource groups of the resources, plus the overview's
  resources: SystemResource[]; lines: SystemLine[];
  notReadable: string[]; failed: string[];
};
export type SystemMap = {
  environments: SystemEnvironment[];
  pagesByResource: Record<string, string[]>;  // lowercased resource name -> page paths, newest lastUpdated first
  resourcesByPage: Record<string, string[]>;  // page path -> resource names as Azure spells them, sorted
};
```

```ts
// src/main/brain/azure/map.ts
export function buildEnvironment(slug: string, overviewText: string, files: { name: string; text: string }[]): SystemEnvironment | null;
```

- [ ] **Step 1: Tests first for the parsers** in `render.test.ts`: `parseResourceFile(renderResource(...)).props` deep-equals the props that were rendered; a file whose Properties JSON is broken gives `props: null` and the rest intact. `parseOverview(renderOverview(...))` returns `notReadable` and `failed` as the sorted lists that were written, `subscription` (the text after `Subscription: `) and `groups` (the `Resource groups: ` list split on `, `); an overview without those sections gives `[]`.
- [ ] **Step 2: Extend the parsers.** `parseResourceFile` collects the lines under `## Properties` and returns `props: Record<string, unknown> | null` via the existing `parseJsonBlock`. `parseOverview` adds the four fields (section titles are the exact strings `renderOverview` writes: "Not readable with the reader's rights", "Failed on the last read"). Existing callers keep working (fields are added, none renamed).
- [ ] **Step 3: Tests for `buildEnvironment`** in `map.test.ts`, built from files written with `renderResource`/`renderOverview` (use `fixtures/containerapp-show.json` for the container app's props so the test runs on real `az` shapes after `clean`):
  - resources: key `dev/containerapp-ca-orders-api`, file `sources/azure/dev/containerapp-ca-orders-api.md`, type lowercased, facts equal the table rows.
  - parts by type (kind strings exactly these):
    - `microsoft.app/containerapps`: from props `properties.template.containers[]` a `container` (fact `Image`), under it one `setting` per `env[].name` (no value fact when the value is absent or `(secret, name only)`; else fact `Value`); from `properties.template.scale.rules[]` a `scale rule`.
    - `microsoft.sql/servers`: deep `databases[]` → `database`, `firewallRules[]` → `firewall rule`.
    - `microsoft.storage/storageaccounts`: deep `containers[]` → `blob container`, `queues[]` → `queue`.
    - `microsoft.servicebus/namespaces`: deep `queues[]` → `queue`, `topics[]` → `topic` with nested `subscriptions[]` → `subscription`.
    - `microsoft.apimanagement/service`: deep `apis[]` → `API` (name = `properties.displayName` else `name`, fact `Path`), `backends[]` → `backend` (fact `Address` = `properties.url` when it is a string and not the secret note).
    - any other type: no parts.
  - `moreNotListed` holds the kind for every `<key>More: true` in the deep read.
  - `may`: a fact `May` with text `Key Vault Secrets User on kv-orders-dev (resource)` gives a line to the one resource named `kv-orders-dev` (case ignored), text `Key Vault Secrets User`; `... on storders/blobServices/default/containers/x (part of a resource)` gives a line to `storders` with text `<role> on blobServices/default/containers/x`; `(resource group)` gives no line; a name held by two resources gives no line; an unknown name gives no line. Parse with the last ` on ` before the closing bracket.
  - `runs-in`: `properties.managedEnvironmentId` (else `environmentId`) of a container app, `properties.serverFarmId` of a `microsoft.web/sites`, equal (case ignored) to another resource's `id`; text `runs in`.
  - `points-at`: an APIM backend whose `properties.url` parses as a URL and whose host equals (case ignored) a container app's `properties.configuration.ingress.fqdn`, or a site's `properties.defaultHostName`; text `backend <backend name> points at`; one line per backend and target. A URL that does not parse, or the secret note, gives none.
  - a file that `parseResourceFile` rejects is skipped; `overviewText` that `parseOverview` rejects gives `null`.
  - lines are deduplicated and sorted (kind, from, to, text) so two computers return the same order.
- [ ] **Step 4: Implement `buildEnvironment`** to pass. Use `at`, `str`, `objects`, `isObj` from `readers/common.ts`.
- [ ] **Step 5:** `npx vitest run src/main/brain/azure` passes; `npm run typecheck`; `npm run lint`; commit `System map: the map data from the Azure files`.

### Task 2: Page matching and the IPC

**Files:**
- Modify: `src/shared/brainSystemMap.ts` (+ new `src/shared/brainSystemMap.test.ts`), `src/main/brain/azure/service.ts` (+ its test file if one exists, else `map.test.ts`), `src/main/brain/brainHandlers.ts`, `src/shared/ipc.ts`

**Interfaces:**
- Consumes: `buildEnvironment`, `SystemMap` (Task 1); `listPageFiles(brainDir)` from `src/main/brain/pages.ts`; `parsePage` for `lastUpdated`.
- Produces: `matchPages(names: string[], pages: { path: string; text: string; lastUpdated: string | null }[]): Pick<SystemMap, 'pagesByResource' | 'resourcesByPage'>`; IPC `'brain:azure:map': { args: [brainId: string]; result: SystemMap }`.

- [ ] **Step 1: Tests for `matchPages`:** `sb-orders-dev` matches "uses `sb-orders-dev` for" and "SB-Orders-Dev."; does not match inside `sb-orders-dev-old`, `xsb-orders-dev` or `sb_orders-dev`... precisely: a match needs a character that is not a letter, digit, `-` or `_` (or the text's edge) on both sides. Names shorter than 6 characters never match. Names in `COMMON_NAMES` (export it: `default`, `shared`, `backend`, `storage`, `website`, `service`, `gateway`, `database`, `primary`, `production`, `staging`) never match. `pagesByResource` lists paths newest `lastUpdated` first, null last, then by path. A name with regex characters (`a.b(c)`) is matched literally. The same name given twice (two environments) is one entry.
- [ ] **Step 2: Implement `matchPages`.** Lowercase the text once per page; search with `indexOf` and check the neighbours (no regex built from names).
- [ ] **Step 3: `map(id)` in `createBrainAzure`:** for each folder of `overviewsOf(b.path)`, read `overview.md` and every other `*.md` in it, call `buildEnvironment`; read every page of `listPageFiles` (text and `lastUpdated`); return `{ environments, ...matchPages(all resource names, pages) }`. Unreadable files are skipped. Works for an archived brain (uses `brainOf`, not `live`). Test with a temp folder: two environments, one wiki page naming a resource → the map has both environments and the page under that name; a brain with no `sources/azure` → `{ environments: [], pagesByResource: {}, resourcesByPage: {} }`.
- [ ] **Step 4:** Wire `'brain:azure:map': (id) => azure().map(id)` in `brainHandlers.ts` (also the channel union near line 158) and the type in `src/shared/ipc.ts` next to `brain:azure:status`.
- [ ] **Step 5:** tests, typecheck, lint; commit `System map: pages that name a resource, brain:azure:map`.

### Task 3: Kinds and layout (pure renderer model)

**Files:**
- Create: `src/renderer/components/brain/system/systemKinds.ts`, `systemLayout.ts`, and a test file for each

**Interfaces:**
- Consumes: the Task 1 types.
- Produces:

```ts
// systemKinds.ts
export type Family = 'compute' | 'data' | 'messaging' | 'security' | 'api' | 'monitoring' | 'neutral';
export function kindOf(typeOrPartKind: string): { label: string; icon: string; family: Family };

// systemLayout.ts
export type Level = { group: string | null; resource: string | null };   // resource = key
export type MapCard = { id: string; x: number; y: number; w: number; h: number; name: string; sub: string; kindKey: string;
  outside: boolean; opens: boolean; bundle?: { kind: string; count: number } };
export type MapFrame = { id: string | null; x: number; y: number; w: number; h: number; label: string };
export type MapArrow = { key: string; d: string; kind: SystemLine['kind'] | 'between-groups'; hot: boolean; label: string; lx: number; ly: number; aria: string };
export type MapLayout = { cards: MapCard[]; frames: MapFrame[]; arrows: MapArrow[]; width: number; height: number };
export function layoutMap(env: SystemEnvironment, level: Level, selected: string | null, width: number, expanded: ReadonlySet<string>): MapLayout;
export function groupId(name: string): string;  // 'group:<name>', the id of a group card
```

- [ ] **Step 1: `kindOf`.** Labels and icon paths: copy the `ICON` table of the mock (`Flat.dc.html`) for: resource group, container app (`microsoft.app/containerapps`), container apps environment (`microsoft.app/managedenvironments`), SQL server, storage account, Service Bus (`microsoft.servicebus/namespaces`), key vault (`microsoft.keyvault/vaults`), API Management, container registry (`microsoft.containerregistry/registries`), Application Insights (`microsoft.insights/components`), Log Analytics (`microsoft.operationalinsights/workspaces`), and the part kinds of Task 1. Add: web app and function app (`microsoft.web/sites`, the mock's window-like app icon is fine: draw `M3 5h18v14H3z M3 9h18`), App Service plan (`microsoft.web/serverfarms`, reuse the environment icon). More may be taken from `systemKinds.ts` in git history (`git log --all --oneline -- '**/systemKinds.ts'`) where a type matches. Families as in the mock (`fam` values there). Unknown type: label = the type's last segment, a neutral box icon `M4 4h16v16H4z`, family `neutral`. Test: every type and part kind named in this plan has a label, a non-empty icon and a family; an unknown type returns its last segment.
- [ ] **Step 2: Layout tests** (fixtures built in the test as `SystemEnvironment` objects: the mock's `rg-orders-dev` shape with three apps in an environment, four other resources, two outside resources; a group of twenty; a single group):
  - **Overview** (`level.group === null`): one card per group (`id = groupId(name)`, `sub` = "8 resources", 320 × 110, `opens: true`), in rows that fit `width`; one `between-groups` arrow per ordered pair of groups that have lines between their resources, label = the distinct texts with counts ("3 × AcrPull, backend apim-backend points at" → keep each text, prefix `n × ` when n > 1); with a single group the layout is that group's level directly? No: the overview still shows one card.
  - **Group level:** cards 200 × 88 for the group's resources. A resource that others in this group run in becomes a frame (label `<name> · <kind label> · 3 apps run in it`, `id` = its key so it can be selected) around a row of its members; a host with no members in this group is an ordinary card. Other resources in rows below. Resources of other groups that have a line with this group: `outside: true` cards (190 × 88, `sub` = `<kind label> · in <group>`), in a column at the right when `width >= 1000`, else in a last row. Cards per row = as many as fit `width` (minimum 2). `opens` is true when the resource has parts and is not outside.
  - **Bundles:** in a group with more than 12 resources, a kind with 4 or more unframed resources is one card (`bundle: { kind, count }`, name "7 storage accounts", `id = 'bundle:<type>'`) unless `expanded` has that type; its lines are drawn to the bundle card, deduplicated.
  - **Resource level:** one frame (label `<NAME> · n PARTS THAT WERE READ`), cards 220 × 88 for parts in rows; a part with parts shows them as following cards with `sub` = `<kind> · in <parent name>` (flat, no further level); no arrows.
  - **Arrows (group level):** right-angle paths that leave the source's bottom edge and enter the target's top edge (or the left edge of an outside card in the right column), routed only through the gaps between rows and columns. Assert for every fixture and for widths 720, 1000 and 1400: no arrow segment passes through the inside of any card rectangle, and every arrow starts and ends on its cards' edges. Lanes of two arrows in the same gap differ by at least 8px. `hot` is true when `selected` is either end; `label` is the line's text (for `may` the role), placed at the middle of the longest horizontal segment. `runs-in` lines whose host is a frame produce no arrow.
  - `height` covers the lowest card plus 40; `width` is the given width.
  - Same input gives the same output (deterministic; sort before placing: framed first, then by family order compute, api, data, messaging, security, monitoring, neutral, then name).
- [ ] **Step 3: Implement `layoutMap`.** Start from the mock's `renderVals()` for sizes and the port spreading; replace its fixed lanes with gap routing: leave the source bottom, run in the row gap below the source, take the column gutter nearest the target, run in the row gap above the target, enter its top. Row gap ≥ 64 and column gutter ≥ 40 so lanes fit; grow a gap by 10px per lane it carries beyond four.
- [ ] **Step 4:** tests, typecheck, lint; commit `System map: kinds and layout`.

### Task 4: The System view

**Files:**
- Create: `src/renderer/components/brain/system/useSystemMap.ts`, `BrainSystem.tsx`, `SystemDetails.tsx`, `BrainSystem.test.tsx`
- Modify: `src/renderer/screens/BrainScreen.tsx`, `src/renderer/store.ts`, `src/renderer/styles/brain.css`, `src/renderer/components/brain/brainActions.ts` (action names if they are a union), `docs/telemetry.md`

**Interfaces:**
- Consumes: `brain:azure:map`, `layoutMap`, `kindOf`, `groupId`.
- Produces: `<BrainSystem brainId pages={BrainPageRow[]} resource={string | undefined} onOpenPage={(path) => void} onOpenSource={(path) => void} onOpenAzure={() => void} />`; route field `resource?: string` on the `brain` screen with `focus: 'system'`; `useSystemMap(brainId): { map: SystemMap | null; failed: boolean }` (loads on mount and again on `brain:changed` for this brain, as `useBrainSources.ts` does).

- [ ] **Step 1: Component tests** (Testing Library, a fake `api().invoke` as `BrainSources.test.tsx` does):
  - opens on the overview of the first environment (or the one remembered in `localStorage` under `shellie.brain.system.env.<brainId>` when it still exists); the environment switch has one button per environment with `aria-pressed`.
  - a click on a group card selects it (details strip shows its name and "8 resources"); a second click, Enter, or "Look inside" opens the group; the trail shows `<environment name> › <group>` and its first item goes back.
  - selecting a resource shows in the strip: name, kind label, the file path, its facts (rows other than `May`), "Read from Azure:" with its lines in words (`may use kv-orders-dev as Key Vault Secrets User`, `runs in cae-orders-dev`, `backend x of apim-shop-dev points at this`), and "Pages that name this resource" with up to five page titles (from `pages`, by `pagesByResource`) and "and 2 more"; with none: "No page names this resource." A page click calls `onOpenPage`. "Open in the brain" calls `onOpenSource(resource.file)`.
  - a resource with parts opens to the resource level; one without shows no "Look inside". `moreNotListed` shows "More queues exist than are listed here." under the frame.
  - under the map: "Read on <readOn>" and, when present, "Not refreshed on the last read", "Not readable: a, b", "Failed on the last read: c", and a link "Read now in Sources" calling `onOpenAzure`.
  - `resource="dev/containerapp-ca-orders-api"` opens that environment, that resource's group, with the resource selected; an unknown key opens the overview.
  - no environments: one line "Shellie has not read Azure for this brain yet." and the link "Set up in Sources" (`onOpenAzure`).
  - a `HelpTip` next to the title: "Drawn from the files Shellie wrote when it last read Azure. Arrows are role assignments and addresses that were read; nothing is inferred."
- [ ] **Step 2: Build the view.** Map area: a `ResizeObserver` gives `width`; cards are absolutely placed `<button>`s inside a relatively placed box of `layout.width × layout.height`; one `<svg>` under them for the arrows (hot arrows last, `aria-hidden` on the svg; each connection is also in the details strip as text); labels only for hot arrows and for `between-groups`. Non-hot arrows at 35% opacity. Frames are a `<div>` plus a label `<button>` that selects the host. Bundle cards toggle `expanded`. Escape goes one level back. State: `{ env, level, selected, expanded }`, reset `selected` and `expanded` on level change.
- [ ] **Step 3: CSS** in `brain.css`: `.brain-view-system` (padding as `.brain-view-sources`, `overflow: auto`), `.brain-system-*` classes; family colours as `--system-compute: #5fb0f0`, `--system-data: #4cc2a8`, `--system-messaging: #e89a6c`, `--system-security: #e0b04f`, `--system-api: #c4d86a`, `--system-monitoring: #b79bf5`, `--system-neutral: #c9d6ea` with darker light-theme values that keep 3:1 contrast on the light card ground (follow how the `--sky-*` tokens are defined per theme); card ground, border, selected border and shadow from existing tokens where they exist, the mock's values otherwise. The dash animation off under `prefers-reduced-motion`.
- [ ] **Step 4: The tab and the route.** In `BrainScreen.tsx`: `View` and `Focus` gain `'system'`; `initialView` maps `focus === 'system'`; `choose` never remembers it (same list as explore and sources, line ~203); a `System` tab after Sources, shown only when the brain has Azure overviews (ask `brain:azure:status` with `false` once per brain mount, and again on `brain:changed`) or when `view === 'system'`; `trackBrain('view-system')`. Render `<div className="brain-view brain-view-system">` like the sources view. `onOpenPage` uses the existing page-opening path (as the Sources view or search hits do), `onOpenSource` the existing source-opening path, `onOpenAzure` = `go({ kind: 'brain', brainId, focus: 'sources', source: 'azure' })`. In `store.ts` add `'system'` to `focus` and `resource?: string` with a comment. Track `system-look-inside` on going a level in and `system-open-page` on a page click.
- [ ] **Step 5:** `docs/telemetry.md`: add the four actions to the `brain.screen.action` row.
- [ ] **Step 6:** tests, typecheck, lint; commit `System map: the System view`.

### Task 5: "Runs on" in Read

**Files:**
- Modify: `src/renderer/components/brain/BrainPage.tsx` (+ its test), whatever passes it props (the Read view), `BrainScreen.tsx`

**Interfaces:**
- Consumes: `useSystemMap` (lifted so BrainScreen calls it once and passes `map` to both the Read view and `BrainSystem`; change `BrainSystem` to take `map` and `failed` as props), `kindOf`.
- Produces: `BrainPage` prop `runsOn?: { name: string; kindKey: string }[]` and `onOpenResource?: (name: string) => void`.

- [ ] **Step 1: Tests:** a page whose path is in `resourcesByPage` shows, in `brain-page-head` after the summary and tags, a `brain-chips` row labelled "Runs on" with one button per resource (icon and name), at most six and then "and 3 more" as text; no row when there are none or in the task rail (`rail`). A click calls `onOpenResource(name)`.
- [ ] **Step 2: Implement.** `kindKey` is the type of the first resource with that name. In `BrainScreen`, `onOpenResource(name)` picks the environment last shown on the map (`shellie.brain.system.env.<brainId>`) when it has that name, else the first that has it, and goes to `{ kind: 'brain', brainId, focus: 'system', resource: <key> }`; `trackBrain('system-from-page')`. Because the screen is already mounted, make sure a changed `resource` prop re-selects in `BrainSystem` (as `open.n` does for pages: carry a counter if the same resource is asked twice).
- [ ] **Step 3:** tests, typecheck, lint; commit `System map: Runs on, from a page to the map`.

### Task 6: Change note and the real-app check (done by the controller, not a subagent)

- [ ] `docs/changes/2026-12-14-brain-system-map.md`: spec, how it works, what was verified, known gaps.
- [ ] `npm test`, `npm run typecheck`, `npm run lint` on the whole tree.
- [ ] Real app on a separate data folder (`SHELLIE_USER_DATA`), a hand-made brain: (a) the sample environment written with the real renderer; (b) a real read of resource group `shellie-telemetry` in the owner's default subscription (read-only; no other group or subscription named or listed); a wiki with many pages of which two name a resource. Dark and light, 960 × 600 and wide, compared against the mock. No AI job started.
