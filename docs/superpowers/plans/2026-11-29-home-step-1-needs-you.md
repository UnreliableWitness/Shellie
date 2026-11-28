# Home and Project, step 1: Needs you

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Everything on Home that waits for the owner is one list at the top, most urgent first, each line with
one button; the bands it replaces leave Home.

**Spec:** `docs/superpowers/specs/2026-11-28-home-project-ordered-design.md`, "Needs you" and "Settled after the
builder's read".

## Rulings for this step (the spec is the authority; these narrow it)

- The nav's For you block keeps its own lines this step (dreams to review, the running dream, a brain to join,
  asks that ended unseen); taking the Needs you list as its source comes with step 2, when Home's other columns
  land. Cost: two lists that agree on dreams but not yet on reviews.
- An update ready to install stays a notice only (it is one today); no row.
- The switched-off dream notice keeps its own card above the list.
- Brain rows this step: the reading nudge only. Conflicts and a colleague's arrivals need a call per brain; they
  come with Project (step 3), where the brains are read anyway.

## Task 1: `needsYou` (pure)

`src/renderer/home/needsYou.ts`: `needsYou(input): NeedRow[]`.

- `NeedRow = { key; kind: 'shellie' | 'task' | 'review' | 'dream' | 'brain' | 'news'; text; since: string | null;
  to: NeedTo; action: string; dismissable: boolean }`, `NeedTo` a plain object (settings, task, url, dream, brain,
  news) so the list is data.
- Order: kind as listed, then oldest `since` first, rows without a time last within their kind.
- Inputs: refused connections, capture-off reason, waiting tasks (`taskSignal` state `waits` or `merged`, with its
  story), reviews (`HomeConnection.reviews`), open dream results not hidden, brains with something to read, the
  What's new card.
- Tests: each kind's words and action; the order; nothing in, nothing out.

## Task 2: the card on Home

`src/renderer/components/home/NeedsYouCard.tsx` with `useNeedsYou()`: one card, "Needs you · n", up to five rows
and "n more"; with nothing, one line "Nothing needs you". A row: kind word, sentence, how long it waited (when
known), its button; × on news and dreams (What's new saved as seen; a dream hidden as "Not now" did). "Show" on
news unfolds the notes with the link to the release page.
Home loses `WhatsNewBand`, `AwayBand` (its switched-off notice stays), `ReadingBand`, the Reviews half of `PrBand`
(My pull requests and Team reviews stay), and the refused-token lines. During first run (Get started showing) the
card is not shown.

## Task 3: the change note, the app, the review, the release
