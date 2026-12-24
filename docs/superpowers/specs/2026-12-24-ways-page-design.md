# The Ways of working page, for someone who has never seen it (2026-12-24)

## Why

The owner, on seeing the page with every part filled: "That page is LARGE can we make sure a user with no previous knowledge can work through it". They were shown a clickable mockup (https://claude.ai/artifact/UuxtyADtZuwKRN2CSVMtQC) and answered "Good", and "Ok" to the two states the mockup did not draw.

The page showed everything at once: a look with four kinds of proposals as one list of checkboxes, the training card, a week line and six stacked groups of cards with every step and figure open. Nothing said what a way is or what to do first.

## Approaches

- **A. Explain the page as it is** (an intro and tips). Cheapest; the page stays as long and as flat.
- **B. One thing at a time (chosen, the mockup).** Say what a way is, show where the person is in three steps, hand over one proposal at a time, and fold the ways into short rows behind four filters.
- **C. A wizard on first use only.** Helps once; the page a person returns to stays large.

## Design

Nothing changes in what the page can do, in the main process, or in what is stored: only how the tab is laid out. Every action that exists stays reachable.

1. **What a way is**, under the title: "A way is how a kind of work went well on this project: when it applies, and the steps. Shellie finds ways in your sessions, you decide which ones to keep, and agents get them as ideas for their next task."
2. **Three steps in a row**, each a small card with one fact and one line:
   - "1 · Shellie finds ways": how many tasks were read; when older sessions are unread, how many, with "Read them" (starts what "Start" did). While a training runs, its progress and Pause/Stop stand here.
   - "2 · You look": "4 ways wait for your look" or "Nothing waits for you"; "Nothing goes into the brain without your yes."
   - "3 · Agents use them": how many ways are given to agents; the week's line ("Last week: 1 became proven, 1 became doubtful.") when there is one.
   The step that is the person's turn has the accent outline and "your turn": step 1 when nothing was read yet and nothing waits; step 2 when something waits; none otherwise.
3. **The look, one proposal at a time** ("Your look", "1 of 4"). For each: its kind in words ("A new way", "A bot's own route", "The agent's own route", "A change to a way you have", "Ways that say the same", "From a review"), one sentence on why it is here and what keeping it does (built from what the row already knows: the work's title, the source, the label of an own route in full), then the way (when, steps, ends; for a change: as the brain has it and as proposed; for a merge: what is folded in). Buttons: **Keep it**, **Change the words first** (opens the form that exists, then keeps), **Leave it out**; and Back to the one before. The privacy line stays beside the buttons. After the last one: "You looked at everything. 3 kept, 1 left out." with **Put them in the brain** (what the look's confirm did) and **Look again**. Nothing is written before that button: a person's choices are kept as today's ticks are. Leaving the page and coming back keeps them as today.
4. **The ways as rows** under "The ways in this brain", with four filters, each with its count and one sentence that explains it:
   - **Given to agents** (proven and trying; default): "Agents get these as ideas for work that fits. A proven way went well in at least 3 accepted tasks; one being tried has not yet."
   - **Needs a decision** (costly, doubtful): "These work badly or cost a lot. Each says what is wrong and what you can do."
   - **Your rules** (pinned): "Ways you pinned. Agents follow these; every other way is an idea they may improve on."
   - **Removed** (removed, folded): "Ways you removed, or that were folded into another."
   A filter with nothing in it is shown with 0 and says so in one line. A row: the `when`, the state in plain words ("Your rule", "Proven", "Being tried", "Works, but costly", "Doubtful", "Removed"), one line of record ("Used in 7 tasks, 5 accepted", "Not used yet", "About twice the cost of similar work"). A click opens it: the steps with their "followed n of m", the figures in words with their information tips, the other-way line, and the actions that exist (Pin as "Make it a rule", Unpin as "Make it an idea again", Change, Remove, Put back). One row is open at a time.
5. **Nothing learned yet** (no ways, nothing waiting): steps as above with step 1 outlined and one button "Read my past sessions"; under the steps one line: "Shellie also learns from every task you finish with 'Learn from how I worked' ticked." No list.
6. **Nothing waiting**: no look card; the list is first.
7. The line "n situations you left out are not proposed again." with "Propose them again" moves under the list, with the line about older sessions.

Kept from the performance sweep: a row and the look's card draw only for their own draft; the badge's count call; `content-visibility` is not needed for collapsed rows and goes.

## Claude's calls, not yet the owner's

- "Keep it" on a proposal is a tick, not a write: the brain is written once, at "Put them in the brain".
- One row open at a time.
- State words on rows: "Being tried" for trying, "Works, but costly" for costly, "Your rule" for pinned. The group names Pinned / Proven / Worth trying / Costly / Doubtful leave the tab; the agents' text keeps its own headings.
- A training in progress shows inside step 1, not as a card.
