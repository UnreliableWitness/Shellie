# The steps of what the app does, in the live view

Spec: `docs/superpowers/specs/2026-12-31-live-view-steps-design.md`. The owner chose a row of steps (Browse, Order, Pay, Deliver) above
the services, each made of routes or whole services, designed by an agent once and only when somebody asks.

## What changed

- **"Design this view"** on the live view starts a brain job, `steps` (skill `/steps`, skills version 36). The agent has no tools: it gets
  the services, their routes, calls and pages, the project page and the glossary, and answers with names and an order. It gives no figures.
- **Shellie checks the answer** (`src/shared/liveSteps.ts`): services and routes that do not exist go, a route is in one step only, fewer
  than two steps is no design.
- **It waits on this computer** (`live-designs/` in the app's data) until somebody presses "Keep it"; then it is `brain/live-view.json`,
  one commit, shared with the brain. "Throw it away", "Show how it was", "Design again" with a wish, and "Take it off" do what they say.
- **Figures of a step** (`src/renderer/live/steps.ts`) are the sum of its parts. It is red when one of its routes fails more than usual,
  also when the service as a whole does not. The status line and "What stands out" speak of steps first.
- **On screen** the steps are the farthest row and the largest panes; a press goes to the services of the step.
- The buttons above the picture no longer lie under "What stands out".

## Verified

- Tests for the check on the answer, the figures, the layout (nothing overlaps, no line crosses a pane), the job, the merge of a shared
  brain and the buttons.
- In the app on macOS with a made-up shop of seven services: the real Claude Code (Sonnet) made five good steps in 9 seconds; kept, taken
  off, switched, and a tap on a step. The figures of now were made up, with payments failing: the step "Pay" is red, where the picture
  without steps says "Nothing is worse than usual".

## Known gaps

- Not run on a real project, not with OpenCode, and not by hand on Windows.
- One run of the agent on one shop says little about how good its steps are elsewhere; the agent does not read code.
- What goes through two services of a step counts twice. The line between steps is their order, not a measured flow.
- A project of which no running services are known has no button.
