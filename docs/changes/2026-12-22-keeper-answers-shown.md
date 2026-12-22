# What became of a Brain keeper's proposal

The owner saw runs that said "Proposed a change to the brain" but nothing under "Needs you", and could not tell who had answered. A run's line was frozen at what the run did, its page said "It waits for you on the Bots page" for ever, and no screen said who accepted or declined.

## What changed

- **A keeper's run says what became of what it made.** The runs list adds "waits for an answer", "accepted by Jan Maes, 21 Dec", "declined by …: reason", "answered by …", "set aside by …", or "not in the brain any more". It is read from `brain/keeper.json` each time (`keeperAnswerOf`), so runs from before this release say it too. When the file cannot be read (a newer Shellie wrote it) nothing is claimed.
- **The run's page answers it.** A proposal or question that waits shows its card there (Accept, Edit, Decline), the same card as on the Bots page. The page is read again once it no longer waits, also when a colleague answered.
- **The brain's history** says "accepted the Brain keeper's change to orders, from #7" instead of "changed the keeper, wiki/orders.md from #7 bot", for old accepts too. A decline is told as well, from this release on: its commit is now `Brain: keeper declined, <page> from #<item>`. An older Shellie does not show that commit.
- **The brain's Home** counts the keeper's questions, not only its proposed changes, in the row of what waits and on the Home tab.
- **The project's page** says "2 things wait for you." with Show above the bots, for proposals, questions and fixes.

## Known gaps

- Declines from before this release are not in the history; their runs say who, on the computer that ran them. Answers to questions are not in the history.
- A shared brain that folds several commits into one before sending ("changed pages") loses the accept's own line in the history; the run still says who.
- A practice run's proposal still cannot be put to the team without running it again live.
- "Not in the brain any more" says that a proposal is missing, not why.

## Verified

Unit and screen tests only. Not run against a real brain with a live keeper, nor on Windows by hand.
