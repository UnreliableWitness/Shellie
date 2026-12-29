# What runs, and what calls what: Application Insights as a source of the brain

The brain knew how each Azure resource is set up, but not which service calls which, which routes are really used, or
which repository a running service comes from. Application Insights measured that. The owner asked for it as a source of
the brain, as the ground for a live view that starts at the running app.

Spec: `docs/superpowers/specs/2026-12-29-traffic-in-the-brain-design.md`. Plan:
`docs/superpowers/plans/2026-12-29-traffic-in-the-brain.md`.

## What a person sees

- **Brain, Sources, Azure:** each environment has **Read its traffic**. It is off at first, and production asks once more.
  Another subscription or resource group switches it off.
- **Services and their code**, below it: every service that runs with the repository it comes from. Shellie picks one when
  the name fits; it is kept only once a person saves. "Not ours" is an answer too.
- **Needs you** has one row while services wait for that answer.
- **Pages** in the brain for each service and each system it uses (a database, a queue, an outside system), and per
  environment a file with the figures.
- **History** says it in words: "production: contoso-worker now calls contoso-files".

## How it works

- `src/main/brain/azure/traffic/`: `ask.ts` (four fixed questions, sent by Shellie itself; the pass from `az` stays in
  memory), `measure.ts` (what calls what), `settle.ts` (what is kept), `routes.ts` (names without people's data),
  `files.ts` and `pages.ts` (what is written), `suggest.ts` (the repository), `disk.ts` and `read.ts` (the folder and the
  daily read). The Implementer's look at the log uses the same `openLog`.
- A service calls another only when a logged call and the request that answered it belong together, or when the address
  called is exactly one resource's. Nothing is guessed. Who answered is remembered, for the log does not show it every
  day.
- Files change only when something changed: a figure stays until the new one differs by half. What is not seen for 7 days
  is quiet; a route goes after 90 days, a call or service after a year.
- A log that does not answer, or answers a part, changes nothing, and the overview says so. The same when a file in the
  brain cannot be read, or a newer Shellie wrote it.
- Pages have a module of their own, `ontology/shellie-running.yaml` (skills 33): `shellieService`, `shellieSystem`,
  `callsService`, `usesSystem`, `runsRepository`. Shellie writes them without AI, and agents may not change them.
- When two people's brains meet, the server's page wins, with an answer that only one side gave.
- The yes is in `brain/azure.json`, so it holds for everybody who shares the brain. An older Shellie that saves the
  environments drops it, which switches it off.

## Checked

- Tests for every rule: people's data in routes, quiet parts, half answers, the same bytes on a quiet day, the merge, the
  pages against the brain's own structure check.
- A real read of Shellie's own Application Insights into a scratch brain: one service, three outside systems, one commit,
  and nothing written by a second read right after.
- The settings with made-up services in Chrome, dark and light, down to 720 pixels wide.

## Known gaps

- **Never run on a project with services that call each other.** Shellie's own log has calls but no requests, so routes,
  service to service calls and finding a service's resource are only proven with made-up answers.
- Never run on Windows, nor on a brain that is shared.
- A name asked often can still get into a route: up to 60 different values in one place stay when at least half are asked
  often, and the name of a function that is no path is never looked at as values. That is why it is off at first.
- Services behind one address share its calls as far as the log shows who answered. How long and what fails are those of
  the address.
- What is not sent to Application Insights is not seen, and "not seen" does not prove that something is unused.
