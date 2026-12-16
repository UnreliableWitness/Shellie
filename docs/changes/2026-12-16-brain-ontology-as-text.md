# The ontology as text

The owner found the Ontology tab unclear: three sets of kinds drawn as a map (pages, "facts inside pages" that held nothing in their brain, the brain's own), no way to see how the ontology comes about, and no way to define a kind by hand. They asked for a simpler view with a text editor at its centre. This is step 1 of the design in `docs/superpowers/specs/2026-12-16-brain-ontology-as-text-design.md` (plan: `docs/superpowers/plans/2026-12-16-brain-ontology-as-text.md`, mock: `design/mockups/brain-ontology-text/Main.dc.html`). The earlier notes (`2026-12-14-brain-ontology.md`, `2026-12-15-brain-ontology-for-agents.md`) still describe the modules, the check, proposals and tagging; only what follows changed.

## How it works

- **Sentences, not YAML.** The module files (`ontology/core.yaml`, `ontology/<name>.yaml`) stay what the agents and the check read. `src/shared/ontologySentences.ts` writes a module as a fixed set of sentence shapes (`A supplier is a page, in files named supplier-*.`, `It must have a contact.`, `It delivers to any number of components.`, `Question: … Counts each … that … nothing.`) and reads them back; no AI is involved. A line it cannot read gets a hint on that line. A module is *sayable* when writing and reading it gives the same module back; one that is not (a field or relation name the grammar cannot carry, a description with a line break, values with a comma) is edited as the file itself, with a line saying so.
- **The page** (`src/renderer/components/brain/ontology/`): the three steps of an ontology, always shown with where the brain is in each (Describe, Check, Tag); one list of kinds marked built in, yours or a fact in a page, with counts and what does not fit, the unused built-in kinds and the relations folded below; the text in two tabs (the brain's own to edit, the built-in ones to read) in Monaco (`SentenceEditor.tsx`, a plain text box until Monaco loads); and "What Shellie makes of it": for the chosen kind its sentences, how many pages or facts there are and per page whether it fits, each row opening the page.
- **A draft is checked as you type** (`brain:ontology:check`, 400 ms after the last key): Shellie builds the ontology from the draft in memory (`buildOntology` in `modules.ts`) and runs the same check as Health, so the right column and the steps show the brain as it would be, and how many pages would stop fitting. Nothing is written.
- **Save** (`brain:ontology:save`, `src/main/brain/ontology/edit.ts`) writes the module with its version raised by one, in one commit `Brain: ontology edited` made as the person. It is refused, with the reason under the button, while a proposal waits, while the file has an uncommitted change, when a line cannot be read, when nothing changed, or when the result would not be a valid ontology. When pages would stop fitting, the page asks first. The save starts a new generation exactly like an accept: Take back in Health puts it back, History says "edited the ontology".
- **Tagging after a hand edit is a person's choice.** A save marks every page as offered, so nothing is waiting and no agent starts. Step 3 offers Tag pages with two choices, each with what it reads and costs: the pages that do not fit, or all pages (`brain:ontology:tag`, `queueTagging` in `pass.ts`). Accepting a proposal still tags by itself, as before.
- **A proposal is shown as text**: each proposed kind is a block of the sentences it would add, under the own text, with Keep, Drop and Same as; choosing one shows what Shellie found. The own text is read only until the proposal is accepted or dismissed.
- **Health**: a page under "Doesn't fit the ontology" has Open its kind, which opens the tab on the kind that page does not fit.
- **The map is gone**: `components/brain/map/`, the ontology layout, icons and details bar, their styles and tokens, and the fields of the tab's data only the map drew (`lines`, `hiddenCoreKinds`, a question's `kinds` and `lines`). The data gained each kind's `sentences` and `used`, per-page `issues`, and every relation as one sentence.
- Telemetry: `brain.ontology` gained `edited` (counts of own kinds and relations) and `tagAsked` (`unfit` or `all`); the screen actions are `ontology-kind`, `ontology-edit-save`, `ontology-tag`, `ontology-show-file` (`ontology-look-inside` is gone). No name or text is sent. `docs/telemetry.md` is updated.

## Departures from the mock

- "Think it through with Shellie" is not there: it is step 3 and gets its own design. Step 2 (`extend:` for built-in kinds) is not built either; a built-in relation can already be required for an own kind in a sentence.
- Health passes the page, not a kind: a finding carries no kind name. The tab opens the first kind that page does not fit.
- Tag pages is offered whenever this computer keeps the brain, the text is saved and nothing is tagging, not only right after a save.
- The kinds have no icons in the list (the mock has none); a module's `icon:` is kept and reads `Icon: x.`.
- A hint line under an empty own text, a `Saving…` note and Undo changes were added.

## Verified

- `npm run typecheck`, `npm run lint` (warnings only, none new) and the full `npm test` pass. The sentence round trip is tested on 200 generated modules and on the real built-in module.
- In the dev app on a scratch data folder (macOS, a hand-made brain of 24 pages, dark and light, 1440 × 900 and 960 × 600): the steps and the list; a refused sentence with its hint; a draft that makes two pages stop fitting, the question, Save anyway and the commit; the file shown; a second save merging fields into one sentence; "You edited the ontology" in History; Open its kind from Health; a hand-written proposal as text, a broken one's notice, Accept, and the accepted kind appearing in the text; Tag pages for the pages that do not fit with a stand-in agent that fails (22 of 24 marked done, the two pages offered, the failure recorded).
- That check found and fixed: after a hand edit the page said every page was "not tagged yet" with Continue (a save now marks the pages as offered); nothing said a save was running; an empty own text gave no way in.
- During the check the accept started a tagging batch with the real Claude Code agent before the app was stopped. It changed no page; its token use was not measured.

## Never run for real

- Take back of an edit in the app (the offer was seen; the logic is tested).
- Tag pages with a real agent, and "All pages".
- A module the sentences cannot say, edited as the file in the app (tested only).
- A shared brain, a member's computer, Windows, OpenCode.

## Known gaps

- What does not fit is said in the check's words (`The field "contact" is required for "supplier" and missing.`), not in the sentences' words.
- Take back's refusal still says "since the ontology was accepted" after an edit.
- A save made right after the app starts can take a few seconds (it waits its turn behind the brain's other git work); the call itself takes about 60 ms.
- A page that fits no kind is not counted anywhere; "All pages fit" means no finding.
- The first-time line still says Shellie proposes once the brain has 20 pages, also on a brain that already has them and waits for its first pass.
- Renaming a kind in the text is a new kind to Shellie: pages of the old kind are not carried over.
- The text is in the editor's fixed-width font.
