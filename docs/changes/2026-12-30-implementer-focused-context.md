# The Implementer's context: measured, and the brain in one place

Asked by the owner: what keeps the Implementer's context focused. Much of what goes in was small already, but nothing said how
full a context gets, and the builder was told of the brain in two places. No separate spec.

## What changed

- **The largest context is kept and shown.** Per round and part (finding the cause, building, tidying up, reviewing) Shellie keeps
  the largest input of one request. The steps of a build say "largest context 142K tokens", with each part behind the `?`.
- **The brain in one place.** The builder got a copy of the brain beside the real folder that `task.md` names. The copy is gone:
  its prompt points to `task.md`, which lists the closest pages. The reviewer, which may not read `task.md`, keeps its copy.
- **Read less of it.** The prompt said to read the brain pages first. It now says to open only a page the work touches, and to
  ask the brain agent any wider question: that one reads in a context of its own.
- **The brain agent on OpenCode too.** Only Claude Code's builder had it. OpenCode's gets a `brain` helper that can only read, on
  the build's own model.

## How it works

`Listener.peak` (`buildCli.ts`) looks at the agent's own requests: input, cache reads and cache writes. A helper has a context of
its own and is left out. `callAgent` in `pipeline.ts` keeps it in `BuildRound.peaks`; `peaksOf` in `buildView.ts` takes the most over
the rounds. An older Shellie reads the field away. A plan made after a hand back counts as finding the cause.

## Verified

- The whole test suite, types and lint.
- `realAgent.test.ts` with real Claude Code (Haiku) on a very small project: the largest context was 40K tokens while finding the
  cause, 46K after building, 55K after one more round in that session, and 13K for the reviewer.
- `opencodeProbe.test.ts` with OpenCode and a stand-in for the model: the builder asked the brain helper, the page it read stayed
  out of the builder's conversation, and the helper had no tool that writes or runs a command.
- Not run for real: a build in the app with a real brain, and Windows by hand.

## Known gaps

- Haiku sometimes builds while it is told only to look for the cause: in 1 of 4 runs here and in 2 of 4 on `main` before this. The
  prompt forbids it and nothing holds it.

- It is a number of tokens, not a share of what the model can hold: Shellie does not know that size for every model.
- It does not say whether the agent summed up its own conversation on the way.
- Builds from before have no figure. The look at the log of the running app is not measured.
- A build that was going when Shellie was updated goes on with the old instructions in its session.
- Next, when there are figures: building in a new session that starts from the plan, compared on finished items.
