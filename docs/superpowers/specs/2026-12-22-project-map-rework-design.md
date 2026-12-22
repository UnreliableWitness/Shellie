# The Project screen's map, reworked

Approved by the owner on 2026-12-22 ("yes go with this please") from the canvas https://claude.ai/artifact/XMCcF5asyKB6RrgP2CvpMz. It follows `docs/changes/2026-12-21-brain-project-screen.md` (#606).

## Why

The owner sent a photo of the screen on Windows with a real project (DXP, 6 parts) and said it "looks terrible". The faults seen there:

- The ready list is a bare column of sentences with no marks. "Check this yourself:" stands three times. Names are lower case there ("dxp.preprschema") and capitalised on the map.
- The map's curved lines knot between the columns. A pair of parts related both ways gets two lines. Each relation shows twice in "How it fits".
- Card lines are cut after a few words.
- "What it reads and costs" and "Suggestions wait on 2 parts. Dismiss all" float on their own.
- "Finish its open task first, then Shellie can keep it." says nothing to a reader.
- The detail beside the map leaves the lower right empty. The owner wants the diagram to use the full width.

## Approaches

- **A, chosen by the owner.** Keep the columns. Draw only the chosen part's lines, one per pair of parts. Related cards say how they relate; the others dim.
- B. No lines: the chosen part lights up its related parts. Loses the picture, which people like.
- C. A routed graph like the Azure system map. More work and still busy with many relations.

Then the owner chose the diagram at full width, with the chosen part's detail under it (not beside it, not a sliding panel).

## What a person sees

**This computer, when there is nothing to do.** One status line: a green mark, "This computer is ready for DXP." and, when some things are the person's to check, "3 things to check yourself:" with each thing as a small tag (its tool and version range, e.g. "Aspire.AppHost.Sdk 13.4.6 or newer"). At the end: "Show what was checked (N)" and Check again. The fold shows every checked line in a grid, each with a mark (a check for fine, a question mark for could not check, a person-check mark for yours), and the info sentence under it. Names in these lines are the parts' names as the map shows them. With to-dos the cards stay as today.

**Shellie's questions.** One line replaces the floating ones: "Shellie has a question about 2 parts: LCNX.ODS.Fabric and DXP.PreprSchema." Each name is a button that chooses the part. At its end: "What it reads and costs" and "Dismiss all" (with its ask in place, as today). Running, refused and failed states keep their words in the same line.

**The map, full width.** The map takes the screen's full width. Only the chosen part's lines are drawn, for any number of parts. Two parts related both ways (or twice) get one line: solid if any of the relations is "needs it to work", its arrow by the relation that decided the style. Parts related to the chosen one carry a tag in the accent colour: "DXP gets its data from it" or "It looks things up in DXP". Parts not related dim. Each card shows two lines of what the part does. The legend adds "Lines show for the chosen part only."

**The chosen part, under the map.** Full width. On top: its name, what it does, Change, Start a task, its flag, the questions, and what is wrong with its page. Under it three columns (one under another when narrow):

1. The facts: What we do, Needs, Here, Address, Main branch; then Open its page.
2. How it fits, in groups: "Needs to work" (gets its data from, cannot work without), "Looks things up in", "Others that use it" (each other part that points at it, in a sentence), "Examples" (shows how to use, either way, one sentence per other part). No sentence shows twice. Then "What the brain knows about it".
3. On this computer: download, Use another folder, the kept local files, Leave out. The open-task line reads: "This part is in a folder of your own. Shellie can keep its own copy once its open task is finished."

"How Shellie runs it" stays a fold under the three columns, and Change's form still takes the detail's place.

## What stays

The page formats and keys, every save rule, the first-time screen, the column rule (`partColumns`), the keyboard moves, the screen reader's list of all relations, the many-parts scroll, Home's `part` prop, telemetry names.

## Left to the builder

The exact marks, colours (theme tokens only, no colour literals), spacing and breakpoints; how the questions line is laid out at narrow widths.
