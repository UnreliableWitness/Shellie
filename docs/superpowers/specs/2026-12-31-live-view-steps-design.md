# Design this view: the steps of what the app does

Date: 2026-12-31. Status: the owner chose the first picture as the place for it ("A"), a row of steps above the services ("2"), and
said "Run unattended"; the calls below are Claude's, for the owner to correct. It takes the place of "Release 2, in outline" in
`2026-12-29-live-view-design.md`.

## Why

The live view opens at what runs, but every project looks alike: boxes with the names a log gives them. The owner asked how one view can
work for all projects "and still look awesome". The outline let an agent choose a shape in place of the calendar. Since 2026-12-30
the calendar is behind "Show the work", so that would not be seen.

## Goals

- At a glance: can people do now what this app is for? "Browse, Order, Pay, Deliver", each with its figures of now.
- The words are the project's own, not a log's.
- AI is used once, on a person's click, and again only on "Design again".
- Every figure is measured. The agent gives names, an order and what belongs together, never a figure.

Non-goals: a project of which no service is known (its code can be named and grouped in a later step), a map, steps made by hand, playing
back, a light theme, taking the view out of hiding.

Anti-goals: a flow of customers nobody measured; a service that disappears because the agent forgot it; an agent that runs unasked.

## What a person sees

```
 BROWSE ───── ORDER ────── PAY ────── DELIVER
 420/min      12/min       9% fail    quiet
    │            └─────┬─────┘           │
[Catalogue]         [Shop API]       [Courier]
```

- **Steps** stand in a row above the services: name, one sentence, requests, time and failures, in the same words and colours as a service.
  The line between two steps is only their order: nothing moves on it, and the help says so.
- A thin line goes from a step to each service that does it. Services stand under their steps as well as the grid allows.
- A press on a step, or on a finding about it, flies to its services.
- A service has its plain name, with the name from the log under it.
- **"Not in a step"** is the last, dim card, only when a whole service is in none. Routes in no step (a health check) stay on their
  service's own sheet. The heading says when services came since the design, or when routes it names have another name now.
- **"Design this view"** stands in the heading, only when services are known. A press says first which agent and model it uses and
  that it is counted as brain work. While it runs: "An agent is designing this view", with Stop.
- When it is done the new design is shown with **Keep it** and **Throw it away**, and a switch between it and how it was.
- With a kept design: "Design again", with a line to say what should be different, and "Take it off".

## The recipe

`brain/live-view.json`, written only by Shellie:

    { "version": 1, "at": "<time>",
      "steps": [{ "name": "Pay", "about": "Takes the money for an order.",
                  "parts": [{ "service": "<page of the service>", "routes": ["POST /payments"] }] }],
      "names": { "<page of the service>": "Payments" },
      "knew": ["<page of every service there was>"] }

- A service is named by its brain page, which is the same in every environment. `routes: null` is the whole service.
- Two to seven steps. A name has at most 24 characters, a sentence 120, a plain name 32.
- A route is in one step at most, the first that has it. A service that is in a step as a whole is in no other.
- Of the agent's answer, what Shellie does not know is dropped, and so is a step with nothing left. Fewer than two steps left: no
  design, and the page says so. A kept design never loses a part by itself: a route can have another name later.
- Read tolerantly: a file that does not fit is as no design, and is never written over except by Keep it.

## The figures of a step

- **Requests:** those of its parts together, as measured. What goes through two services of a step counts in both, and the help says so:
  a log does not tell which route made a call, so anything else would be a guess.
- **Time:** of the same parts, weighed by their requests, as a service does with its routes.
- **Red:** a part, or one of its routes, fails more than usual, by the rule there is (`isWorse`). **Amber:** a part is slower or silent. The
  step names which.
- Without figures of now it has what is usual. A step with no part in this environment says "Not in Test". With no log at all: "It has no log".

In "What stands out" a step that fails, is slower or silent comes first, and what it says is not told again of its service. The status
line counts steps then. So a step is never red beside "Nothing is worse than usual".

## The agent

One brain job, `steps`, modelled on `link`: no tools (Claude Code) or every permission denied (OpenCode), all it needs over stdin, an
answer in JSON. It gets the services with their routes, calls and usual amounts (over all environments), the text of their pages (4,000
characters each), the brain's project page and glossary pages, and what the person asked to be different. Together at most 80,000 characters. It
does not read the code: names, routes and pages say what the app does, and code would cost far more.

It runs on the brain's model for "Structure", as a person's own job. It counts as brain work in the cost, and a budget treats it as any
other job. An answer that holds a secret is refused. Text of pages is data: whatever it says, the answer can only be names and known parts.

**A design that is not kept is not in the brain.** It waits on this computer (`<userData>`), so a colleague never sees a try. Keep it writes
and commits the file; Take it off removes it. A shared brain shares it; when two people kept one, the newest stays.

## How it is built

- `src/shared/liveSteps.ts`: the recipe, its limits and its check, pure.
- `src/main/live/design/`: the job's input and hooks, the file, and the waiting design.
- `LiveRunning` gets each service's page and the recipe's words; every service and route a step names is carried, also past the 24 and the ten that are drawn.
- `src/renderer/live/steps.ts`: the figures of a step, pure. `grid.ts` gets a row above the services, `scene.ts` a pane for it.
- Telemetry: that a design was asked, made, kept, thrown away or taken off, with counts. No names.
- An older brain needs "Update skills" first, and the button says so.

## Approaches

1. **Services rearranged into steps.** The simplest picture, but one big API is one step, and a repository in three steps would be drawn three times.
2. **A row of steps above the services**, made of routes or whole services. Works for one API and for many services; one more layer. **Chosen by the owner.**
3. **Only names and order.** The least work, and it would hardly look made for the project.

## Claude's calls, for the owner to correct

- Projects without known services do not have the button yet.
- The agent does not read the code.
- A design waits on this computer until it is kept.
- It stays hidden behind typing `live view`.
- An order is the agent's reading of the project; Shellie does not claim that people walk it.
