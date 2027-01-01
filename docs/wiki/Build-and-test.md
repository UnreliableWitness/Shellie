This page shows how to run Shellie from its source, which checks to run, and what CI does with a pull request.

## What you need

- **git**
- **Node.js 24**, the version CI uses, with npm
- **macOS or Windows**
- At least one coding agent, such as Claude Code, if you want to start real tasks. The tests do not need one.

## Get it running

```bash
git clone https://github.com/UnreliableWitness/Shellie.git
cd Shellie
npm install
SHELLIE_USER_DATA=/tmp/shellie-fresh npm start
```

Run `npm install` again after each pull. Its last step makes node-pty's helper program executable. Without that, terminals fail with `posix_spawnp failed` on a Mac.

`SHELLIE_USER_DATA` gives the app a data folder of its own. Use it: you then start with an empty Shellie, and your real tasks are not touched. It must be an absolute path. In PowerShell:

```powershell
$env:SHELLIE_USER_DATA = 'C:\temp\shellie-fresh'
npm start
```

The app opens with the developer tools beside it. Errors of the screens also show in the terminal where you ran `npm start`.

A build from source sends no app telemetry and does not update itself.

## The checks

Run all three before you open a pull request:

| Command | What it checks |
| --- | --- |
| `npm test` | All tests, with Vitest |
| `npm run typecheck` | Types, without writing files |
| `npm run lint` | oxlint and oxfmt. A warning also fails |

These help while you work:

| Command | What it does |
| --- | --- |
| `npx vitest run src/shared/naming.test.ts` | Runs one test file |
| `npm run test:watch` | Runs tests again when you save |
| `npm run lint:fix` | Fixes what it can, and formats |
| `npm run icons` | Makes the app icons from the drawings in `assets/icon` |
| `npm run reader:build` | Builds the phone reader in `reader` |

## How the tests are set up

A test stands next to the code it tests: `newTask.ts` and `newTask.test.ts`. There are three groups, set in [vitest.config.mts](https://github.com/UnreliableWitness/Shellie/blob/main/vitest.config.mts):

| Group | Tests | Runs in |
| --- | --- | --- |
| `main` | `src/main`, `src/shared`, the reader's server and most of `tools` | Node |
| `renderer` | `src/renderer` | jsdom, with Testing Library |
| `reader-site` | `reader/site` | jsdom |

Run one group with `npx vitest run --project renderer`.

Stand-ins for git, GitHub, Azure DevOps and the agents are in `src/main/test-helpers`. Look there before you write your own.

Some tests use a real agent or a real project. They are skipped unless you set a variable, such as `SHELLIE_REAL_BOT`. They can cost money and can write to a tracker, so read the comment at the top of the file first. You do not need them for a normal change.

## Useful variables

All of these are for development.

| Variable | What it does |
| --- | --- |
| `SHELLIE_USER_DATA` | Uses another data folder. An installed app ignores it |
| `SHELLIE_TELEMETRY=0` | Turns app telemetry off for this start |
| `SHELLIE_STALL_WATCHDOG=0` | Turns off the profiler that notices when main stands still |
| `SHELLIE_DROP_LOG=1` | Writes what the app sees when you drop something on a brain |
| `SHELLIE_SETUP_FAKE=1` | Uses stand-ins for the installs that the setup check offers. An installed app ignores it |

## Make an installer

```bash
npm run package
npm run make
```

`package` makes the app in `out`. `make` also makes the installers in `out/make`: `Shellie-Setup.exe` on Windows, a DMG and a zip on macOS. Both build for the computer you are on. They are not signed, as signing happens only in CI.

Then check that the packaged app starts:

```bash
node tools/forge/smoke.mjs
```

It starts a terminal, draws a PDF page, and runs git and the helpers from inside the package. This finds files that are missing from the package, which `npm start` does not show.

For a check by hand on Windows, use the [Windows checklist](https://github.com/UnreliableWitness/Shellie/blob/main/docs/windows-checklist.md). Some of its steps are older than the app.

## What CI does

[ci.yml](https://github.com/UnreliableWitness/Shellie/blob/main/.github/workflows/ci.yml) runs for every pull request and every push to `main`. A new push to a pull request stops its earlier run.

| Check | What it covers |
| --- | --- |
| `test (macos-latest)` | Lint, types, the packaged app, and all tests in two parts |
| `test (windows-latest)` | All tests in six parts |
| `windows-installer` | An unsigned installer, which you can download from the run. Pull requests only |
| `codex limits` | The real Codex against the limits Shellie sets for it. Always on `main`; on a pull request only when it touches that code |

A pull request that changes only screens or docs skips the Windows tests. The check still reports.

In CI, a failed test gets one more try. The run's summary names tests that needed it. A test that often needs a second try is a defect, not noise.

## When it does not work

| What you see | What to do |
| --- | --- |
| `posix_spawnp failed` when a terminal opens | Run `npm install` again |
| `npm start` ends at once, and a Shellie that was open comes to the front | Only one Shellie runs per data folder. Use `SHELLIE_USER_DATA` |
| `SHELLIE_USER_DATA` seems to do nothing | The path must be absolute |
| A test says that `windowsHide` is missing | Add `windowsHide: true` where your code starts a process |
| Tests that use git are slow on Windows | Expected: the time limit per test is 60 seconds there, and 20 on macOS |

## See also

- [Architecture](Architecture)
- [Contributing](Contributing)
- [Releases](Releases)
