# System map removed

The owner wants the system screen done entirely differently, so the five system-map changes are reverted: PRs #500 (System screen, step 1), #501 (Brain keeper proposals add flows), #502 (the `/map` pass over the repositories), #503 (icons per kind) and #504 (only deployed parts). Their change notes, spec and plans are gone with them; they stay in git history for the redo.

## How it works

- Everything those PRs added is gone: the System screen and its nav entry, `brain/map.json` and the `/map` job, the "map by itself" pass in the scheduler, the keeper's `sends`, the map findings in the check and the tidy, the map telemetry events.
- The skills go to **v16**, not back to v11: v16 has the v11 text. A brain that took v12-v15 then gets the update offered and gets the map-free skills back; dropping the number would have left those brains on the map skills for good, and a shared brain on v15 would have read as made by a newer app.
- The skills update now also removes skill files the app no longer has (`RETIRED_TEMPLATE_PATHS` in `src/main/brain/scaffold.ts`): `.claude/skills/map/SKILL.md` and `.opencode/command/map.md`, in the same commit.

## Verified

- `npm run typecheck`, `npm run lint` (one existing warning) and the full `npm test` pass; a new test checks the update removes the retired `/map` files and leaves a clean tree.

## Known gaps

- What the map already wrote into a brain stays: map lines in `component-*` page headers (`kind`, `part_of`, `flows`, `environments`), `repo:` citations, `brain/map.json`, the `.map/` line in `.gitignore`. Nothing reads them any more; they are plain text in the brain.
