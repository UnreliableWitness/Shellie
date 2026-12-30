# The live view starts at the running app

Date: 2026-12-30. Status: **approved by the owner on 2026-12-30**; release 1 is built. Third of the three steps agreed on 2026-12-29: the sample, the
source in the brain (`2026-12-29-traffic-in-the-brain-design.md`), and this.

## Why

The owner, after trying the live view: "the start point should be the running deployed application with data from eg application
insights after which you can zoom in and burst through all abstraction layers". Today it starts at the code, so it shows
who works on the project and not what the project does. The owner said of the sample of this dive "It looks good".

## Goals

- Opening it answers: is my app running well now, and what is it doing?
- One zoom goes from there to a line of code, and to the bot that is changing that line.
- Every shape is something real. What is not known is said, never drawn as if it were.
- It works for a project with little: no traffic read, no Azure, or no answer about whose code a service is.

Not in this step: "Design this view" by an agent, alerts, other monitoring tools, playing back traffic, a light theme.

## The four levels

1. **The running app.** Each service is a block, each database, queue and outside system a smaller one, with lines for who calls
   whom. Pulses on a line are its calls of now. A block says how often it is asked, how long it takes and what fails, beside what is
   usual. What fails more than usual is red; what is quiet is dim.
2. **Inside a service: its routes**, by size of use, with the same figures. Under them lies its code.
3. **The code**: today's blocks, folders and files, of the repository a person said the service comes from.
   Open branches of people and bots float above it, as today.
4. **The line.** A failure of the last hour whose stack trace names a file and a line in that repository is a red mark on that line,
   and says so in words. A bot that builds there writes in view, as today.

A service without a repository stops at level 2 and says "Nobody said where its code is", with a link to say it. A repository no
service comes from keeps its block, in a row "Code that runs nowhere we know of".

An environment is picked at the top; it opens at the one used last, else at production.

## Where the facts come from

| What | From | How fresh |
| --- | --- | --- |
| Services, systems, who calls whom, what is usual, whose code | the brain | the daily Azure read |
| How often, how long and what fails now | Application Insights | asked each minute |
| Failures with file and line | Application Insights | asked each minute, of the last hour |
| Code, branches, bots at work | git and tasks, as today | every 3 seconds |

- **"Now" is some minutes old**: Application Insights gets its data late. The page says of which minute the figures are.
- It only asks while the view is open and visible, at level 1 or 2, or 4 for failures; never in the background.
- It only asks an environment for which **Read its traffic** is on. Without that the shape from the brain is drawn, without pulses.
- The answers are kept in memory only. Nothing of them goes in the brain, to an agent or off the computer, and no AI is used.
- Names of routes go through the same cleaning as in the brain. Of a failure the page has its type and the place in the code, and not its
  message: that can hold a customer's data.

## Which line it is

A stack trace is of the version that runs, and the code on screen is of the default branch. When the image or the build says its
commit, the line is looked up in that commit and followed to the present file. When it does not, the mark is on the file and not
on a line, and the page says why.

## Approaches

- **A. A new first level in the live view**, with today's view below it. One zoom, one engine. More work in the scene.
- **B. A screen of its own for the running app**, with a link to the live view. Easier, but the dive the owner asked for is gone.
- **C. Everything from Application Insights, without the brain.** No daily read needed, but slow to open, and colleagues without
  access to Azure see nothing.

Proposed: **A**, on the brain's shape, so that it opens at once and works without a sign-in to Azure.

## How it is built, in two releases

1. **Levels 1 to 3**: the shape from the brain, the figures of now, routes, and the way down to the code.
2. **Level 4**: failures on their line, with the commit that runs.

`src/main/live/` gets `running.ts` (the brain's shape) and `pulse.ts` (the question to the log); `scene.ts` gets the new level;
the engine draws blocks, lines and pulses already.

## Needed before release 1

One real check by the owner: "Read its traffic" on for a dev environment, and the services, routes and calls it finds are right.
It has never run on a project whose services call each other, and this view is drawn from exactly that.

## Claude's calls, for the owner to correct

- It stays hidden behind typing `live view` in full.
- Production is the environment it opens at the first time.
- The people, checks, releases and the calendar move below, to the level of the code.
- Each minute, and one hour of failures.
