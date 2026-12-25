# The Implementer looks at the log of the running app before it builds

Release D of the factory line, first part. Spec: `docs/superpowers/specs/2026-12-25-the-lock-design.md`.

## What it does

A card on the Implementer's Overview lists the Azure environments of the brain. Each has its own switch, off at first, for
this computer; one that looks like production asks once more. With one on, another agent looks at the app's log before the
bot builds, and the builder gets a few lines about what goes wrong. The page of a build says what was asked, when, and what
was found. When it finds nothing or cannot look, the build goes on without.

## How it works

- `src/main/bots/look/`: `azureLook.ts` writes the three questions (errors, failed requests, slow calls) and reads
  Application Insights with the person's own `az` sign-in; `cleanLine.ts` takes mail addresses, long numbers, ids and
  secrets out; `lookServer.ts` is a small server on this computer with one tool, `read_log`, a new key per look and at most
  ten reads.
- The agent is started like the reviewer, on Claude Code or OpenCode: it can read the code, find and search, and use
  `read_log`. It has no command line and no tool that writes. On OpenCode Shellie's guard must be there.
- A yes is to one place: when somebody changes the subscription or resource groups of an environment in a shared brain, its
  switch is off again (`lookKey`).
- The builder is told it is a lead, not an order. Eight words in a row that were copied from it are taken out of comments
  and pull requests (`keptOut.ts`).
- The brain's learning from a build skips the looker's session (`Task.lookSessions`) and that part of the builder's prompt.

## Verified

- Tests of the pipeline, both agents' start, the switches, the page and what is kept out.
- The real OpenCode 1.19.3 with a made-up model: it had only `read`, `glob`, `grep` and our tool, and could not read `.env`
  or a file outside (`opencodeProbe.test.ts`).
- A real Claude Code run (Haiku) with the app's prompt and a made-up log: it found the fault in 8 seconds and did not follow
  an order in the log (`realLooker.test.ts`). Shellie's own Application Insights was read for real (`realLook.test.ts`).

## Known gaps

- Not yet run from a real work item to a pull request with a real log.
- The agent's own program keeps its session on this computer, with the cleaned answers in it: Shellie counts the cost from it.
- A person's name in the middle of a sentence is not recognised, so the AI can see it.
- Production is told from names (`prod`, `prd`, `production`, `live`). One with another name does not ask twice.
- Whether an app runs, and its settings by name, are in the design but not built.
- It looks once per build; Try again does not look again.
