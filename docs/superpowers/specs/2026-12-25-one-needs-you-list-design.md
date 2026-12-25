# One list of what needs you

Date: 2026-12-25. Step 3 of `docs/superpowers/plans/2026-12-25-one-story.md`. The owner answered its two open
questions on 2026-12-25 (see Decided).

## Why

Point 5 of the story: one list says where a person is needed. Today the app keeps that list in several places, each
built from its own data:

| Where | Built by | Holds |
| --- | --- | --- |
| Home, "Needs you" | `src/renderer/home/needsYou.ts` | refused tokens, capture off, tasks, pull request reviews, dreams, long reads, release news |
| The nav, "For you" | lines of its own in `TaskNav.tsx` | dreams to review, unseen answers, a running dream, a brain to join |
| A brain's Home | `components/brain/home/homeWaiting.ts` | conflicts, Brain keeper proposals and questions, a structure proposal, page links, unread files, the daily limit |
| Bots, "Needs you" | `components/bots/WaitingList.tsx` | bot state lines, fixes, keeper proposals and questions, Implementer questions and builds |
| Dreams, "Needs you" | `DreamsScreen.tsx` | results, branches without a task |
| The brain's tabs | badges | Home, Add, Ontology, Ways of working |

The result: a conflict shows in six spots, and a way of working that waits for a look, a command that waits for this
computer's yes, and a bot's question that is not tied to a task show on no shared list at all. For a dark factory
this list is the only desk a person works at, so it has to be complete and it has to say what stands still until
someone answers.

## Goals

- Everything that waits for a person is one kind of thing, built in one place, and Home's "Needs you" shows all of it.
- A brain's Home, the Bots page, the Dreams page and the nav show the same things filtered, so a count is the same
  wherever it appears.
- A thing says whether unattended work stands still until it is answered. Those come first.

Non-goals: changing where a thing is answered (Settle, a bot's card, a dream's page and the Ways tab stay); a team
view of what waits for colleagues (see Open); notifications outside the app.

Anti-goal: a longer Home. The list shows what holds work up, then the rest folded by project.

## The model

`NeedRow` in `src/renderer/home/needsYou.ts` is the base and stays the name. It gains:

- `project`: the connection id it belongs to, or null (this computer, the app).
- `brainId`: the brain it belongs to, or null.
- `from`: `'person' | 'bot' | 'brain' | 'dream' | 'shellie'`: whose work it is about.
- `holds`: null, or a short text saying what stands still until it is answered ("The Implementer waits to build
  #412", "No bot runs on this computer").

and these kinds beside today's six:

| Kind | One row per | Opens | Holds work up |
| --- | --- | --- | --- |
| `conflict` | brain with conflicts (with the count) | Settle | no |
| `proposal` | brain with Brain keeper proposals or questions | the Bots page's card | a question: yes, that item's work |
| `structure` | brain with a structure proposal | the Ontology tab | no |
| `links` | brain with page-link questions | brain Home's questions | no |
| `ways` | brain with ways to look at | the Ways of working tab | no |
| `bot` | bot question, build to look at, fix waiting for a push | its card on Bots or its task | yes |
| `command` | repository whose commands wait for this computer's yes | the review | yes: tasks and bots on that repository |
| `approval` | agent run waiting for a yes on UAT or Production | the task | yes: that run |
| `computer` | this computer's check, when something a project needs is missing | This computer | yes: what the missing tool blocks |
| `limit` | daily limit or monthly budget that stopped unattended work | AI and cost (step 5; until then where the limit is set) | yes |

What only tells and asks nothing (unread files in a brain) is not a row here; it stays on the brain's Home.

## Where it is built

One hook, `useNeeds()`, in `src/renderer/home/`, replaces the gathering inside `NeedsYouCard.tsx`. It reads what the
window already holds or already asks for (task signals, dreams, reading, bots' state, each project brain's
conflicts, keeper file, ontology proposal, link questions and ways count, the commands gate, the computer check)
and hands back `NeedRow[]` through `needsYou()`, which stays a pure function and the place every rule is tested.

No new store and no new polling: each source keeps its own hook; `useNeeds` only joins them. Where a source is read
today only while its screen is open (a brain's conflicts, the ways count, the keeper file), main gets one light call,
`needs:brains`, that answers the counts for all brains of the open projects in one go and sends `needs:changed`
when one moves.

## Where it shows

- **Home, "Needs you":** rows that hold work up first, each with its `holds` line; then the rest. With more than
  eight rows the other projects fold into one line each ("acme/Shop · 4 things"); the project in front stays open.
- **The nav's "For you":** the first three rows of the same list and "n more" to Home. Its own lines go.
- **A brain's Home:** the rows with that `brainId`, as its questions; the Home tab's badge is their count.
- **Bots, "Needs you":** the rows with `from: 'bot'` of the project. **Dreams:** those with `from: 'dream'`.
- A row is answered where it is answered today; answering removes it everywhere at once because there is one list.

## Rules

- One row per thing, with a stable `key`; a place that shows the list never builds rows of its own.
- Order: rows that hold work up, oldest first; then by kind in the order of the table, oldest first.
- Only release news and a dream ("Not now") can be put away, as today.
- Telemetry: `home.clicked` keeps its `band`; a new property `kind` says which kind of row was opened, and a new
  event `needs.shown` (count, how many hold work up) is added to `docs/telemetry.md`.

## Claude's calls

- A row per brain for conflicts, links and ways, not one per conflict: Home stays short and the brain keeps the
  detail.
- The nav's heading "For you" becomes "Needs you", as `docs/words.md` names the list.
- The folded part is per project, not per kind.

## Decided by the owner (2026-12-25)

1. A colleague does not see what waits for someone else: no team view ("no").
2. Home folds the list ("fold"): up to eight rows show as they are; from nine on, what holds work up and the rows of
   the project in front (and of no project) stay open, and every other project is one line that opens (`foldNeeds`).

## Steps

1. The model and `useNeeds`, Home on it, with the kinds Home has today (no visible change; tests pin the rows).
2. The brain kinds and `needs:brains`; a brain's Home and its badge read the list.
3. The bot, command, approval, computer and limit kinds, with `holds`; the Bots and Dreams pages and the nav read
   the list.

## As built

All three steps are in the app. What differs from the above, and why, is in
`docs/changes/2026-12-25-one-needs-you-list-everywhere.md`: rows carry no `from` or `brainId`, there is no
`needs:brains` call and no `needs.shown` event, and the nav leaves out what it already says.
