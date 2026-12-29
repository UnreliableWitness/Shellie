# What runs, and what calls what: Application Insights as a source of the brain

Date: 2026-12-29. Status: approved by the owner on 2026-12-29 ("Yes run unattended and release").

## Why

The owner, after trying the live view: "the start point should be the running deployed application with data from eg
application insights after which you can zoom in", and "Could application insights be a source of the brain somehow? That
way we could also rely on the brain for this". They tried a clickable sample of that dive and said "It looks good".

The brain knows from Azure how each resource is set up. It does not know which service calls which, which routes are
really used, what is normal, or which repository a running service comes from. Setting values only hint at it, and a guess
was the weak point of the system map that was removed. Application Insights measured it.

This is step 2 of three: the sample (done), this source, and then the live view that starts at the running app, which gets
its own design. This step is worth having alone: tasks and bots can read what a change would touch.

## Goals

- Per environment, the brain holds the services that ran, what each calls, its routes with what is usual, and the
  repository its code comes from.
- Only measured facts, without AI, kept current by the daily Azure read, shared with the brain.
- A quiet part stays known, with the day it was last seen.

Not in this step: traffic of this moment, alerts, the live view, a new map screen, other monitoring tools, apps without
Application Insights.

It fails if: a person's data lands in the brain; a guess reads as a fact; every day rewrites the files; somebody has to
draw or keep up anything by hand.

## Approaches

- **A. A part of the daily Azure read.** Same sign-in, schedule, commit and sharing; agents find it where they look now.
- **B. The live view reads and remembers it itself.** Less to build, but agents and colleagues get nothing, and the view
  knows nothing without access to Azure.
- **C. Derive it from settings and code.** Works without Application Insights, but it is inferred.

**A**, as agreed in conversation on 2026-12-29: the brain holds the shape, the live view later asks for the pulse.

## What is read

Shellie writes the questions, for the last 30 days (figures: the last 7), to each Application Insights in the environment's resource groups:

- **Services:** the names that logged requests or calls. Not their version: that changes with every deployment, so the live
  view asks for it when it is open.
- **Calls:** from a service to another service, database, queue or outside system. Between two services it counts when a
  logged call and the request that answered it belong together, or when the address called is exactly one resource's.
- **Routes:** per service, how often, how long, and what share fails.

Sampling is corrected for. What a call sent (its query, body or full address), messages, users, and places are never asked
for.

## What is written

The owner asked: "Will the info be in the brain like normal with dedicated ontology?" Yes: what exists and how it hangs
together are pages with kinds and relations of their own. The figures behind them are a source.

**Pages**, in a third module of Shellie's own, `ontology/shellie-running.yaml`, beside the ones for the project and for
ways of working:

- `shellieService`: a service that runs, one page for all environments together.
- `shellieSystem`: what services use and is no service of ours: a database, queue, storage or outside system.
- `callsService` (service to service), `usesSystem` (service to system), and `runsRepository` (service to the project's
  repository page), which is only there once a person said so.

A page says per environment where it runs and what it calls there, and links to the figures and to the Azure file of its
resource. So services show in Read, search, the brain's Home and its Structure like every page, next to the repositories,
and a decision or a component page can point at the service it is about.

Shellie writes these pages without AI. Agents may not change them, as with the repository pages. A person's own knowledge
about a service goes on a page of its own that points at it.

**Figures**, in `sources/azure/<environment>/traffic/`, one file per service: a table to read, and the same as data for
the live view. For example:

    contoso-payments in production

    Route             usually     takes     fails
    POST /charges     5 a second  500 ms    none
    POST /refunds     700 an hour 400 ms    none

    Quiet: contoso-files, last seen 2026-12-01

The rules for both:

- **It only changes when something changed.** A figure is rounded, and the old one stays until the new one differs by half
  or more. Days are written only for what went quiet.
- **Quiet, then gone.** Not seen for 7 days is quiet. A route goes after 90 days, a call after a year, a service when its
  resource is gone from Azure or after a year. A page of a service that is gone goes too; git history keeps it. Pages that
  point at it are named in Health.
- **A failed read changes nothing** and the overview says it was not refreshed, as for the other Azure facts.
- History says it in words: "production: contoso-worker now calls contoso-files".

## Keeping people's data out

A route's name can hold an order number, a mail address or a name (`/customer/jan-peeters`), and scanners ask for
addresses that do not exist. So:

- Numbers, ids, mail addresses and long codes in a route become `:id`. A place in a route with many different values
  becomes `:value`.
- A route is only named when it was asked at least 20 times on at least 3 days, and did not always answer "not found". The
  file says how many others there were, not which.
- Of an outside system only the host name is kept. Every name goes through the brain's secret scan and `cleanLine`.

A name that is asked often under a small, fixed set of values can still get through. This is why it is off at first.

## Switching it on

On the brain's Sources page, under Azure, each environment gets **Read its traffic**, off at first. Production asks once more. The yes
is in the brain, as the environment is: on a shared brain the keeper's computer reads for everybody. Changing the
subscription or resource groups switches it off. This is another switch than the Implementer's look at the log, which
stays on each computer.

An environment without Application Insights says so there, and nothing else changes. An older Shellie that saves the environments
switches it off, which is harmless.

## Which repository a service comes from

Shellie suggests one from the project's repositories, by the name of the image or of the service. It is never taken as
true: a person says yes or picks another, for all services in one go, in the same place. A yes becomes the page's
`runsRepository`. **Needs you** has one line
while services wait. "Not ours" is an answer too. The answer is kept in the brain and holds for the same service in other
environments. Without an answer the page says "Code: not known".

## Who uses it

The brain's skills and what a task is told get one rule: for what calls what, and what is used, read the
service's page first, then its figures, and say from which day they are. It says what happened in the days read; it does not prove that something is unused. The figures
and the pages stay out of `/sync`, capture and tidying, so there is no AI cost.

## Checks

- Tests with made-up answers for every rule above, above all people's data, "only changes when something changed" and
  quiet parts. The pages pass the brain's own check of its structure.
- A real read of Shellie's own Application Insights. It logs calls and no requests, so it proves the way in, not services
  and routes.
- The owner runs it once on a real project with two or more services, before the live view is built on it.
- Windows is said to be not run, until it is.

## Claude's calls, for the owner to correct

- 7 days, 20 times, 3 days, 90 days and a year.
- The switch and the repository answers are in the brain, so one person decides for everybody who shares it.
- No screen of its own: services are pages in the brain, and the live view is the screen that draws them.
- One page per service for all environments, not one per environment, so a brain does not hold the same service three times.

## Left to the builder

The exact questions and how big an answer may be, file names, telemetry (counts only), and how an older Shellie leaves the
new settings alone.
