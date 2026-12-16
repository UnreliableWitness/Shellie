# Adding to a built-in kind

Step 2 of the design in `docs/superpowers/specs/2026-12-16-brain-ontology-as-text-design.md` ("Adding to a built-in kind"); step 1 is `2026-12-16-brain-ontology-as-text.md`. Until now a brain could describe kinds of its own, but could not ask more of a kind that ships with Shellie: "every decision here has an owner" could not be said.

## How it works

- **The module format gains `extend:`** (`src/shared/brainOntology.ts`): kind name, then `fields`, `required` and `incoming`, with the same meaning as on a kind. It lives in the brain's own module; `ontology/core.yaml` is not touched.
- **Only additions.** The loader (`buildOntology` in `src/main/brain/ontology/modules.ts`) merges the additions into the kind once every module is read, so the order of the files does not matter. The kind stays the other module's (`module` is unchanged) and carries `extendedBy`. What cannot be added is a problem on the adding file, and the kind keeps what it had: a kind that does not exist, a kind of the same module, a field the kind already has, a field named like a key Shellie owns, a `required` name that is neither an added field nor a relation, an `incoming` name that is not a relation. A field a built-in kind has as optional cannot be made required this way: that would change it.
- **The check, Health, the questions, the prepared list for agents** all read the merged kind, so nothing else changed there: a decision without an owner is reported as any other page that does not fit.
- **In sentences** (`src/shared/ontologySentences.ts`), an addition names the kind as its subject:
  - `A decision must also have an owner.`, `A decision may also have a note.`, `A decision must also have a weight: light or heavy.`
  - `A decision is decided in exactly one meeting.` (a relation the kind may already have, now asked for; "exactly one" and "one or more" ask, as in a kind's own block). Before this change the line was refused with "Only a kind described here can be asked for more".
  - `At least one thing is about a decision.`
  Refused with a hint on the line: a kind that does not exist; a kind of this text ("write It must have … under its first line"); a field the kind already has; the same thing said twice; something the kind is already asked.
- **The built-in text stays the built-in module**: the Built in tab shows what ships with Shellie, the additions are in the brain's own text. The right column shows the whole kind, additions included.
- **On the page**: a built-in kind the brain adds to is marked "built in, added to" in the list and counted in step 1 ("2 kinds of your own, 1 built-in kind added to"). Choosing it opens the own text on the first addition. For any built-in kind the right column has **Add to this kind**, which writes `A … must also have a new field.` at the end of the own text for the person to change, with an information icon saying what it does.
- **Accepting a proposal keeps the additions** (`moduleFromProposal`), and the file is written with `extend:` after the relations (`moduleYaml`).
- **Skills** (templates version 19): the schema's Ontology section tells the agents to read `extend:` as part of the kind. A brain on version 18 skills is offered the update as usual; its agents read the module files anyway, but nothing tells them what `extend:` means until they update.
- Telemetry: the screen action `ontology-add-to-kind` (never the kind's name); `docs/telemetry.md` is updated.
- Also fixed: in a narrow kind list a name was squeezed to one letter a line when its row had both "n don't fit" and a long mark; the marks now go to the next line.

## Verified

- `npm run typecheck`, `npm run lint` (warnings only, none new), the full `npm test`.
- In the dev app on the scratch brain of step 1 (macOS, 24 pages, a stand-in agent that fails): Add to this kind on decision; the right column following the draft (six pages would stop fitting); a refused line ("An action already has a status…") with Save off; a save of `A decision must also have an owner.` and `A decision is decided in exactly one meeting.` after the question; `extend:` in the file; "built in, added to" in the list and the count in step 1; the kind opening on the own text; "You edited the ontology" in History; the six pages under "Doesn't fit the ontology" in Health; 1440 × 900 and 960 × 600, light.

## Fixed after the review

A fresh reviewer read the commit: nothing critical or important, and these small things, fixed with a test each:

- "At least one thing is a part of it." in a kind's own block was read as an addition to a kind called "part of it" (a relation with "a" in its words).
- `extend:` under a name every object has (`constructor`) in a hand-edited file was not reported as an unknown type and left a kind without a name in the ontology.
- A kind was marked "added to" when the file named it but nothing could be added.
- Choosing a kind the brain adds to could open on another kind's first line when that kind's name starts with the same words.

## Never run for real

- Tagging pages for an added field with a real agent (the stand-in fails on purpose). Whether agents on version 19 skills fill an added field from what a page says is therefore not seen.
- A shared brain, and Windows.

## Known gaps

- **A computer on an older Shellie** reads a module with `extend:` as invalid (the module schema is strict): Health there says the module has the wrong shape, and that computer checks pages against the built-in kinds only, until it updates. In a shared brain, update every computer before using this.
- A field a built-in kind has as optional cannot be made required.
- Taking an addition away later leaves the values already written on the pages.
- A line right after a kind's first line that has the shape of an addition ("A decision may also have a note.") is read as the addition, not as that kind's description; blank lines do not count in the text.
- The right column shows the whole kind without saying which sentences are the brain's own additions.
- Add to this kind twice writes the same line twice; the check then says so.
- Asking to tag when nothing can be tagged still says "this brain has no kinds of its own" on a brain that only adds to built-in kinds.
- The placeholder "a new field" saves as a field called `newField` if left unchanged.
- Step 3 ("Think it through with Shellie") is not built; it needs its own design.
