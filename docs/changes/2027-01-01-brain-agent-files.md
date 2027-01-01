# What an agent takes as instructions in a brain is a person's

A brain can hold files that an agent reads as instructions. Only a person writes those: no job and no dream makes, changes or removes one in a brain.

## How it works

- The names are one list, `INSTRUCTION_FILES` in `brain/templates.ts`: `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `AGENTS.override.md` and `CONTEXT.md` (an old name that OpenCode still reads). They count at any depth, in any letter case and in look-alike letters. `.claude/` and `.opencode/` were closed to jobs already.
- Jobs: the names are part of `JOB_NEVER_WRITES`, so the rules for Claude Code, OpenCode and Codex, and Shellie's `remove_file`, all have them.
- Dreams: they are closed in the brain's `wiki/`. For a repository a dream still proposes changes to them.
- A person's own file stays as it is, can be read by a job and works as before. It can be a link to another file in the brain, such as `CLAUDE.md` to `AGENTS.md`.
- What a job also leaves alone: `SCHEMA.md` at the top of the brain (`JOB_ONLY_READS`), and `.gitattributes` and `.gitignore` at any depth. Shellie still writes its own, and a person can change all of them.
- The copy of the team's wiki in `sources/wiki/`: a page or folder whose name there would be one of these, or an agent's own folder, gets another. `CLAUDE` is `CLAUDE.page.md` and `.claude/` is `_claude/`. `copyNames` in `brain/wikiCopy.ts` gives the names, for Azure DevOps and Confluence; two pages never get one name. The page's title, its link to the wiki, its pictures and the links between Confluence pages stay right. A copy that is there already is put right at its next refresh.
- What a bot gets of the brain, and the wiki that the Wiki keeper reads, get their names from the same function.
- A page with one of these names that the Brain keeper or a dream proposes is refused, when it is proposed or when it is accepted.
- The settings in the brain's folder did not change, so no brain asks for "Update skills".

## Also

- A page cannot have one of these names, such as `wiki/claude.md` or `wiki/context.md`. `wiki/claude-code.md` can. A page that has such a name already stays, and a person can change or rename it; jobs and dreams leave it alone. Each job that writes is told to use a longer name.
- In a shared brain, the names in the copy of the wiki are put right when it is refreshed. Everyone who shares the brain should update Shellie.

## Verified

- On macOS, with the real Claude Code 2.1.358 and OpenCode 1.19.3 and a stand-in for the model: `SHELLIE_BRAIN_PROBE=1 npx vitest run src/main/brain/jobLimits.test.ts` for jobs, and `src/main/bots/opencodeLimits.test.ts` for jobs and dreams on OpenCode (how to run it is in the file).
- `brain/codexBrain.test.ts`, `brain/jobs.test.ts`, `brain/jobTools.test.ts`, `dreams/claudeDream.test.ts` and `dreams/opencodeDream.test.ts`.
- For the names in the copy of the wiki: `brain/wikiCopy.test.ts`, `brain/confluence/read.test.ts`, `bots/brainFolder.test.ts` and `bots/merged/merged.test.ts`; and once with the same two agents, in a terminal and in every kind of run: no page of the copy reached the model as an instruction.
- For proposals: `bots/keeper/report.test.ts`, `bots/keeper/store.test.ts` and `dreams/toBrain.test.ts`.

## Known gaps

- Not run on Windows.
- A link in the text of an Azure DevOps page to a page whose file got another name is not changed. Neither is a link or a source in a brain page to a page of the wiki that got another name: "Health" can show it as a link that leads nowhere.
- In what a bot gets of the brain, a page such as `wiki/context.md` has another name. The index and the list of related pages have the new name, links in other pages do not.
- Codex and OpenCode can be set to read files of other names as instructions. Shellie does not know those.
