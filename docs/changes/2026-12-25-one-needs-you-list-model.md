# One list of what needs you: the model, the brain's questions on Home, folding

Step 3, parts 1 and 2 (Home's side) of `docs/superpowers/plans/2026-12-25-one-story.md`. Design:
`docs/superpowers/specs/2026-12-25-one-needs-you-list-design.md`; the owner answered its two questions on
2026-12-25: no team view, and Home folds.

## What changed

- **Home's "Needs you" lists what the brains of the project in front ask**, one row per brain and kind: places
  where documents disagree (to the brain's Home, where Settle opens), the Brain keeper's changes and questions (to
  Bots), a proposal for what the brain keeps track of (to Ontology), pages Shellie could not place with a part (to
  the brain's Home), ways of working that wait for a look (to the Ways tab). Until now a waiting way showed on no
  shared list, and Home had none of these.
- **Home folds a long list.** Up to eight rows show as they are. From nine on, what holds work up and the rows of
  the project in front stay open, and every other project is one line ("acme/Shop · 4 things") that opens. This
  replaces "five, then n more".
- **A row can say what stands still until it is answered** (`holds`), shown under its text, and such rows come
  first. Today only a refused token has one.
- Under it: a row (`NeedRow`, `src/renderer/home/needsYou.ts`) says whose work it is about (`from`), its project and
  its brain; `useNeeds` gathers the list and `NeedsYouCard` only shows and acts on it; `useBrainNeeds` counts a
  brain's questions with the calls its own page makes (conflicts, ontology status, link questions, ways count) and
  the project's bots, again two seconds after the brain changes; `needsOfProject`, `needsOfBrain`, `needsFrom` and
  `foldNeeds` give a place its part.

## Claude's calls

- The brain rows are counted for the project in front only, not for every project: each brain costs four small
  calls, and Home is about the project in front.
- No brain row says it holds work up, also not a Brain keeper question (the design had guessed it does): nothing
  waits on the answer.
- All five brain kinds carry the label "Brain".

## Verified

`npm run typecheck`, `npm run lint`, the Home tests. New tests in `src/renderer/home/needsYou.test.ts`,
`components/home/NeedsList.test.tsx` and `NeedsYouCard.test.tsx`. Not seen in the running app: the `holds` line's
look and the folded lines are untested by eye.

## Known gaps (part 3 and the rest of part 2)

- The nav's "For you", a brain's Home, Bots and Dreams still build their own lists; they are to read this one.
- No rows yet for a bot's question or build, commands that wait for this computer's yes, a production approval,
  this computer's check, or a limit that stopped unattended work.
- The design's `needs.shown` event is not built; a row's click is `home.clicked` with `needs-<kind>`, and the new
  kinds are listed in `docs/telemetry.md`.
