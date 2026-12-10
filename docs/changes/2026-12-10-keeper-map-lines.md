# The Brain keeper keeps the system map

Follows `docs/changes/2026-12-10-system-map-step-1.md`. Asked by the owner on 2026-12-10: "we do have a brain keeper bot which would help with this", then "sure yes, good idea" to letting its proposals carry map lines.

## Why

The system map is drawn from the header lines of the component pages. The keeper reads closed work items and their merged pull requests, but was told never to touch a page's header, so what it learned ("the Order API now sends order events to a queue") reached the page's text and never the map.

## What it does

A keeper proposal for a component page (`wiki/component-*.md`) may carry `sends`: up to five flows, each to another component page, with a few plain words for what travels and optionally how. The proposal card says "Also adds to the system map: sends order events to component-queue". When a person accepts, Shellie writes the flows into the page's `flows` header lines in the same commit as the text change. The agent still never writes a header itself.

## How it works

- `KeeperProposal.sends` (`src/shared/botKeeper.ts`), optional: older Shellies read the file as before.
- `checkKeeperReport` (`src/main/bots/keeper/report.ts`) refuses the whole proposal ("map lines that cannot hold") when a line names a page that is not a component page that exists, names the page itself, has no plain words, has words shaped like a key or a setting, or there are more than five, or the page is not a component page.
- `addSends` (`src/main/bots/keeper/mapLines.ts`) adds the flows to the header with the `yaml` document model: other lines, their order and comments stay, a flow the page already has is not written twice, a page without a header gets one. A header that cannot be read makes the accept come back as "the page changed" and nothing is written.
- The instructions (`prompt.ts`) explain when to add `sends` and that the changed passage must say the same in words.

## Verified

Unit tests for the check, the header writing, accepting (one commit with the page and the keeper file), the card and the instructions. `npm test`, typecheck, lint.

## Known gaps

- No real keeper run has produced `sends`: whether the agent uses it well is unseen.
- The keeper only adds flows. It does not remove one, set a part's kind or parent, or record environments; a new component page it proposes still has no header (Health and the tidy pick that up).
- A colleague on an older Shellie who accepts such a proposal applies the text and not the map lines. An older Shellie that rewrites the keeper file for another reason also drops the `sends` of open proposals.
- The card names the other part by its file name, not its title.
