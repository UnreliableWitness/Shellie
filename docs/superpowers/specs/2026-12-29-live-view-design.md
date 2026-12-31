# The live view

Date: 2026-12-29. Status: release 1 approved in conversation by the owner ("yes please, write the design and start on
release 1"); release 2 agreed in outline, its details are settled when release 1 has been tried.

## Why

The owner saw two throwaway pages that zoom from a project's live work down to a line of code, one for a project of their
own and one for Shellie, and asked for it in Shellie "as a hidden feature so that we can test it first". The question
behind it: can one view be made for every kind of project and still look like it was made for this one?

Its place on the line (`CLAUDE.md`, "The story"): it shows points 1 to 3 at once. What the project is (its repositories),
the work on it now (tasks of people and bots), and what that work became.

## Goals

- Anybody recognises their project: every shape is a real file, change, branch, check or release. Nothing is decoration.
- Works for every project at once, on Azure DevOps and GitHub, without AI and without setup.
- A bot at work is seen writing: its real lines, as they land in its worktree.
- Hidden: nobody finds it who was not told of it.

Non-goals of release 1: traffic between servers, failures from logs, shapes other than the calendar, a light theme.

Anti-goals: toys and metaphors (earlier tries looked "goofy"); a figure or an order of events that is made up; a slower
Shellie while the view is closed; a list of colleagues and what each did.

## Approaches

- **A. Shellie fills it in** from git, tasks, bots and the tracker. For every project at once, but all look alike.
- **B. An agent designs it** per project. Special, but it costs AI and is unproven.
- **C. The demo page inside Shellie.** Quick, for two projects, frozen in time.

The owner chose **A and B together, with the AI used once or on demand**: A is what everybody gets, B is a recipe made on
a click and kept. Both fill the same scene, so A is built first.

## Release 1: what is on it

Opened from "Go to or run" by typing `live view` in full; no other text lists it. It shows the active project and is its
last screen like any other.

- **Middle:** the project's code. Several repositories: one block each, the six with the newest changes. One repository:
  split by folder into at most three blocks, under the folders' own names. A block shows its changes of the last five
  days, files and lines. Closer by, it opens into folders, files, and the text of the files.
- **Left:** who works on it: You, Colleagues (together, never by name), Bots. Each with pull requests opened and merged.
- **Right:** Failed checks and Releases. Both trackers only tell of checks that failed, so nothing claims how many passed.
  Releases are the repositories' tags.
- **Below:** a calendar of the last twelve weeks, a tile per change on the default branch.
- **Pulses** are pull requests opened, changes merged, checks failed and releases. One pulse is one of these.
- **Branches:** each open task lifts the files it changes above the ones on the default branch: green for a bot, blue for
  a person, amber once its pull request waits. Only shown at "Now", as nobody recorded where a branch stood before.
- **A bot that builds** has up to three pages above its place in the code: the files it changed last. A line appears when
  it is there in the worktree, at most a few seconds after the bot wrote it. "Follow the bot" flies there.
- **Time:** it opens at Now. The bar goes back five days; Play plays them in two minutes at most, quiet hours faster.

## How it works

Main gathers facts, the window makes the picture. Main knows nothing of shapes; the picture knows nothing of git.

- `live:facts` (connection) → `LiveFacts`: blocks' files with their lines as four bytes each (indent, length, kind),
  changes, pull requests, failed checks, tags. Kept in memory per project under a stamp of the default branches' commits;
  the tracker's part is kept five minutes.
- `live:branches` (connection) → `LiveBranch[]`: per open task its files, changed lines and, for a bot that builds, the
  text of its pages. Asked every 3 s while the window is visible and the view is at Now.
- `live:text` (repository, commit, path) → the lines of one file, asked when somebody is close enough to read it.
- `src/renderer/live/`: `layout.ts` (pure: where everything sits), `scene.ts` (pure: facts to blocks, streams, words and
  the calendar), `engine.ts` (WebGPU), `LiveScreen.tsx` (controls and words).
- Release 2's recipe takes the place of the choices in `scene.ts`; layout and engine stay.

Limits: 12,000 files and 1,000,000 lines a project, 400 kB a file; what is left out is said on the page. Files are read in
parts with a breath between them, so main never stands still for it. Binary, generated and lock files are left out.

No network call besides the tracker's own lists (`pulls.open`, `pulls.closed`, `builds.failedBuilds`), and none of git: it
shows the default branch as last fetched. A tracker that does not answer leaves its part out, and the page says so.

Nothing leaves the computer. Telemetry has the screen's name only, as for every page.

A computer without WebGPU gets a sentence that says so. With reduced motion, the camera jumps and nothing plays by itself.

## Release 2, in outline

Worked out and built as `2026-12-31-live-view-steps-design.md`; where that differs, it holds.

"Design this view" on the page: an agent of the brain reads the brain and the code once and writes a recipe: names of
blocks, what counts as a pulse, and one shape out of calendar, map, stream of steps and field of tiles, each fed by data
Shellie reads. Shellie checks the recipe, shows it beside the present view, and a person keeps it or not. It is a file in
the brain, so a shared brain shares it. Only "Design again" runs the agent another time. It follows the brain's agent,
model and daily limit, and is counted as brain work.

## Claude's calls, for the owner to correct

- "Follow the bot" is only there while a bot builds on this computer.
- Colleagues are one card, never names.
- It is always dark for now.
- The first five days of playback have no branches, as said on the page.
