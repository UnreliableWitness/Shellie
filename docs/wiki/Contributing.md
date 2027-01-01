This page tells you how to propose a change to Shellie, from a first idea to a merged pull request. Shellie is open source under the [MIT license](https://github.com/UnreliableWitness/Shellie/blob/main/LICENSE).

## Report a problem or an idea

[Open an issue](https://github.com/UnreliableWitness/Shellie/issues/new/choose).

- For a problem: say what you did, what Shellie did, and what you expected. Add your version, from **Settings › About**, and your system. Paste error text as text, also when you add a screenshot.
- For an idea: describe the problem first. A real moment from your work helps more than a solution.

Leave out names of customers, tokens and private paths. Issues are public. Report a weak spot in the security privately, as [SECURITY.md](https://github.com/UnreliableWitness/Shellie/blob/main/SECURITY.md) says. What happens next is in [Agents on GitHub](Agents-on-GitHub).

## Does your idea fit?

Shellie follows one story, written at the top of [CLAUDE.md](https://github.com/UnreliableWitness/Shellie/blob/main/CLAUDE.md):

1. The brain is the project.
2. Work is a task, started from a work item.
3. Every task teaches the brain.
4. Every task is counted: person hours, agent hours and AI cost.
5. One list says where a person is needed.

A feature needs a place in that story. For anything larger than a small fix, open an issue before you write code.

## Make a change

1. **Get the code running.** Follow [Build and test](Build-and-test).
2. **Make a branch** from `main`, in a fork when you cannot push to this repository. For an issue, name it `issues/<number>-<topic>` and ask in the issue to have it assigned to you, so that the agents leave it to you.
3. **Read before you write.** Find the area in [Architecture](Architecture). Then look in [docs/changes](https://github.com/UnreliableWitness/Shellie/tree/main/docs/changes) for notes about it. They say why the code is as it is, and list known gaps. They describe the day they were written, so check them against the code.
4. **Write the test first.** Put it next to the code and see it fail for the right reason.
5. **Make the smallest change that solves it.** Leave other code as it is, also when you would write it differently.
6. **Run the checks:**

   ```bash
   npm test
   npm run typecheck
   npm run lint
   ```

7. **Look at it in the app** when you changed a screen, in dark and in light.
8. **Correct the documentation.** These pages come from [docs/wiki](https://github.com/UnreliableWitness/Shellie/tree/main/docs/wiki). When your change makes one untrue, change it in the same pull request and run `node tools/wiki/check.mjs`. A merge publishes it. Do not edit the wiki in the browser.
9. **Write a change note** (see below).
10. **Open a pull request.**

## Rules for the code

- Shell, path and process code goes behind the `Platform` interface, for Windows and macOS both. See [Architecture](Architecture).
- Colours come from `src/renderer/styles/tokens.css`. Do not write a colour anywhere else.
- A call between a screen and main is declared in `src/shared/ipc.ts`.
- When a cached or skipped read can fail, make sure the failure is not kept as a good answer.
- When you add or change a telemetry event, update [docs/telemetry.md](https://github.com/UnreliableWitness/Shellie/blob/main/docs/telemetry.md). Never send names, paths or text that a person wrote.
- Never commit a token. Test data uses invented names.
- oxfmt decides the formatting. `npm run lint:fix` applies it.

## Words on the screen

Shellie uses one word for one thing. The list is [docs/words.md](https://github.com/UnreliableWitness/Shellie/blob/main/docs/words.md). For instance: repository and not repo, brain and not knowledge base, AI cost and not spend.

- A new word for an existing thing is a defect. When a new thing needs a name, add it to that list first.
- Write short sentences in everyday words.
- A figure explains what it is made of, behind a help tip.
- Person hours and agent hours are never added into one figure.
- A comment that Shellie or a bot posts is short and has the point first.

## The change note

Every change adds one new file to `docs/changes`, named `YYYY-MM-DD-<issue>-<topic>.md`. Leave the number out when there is no issue. Each change has its own file, so two pull requests do not conflict.

```markdown
# What changed, in one line

One or two sentences: what is different now, and why.

## How it works

The parts that matter, with the files they are in.

## Verified

- What you ran or tried, and on which system.

## Known gaps

- What you did not check, or left out.
```

Be honest under "Known gaps". "Not run on Windows" is a useful line. Do not put change notes in `CLAUDE.md`.

For a large feature, write a design first. Designs are in [docs/superpowers/specs](https://github.com/UnreliableWitness/Shellie/tree/main/docs/superpowers/specs).

## The pull request

- **Title:** what changed for the person who uses Shellie. It becomes a line in the release notes. "Release notes link opens again" is good. "Fix allowedExternal" is not.
- **Description:** what changed, why, how you tested it, and what you did not test.
- **Size:** one subject. Small pull requests are read sooner.
- **Checks:** `test (macos-latest)`, `test (windows-latest)` and `windows-installer` must be green. When you have no Windows computer, CI runs the tests there, and you can download an installer from the run.

A person reviews and merges your pull request. The owner has to approve changes to the workflows, the agents' scripts, and the scripts that build, sign and release the app.

After the merge, a change to the app ships with the next version. See [Releases](Releases).

## Working with an agent

You may use a coding agent. `CLAUDE.md` gives it the conventions of this repository. You answer for the result: read every line, and run the checks yourself.

## See also

- [Build and test](Build-and-test)
- [Architecture](Architecture)
- [Agents on GitHub](Agents-on-GitHub)
- [Releases](Releases)
