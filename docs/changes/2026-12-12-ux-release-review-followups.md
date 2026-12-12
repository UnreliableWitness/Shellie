# UX release review: the follow-ups

What the release review's first change (`2026-12-12-ux-release-review.md`, PR #510) listed as open, done here.

## How it works

- **A search hit above a brain page's first section** goes to the top of the page again. Its anchor is the title's, and the title is no longer in the body (the header shows it): a place that is not in the body now scrolls to the page's top bar.
- **A mistyped project on Connect** says `Azure DevOps has no project named "…" in that organization. Check the name.` instead of `Not found: /_apis/projects/…`; a 404 on the sign-in call while saving says the organization sentence. Nothing is saved in either case.
- **An own price for a model the official rates have come to know** is dropped when the settings load (`withoutCovered` in `priceBook.ts`), and the settings are saved without it. The official rate already applied to new requests; Settings kept listing the own one as theirs.
- **Every notice from main that leads somewhere** ("Open setup", "Open the task", "Open Settings") now leaves after 30 s unless the pointer or the focus is on it. What main reports this way also stands on the page it leads to. A brain's answer notice still stays until it is opened or dismissed.
- Five test files no longer use `claude-fable-5-2` as their example of a model without a price (`claude-fable-5-9`).

## Verified

- `npm run typecheck`, `npm run lint`, the whole renderer and main test projects. Each change has a test that failed first.
- In the dev app, for this change and for PR #510's fixes that had only tests: on a fresh data folder the Bots page and "Let this computer run the bots" say a project is needed; a wrong organization on Connect gives the sentence (Azure DevOps does answer 404 there); a notice marked as fading is gone after 30 s. On the seeded data in the dark theme: Sprint and the Project page at 960 × 600, the Ask starters, Share.
- The Claude Fable 5.2 and Mythos 5.2 prices were checked against Anthropic's pricing page on 2026-12-12: $8 input, $10 five-minute cache write, $0.20 cache read, $40 output; fast mode $16 / $80.

## Known gaps

- Records priced earlier with an own price that is now dropped keep that price; only new requests get the official rate.
- Windows was not run.
- Left as they are, on purpose: the task's name only in the left list and Finish and Discard on the current row (the owner's earlier choices); Finish task's 760 px column; Explore's light theme (ink on the page, by design); the terms in Brain › Add's right column, which have their "?" help; Home's pull request titles with the work item number `prTitle()` wrote; Dream setup without a preselected limit.
