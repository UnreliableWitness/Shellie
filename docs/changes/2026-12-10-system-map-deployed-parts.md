# System map: what runs, not what is built

Reported by the owner on 2026-12-10 with a photo of a real project's map: about sixty plain squares ("Account layout", "CMS redirects", "Content block library") and no lines. "Both my projects look like this so it doesn't work at all. It's showing components but not in the sense of deployed blocks." Follows `docs/changes/2026-12-10-system-map-step-2.md` and `-icons.md`.

## Why

The map drew every `wiki/component-*.md` page as a part. In real brains most component pages are features, page types and requirements: what is built, not what runs. The mock and the test brains only ever had pages that were deployed parts, so this never showed.

## What it does

- **Only parts of the system are on the map.** A component page is a part when it says something of the system (`kind`, `part_of`, `flows`, `environments`), or when such a page belongs or sends to it. Every other component page is left off and counted ("8 pages describe features, not parts of the system").
- **A brain with only feature pages gets an explanation and one button**, "Draw the system" ("Update skills and draw the system" on older skills), instead of a wall of squares.
- **"Update the map" also draws from the brain itself.** When a person asks, the map job runs even when no repository file could be read (`/map []`), and the `/map` skill (v15) now also takes what the brain's pages and sources say: the hosting, the outside systems (an ERP, a CRM, sign-in, analytics) and what goes between them, one part per system however many feature pages mention it. The pass that runs by itself still only runs when a repository moved.
- **Skills v15** say what belongs on the map: SCHEMA.md ("the map is of what runs, not of what is built"; a feature page carries no map lines) and `/map` (feature pages never get map lines; a few big `kind: system` blocks at the top with their parts under them, outside systems beside them).
- A line's label lies along its longest level stretch and is cut to the room it has, so it no longer runs over cards. The line beside "Update the map" shows only what Shellie adds (a repository it could not read), not the agent's closing words.

## How it works

- `assembleSystemMap` (`src/main/brain/systemMap.ts`): `components` holds the parts, `others` the count of the rest.
- `SystemScreen.tsx`: the note for `others > 0` with an empty map; the count in the legend; the earlier "names these parts but not yet how they connect" hint is gone, since such pages are no longer drawn.
- `mapHooks.ts`: `promptFor` returns `/map []` for a job a person asked for when nothing could be laid out; a background job still ends with nothing to do.

## Verified

- Unit tests for the assembly, the screen's two empty states and count, the job's prompt, the skill texts.
- **A real run**, the first of `/map` with a real agent (Claude Code, the brain's default model): a brain of twelve feature pages shaped like the owner's (cart and hand-over to F&O, D365 CE integration, contact provisioning to ODS, CookieFirst, Entra External ID, Front Door, hosting) plus a sample repository. "Draw the system" gave nine blocks at the top (hosting with 8 parts, integration with 3, F&O, CE, ODS, two Entra tenants, GA4, CookieFirst), 14 flows with inferred ones dashed, environments dev, QA and production, and left the eight feature pages off. It also named four things the code and the documents disagree on in its closing words.
- `npm test`, typecheck, lint.

## Known gaps

- Inside a block where one part talks to everything (the website app), the lines are many and cross; the router gives each a lane but does not bundle or order them.
- The agent's closing questions (where code and documents disagree) are only in Activity, not on the System screen.
- A feature cannot yet be linked to the part it runs in.
- Not run on the owner's real projects, on OpenCode, or on Windows. The real run took a few minutes on a small brain; a brain with sixty pages will take longer and uses the brain's daily token allowance.
- A page that was given map lines by mistake stays on the map until someone removes them ("Something is wrong here").
