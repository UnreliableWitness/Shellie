# System screen removed

The owner asked to remove the System screen: the System tab in a brain that drew what Azure runs as a map (PR #524, `2026-12-14-brain-system-map.md`). That note, its spec, plan and mockups stay as history.

## What is gone

- The System tab and its view, with the route to it (`focus: 'system'` and `resource` on the brain screen).
- The bridge with the pages: the "Runs on" chips under a page's title in Read, and the pages that name a resource in the map's details.
- The map data: the `brain:azure:map` channel, the map building in `src/main/brain/azure/` (`map.ts` and its part of `service.ts`) and `src/shared/brainSystemMap.ts` (the matching of resource names to pages; nothing else used it).
- `src/renderer/components/brain/system/` entirely, the telemetry actions `view-system`, `system-look-inside`, `system-open-page` and `system-from-page`, and the styles and colour tokens only the System map used (resource families, environment switch, points-at arrows, outside cards, Runs on chips).

## What stays

- Reading Azure into the brain: Sources › Azure, the files in `sources/azure/`, the read, its status and its run log are as they were. Files a read already wrote stay; nothing is migrated.
- The Ontology tab, which was built on the System map's canvas, draws the same markup as before. What it needs moved to `src/renderer/components/brain/map/`: `MapCanvas`, `KindIcon` and the layout types (`mapLayout.ts`). The canvas lost what only the System map drew (outside cards, bundles, frames that can be selected, the other arrow kinds). Its `brain-system-*` class names are kept, so no style of the Ontology tab changed.
- The small tags for a page head's chips (the rule #524 added for Runs on) stay: the Sources chips there use them too.
- Two leftovers of #524 are kept on purpose: the `brain:azure:overviews` channel (files only, no caller in the app now) and the extra fields `parseOverview` and `parseResourceFile` read (subscription, resource groups, not readable, failed, Properties). They belong to the Azure files' format and are tested there.

## Verified

- `npm run typecheck`, `npm run lint` (warnings only, none new) and the full `npm test` pass.
- The Ontology tests pass with their expectations unchanged but for the removed fields (`id` on frames, `outside` on cards).

## Known gaps

- Not looked at in the running app: the Ontology tab is checked by its tests only.
- The System view kept the environment last shown in localStorage (`shellie.brain.system.env.<brain>`); the key stays where it was written and nobody reads it now.
