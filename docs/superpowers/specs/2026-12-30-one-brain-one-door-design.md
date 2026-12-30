# One brain, one door

Approved by the owner on 2026-12-30: "there should be 1 brain and no distinction between this and that … the brain should be an
abstraction". They asked for the design to be written and built, and took the risk under "Going out" knowingly.

## Why

Sessions and questions could read the whole brain; bots got a copy of its pages only. Where to look for Azure facts and for what
runs was written out in four texts (the schema, the ask skill, a task's brief, the brain helper) and forgotten in a fifth place,
the bots. Every new source would need the same rounds, and one a person adds would reach nobody.

## Goals

- Every agent that reads the brain gets all of it, in the same way.
- A source is described once. No agent's instructions name a source.
- A folder under `sources/` that Shellie does not know still shows, so a later "add your own source" works everywhere.

Not a goal now: a screen to add a source, pages for Azure resources (next), the live view.

## Approaches

1. **Each agent's text names each source.** What there was. Forgotten somewhere every time.
2. **One list in `index.md`, written by Shellie from one register.** Every agent starts at the index already. Chosen.
3. **A search tool over the brain.** One door too, but another tool in every agent and bot, and bots have no tools but reading.

## The parts

- **The register** (`src/shared/brainSources.ts`): of each source its name, what it holds, when to read it, how far to trust it, and
  whether its text may leave the team. `src/main/brain/sourceList.ts` says which a brain has. Shellie's own records
  (`sources/ways/`, `sources/way-uses/`) are bookkeeping and no source.
- **The index** gets a `## Sources` list from it, with the Azure environments under Azure. It replaces the Azure heading.
- **Every text** (schema, ask skill, brief, helper, bots) says only: the Sources list tells what each holds; follow it. Skills 34.
- **The bots' copy** of the brain has `sources/` too: the texts and the pictures, not Shellie's records. A bot that is set not to
  read the brain gets none, as before.
- A brain whose index was written before this gets the list added for a brief and a bot's copy.

## Going out

What a bot may read is no longer what protects a mail; what it may write is.

- Every bot is told: use what you know from the sources, never quote a mail or a document, never name the people in it.
- `createOutbound` (`src/main/bots/outbound.ts`) stands before the tracker for all bots. Of a comment, a thread, a pull request's
  text and a page of the team's wiki it takes out what stands in the same words (eight in a row, as `withoutCopied` does) in a source that may not leave the team,
  and every e-mail address of one. What stands on the work item itself already may be said again.
- A source Shellie does not know may not leave the team.
- When the sources cannot be read, nothing is posted: the run says why.

**The risk the owner took:** what a bot retells in its own words is not caught.

## Checks

A bot's folder holds a source of every kind, an unknown one too; no text but the register names one; a comment with a copied line
loses it; an item's own words stay; the brief of a brain with an old index has the list.
