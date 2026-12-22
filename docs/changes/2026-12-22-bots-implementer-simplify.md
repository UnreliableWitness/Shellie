# Bots: the Implementer's code made simpler

A quality pass over the Implementer (`docs/changes/2026-12-22-bots-implementer-asks.md`), with no change in what it does, says or writes.

- **One place per rule.** The tags of a bot's kind (`kindTags` in `botTags.ts`), the key of a run or an item (`jobKey` takes a run as it is), whether a check came to questions (`isAsking`), and the tags that end a check (`DONE_WITH`). The run's page no longer compares its own words to find out what came of a check.
- **Less left over.** An item the look hands on carries only what is read from it, and the repositories to work in are read once before a run instead of read again to find their folders. The guard that the run gets no other repository stays.
- **Fewer requests.** A look asks for the states of a work item type once, and a practising bot that posted no question does not search for answered ones.
- The other bots' reports use the same two small helpers instead of a copy each.

Left alone: asking about every repository's visibility before a run, also when several are in one project, and reading all items again after something changed here. Both cost a few requests and are the safe side.
