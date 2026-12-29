# What runs, and what calls what, in the brain: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The daily Azure read also reads Application Insights and keeps services, systems, what calls what and each
route's usual figures in the brain, as pages with an ontology module of their own and figures as sources.

**Architecture:** `src/main/brain/azure/traffic/` is pure steps in a row: ask (network) → measure (clean, match) →
settle (against what was known) → files and pages. `read.ts` calls it per environment and adds what it wants to write to
the read's one plan and one commit. A person's answer (which repository) lives on the service's page.

**Tech Stack:** TypeScript, Zod, `yaml`, KQL over the Application Insights REST API, React, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-traffic-in-the-brain-design.md`

**Execution:** native, chosen by Claude: the owner asked to run it unattended, and the tasks share their types closely.

## Global Constraints

- Read-only in Azure; `az` arguments only through `safeArgs`; queries only through `fetch` with the pass.
- No AI. No query text of a call, message, user, place or full address is ever asked for or written.
- Window 30 days for what exists, 7 days for figures. Named when asked 20 times on 3 days. Quiet after 7 days. A route goes
  90 days after it was last seen, a call and a service after 365.
- A figure keeps its old value until the new one differs by half or more; figures have one significant digit.
- Off per environment until a person says yes; the yes is `lookKey(env)` in `brain/azure.json`. Production asks twice.
- Skills version 33. A brain on older skills cannot switch it on.
- Screen words from `docs/words.md`: repository, brain, page. New rows: service, system.
- Telemetry holds counts only.

## Review Focus

- A person's name or number inside a route reaches a file → routes.test.ts.
- An answer that is empty or cut (no rows, a failed question) reads as "everything went quiet" → settle/index test: a failed
  question changes nothing.
- A page a person or colleague answered loses the answer at the next read or in a merge → pages.test.ts, merge.test.ts.
- An older Shellie saves `azure.json` and drops the yes → it is off, nothing breaks → config.test.ts.
- Two services whose names give the same file name → pages.test.ts.

## Tasks

### Task 1: Shared types, the ontology module and the guards

**Files:** create `src/shared/running.ts` (+ test); modify `brainOntology.ts` (SHELLIE_MODULES), `templates.ts`,
`projectGuard.ts`, `indexPage.ts`, `tidyHooks.ts`, `health.ts`, `browse.ts`, `ontology/pass.ts`, `links/candidates.ts`,
`dreams/toBrain.ts`, `bots/keeper/{report,store}.ts`, `shared/brain.ts` (`RUNNING_TEMPLATES = 33`, `runningReady`, page types
`service`, `system`), the renderer's page-type maps, `docs/words.md`.

**Produces:** `SERVICE_TYPE = 'shellieService'`, `SYSTEM_TYPE = 'shellieSystem'`, `isRunningPath(p)`,
`isRunningPage({path, type})`, `readsTraffic(env)`; module `ontology/shellie-running.yaml` with `callsService`, `usesSystem`,
`runsRepository`; `runningEditOf(git, dir, changed)`.

- [ ] Tests: the module loads and validates with the others; the paths are denied to both agents; a job, dream or keeper
  that touches such a page is refused; a brain's own page at another name is not; the index lists them under a heading of
  their own.
- [ ] Implement; run the touched tests; commit.

### Task 2: Route names without people's data

**Files:** create `traffic/routes.ts` (+ test).

**Produces:** `cleanRoute(name): string | null`, `foldRoutes(names, known): Map<string, string>`, `matchesRoute(pattern, name)`.

- [ ] Tests: `GET /order/1234` → `GET /order/:id`; guid, mail address, long code, encoded text → `:id`; `GET /v2/oauth2/token`
  stays; `GET Orders/Get [id]` stays; a query is cut; a secret gives null; over 20 values in one place → `:value`; a name
  that fits a known `:value` takes it.
- [ ] Implement; run; commit.

### Task 3: Ask and measure

**Files:** create `traffic/ask.ts`, `traffic/measure.ts`, `traffic/hosts.ts` (+ tests); modify `bots/look/azureLook.ts` to use
the shared `askLog`.

**Produces:** `askLog({run, fetcher}, subscriptionId, logId, query, signal): Promise<Row[]>`; `askTraffic(...)`:
`{services, routes, calls, pairs}`; `hostsOf(props): string[]`; `measure(answers, resources): Measured`.

- [ ] Tests: the four questions name no column that holds data of a call or person; host of a call matched to exactly one
  resource; IP and localhost dropped; an outside host under 20 times or 3 days counted, not named; a pair makes a service
  call; a pair over Service Bus makes both use it.
- [ ] Implement; run; commit.

### Task 4: Settle against what was known, files

**Files:** create `traffic/settle.ts`, `traffic/files.ts` (+ tests).

**Produces:** `settle(known: Traffic, measured: Measured, at, gone): Traffic`; `renderTraffic(service, env): string`,
`parseTraffic(text): ServiceTraffic | null`, `renderTrafficOverview`.

- [ ] Tests: small changes write the same bytes; half or more changes; quiet, quiet with the day, gone at 90 and 365 days;
  a service whose resource is gone; render and parse are inverse.
- [ ] Implement; run; commit.

### Task 5: Pages and the repository

**Files:** create `traffic/pages.ts`, `traffic/suggest.ts` (+ tests); modify `share/merge.ts`, `brainCommits.ts`.

**Produces:** `runningPages({environments, existing, repositories, today}): {writes, removes}`;
`suggestRepository(service, image, repositories)`; `answerServices(...)`.

- [ ] Tests: one page for two environments; the answer stays through a rewrite and a merge; a repository page that is gone
  resets it; name clash; pages pass `validateOntology`; no change, same bytes.
- [ ] Implement; run; commit.

### Task 6: In the read, the service and over IPC

**Files:** modify `read.ts`, `service.ts`, `brainAzure.ts`, `ipc.ts`, `brainHandlers.ts`, `brainTelemetry.ts`, `main.ts`,
`docs/telemetry.md`, `templates.ts` (rules for agents), `brainAgent.ts`, `context.ts`.

**Produces:** `AzureEnvironment.traffic?: string`; `AzureEnvironmentResult.traffic`; channels `brain:services:list`
`(brainId) → {services: ServiceAsk[]; repositories: {page, name}[]}` and `brain:services:answer`
`(brainId, Record<page, repositoryPage | 'not-ours'>) → void`.

- [ ] Tests: a read with the switch off asks nothing; on, it writes files and pages in the one commit; a second read commits
  nothing; a refused log leaves everything and says so; a failed question changes nothing; answers are committed.
- [ ] Implement; run; commit.

### Task 7: The screen

**Files:** modify `BrainAzureSection.tsx`, its CSS; create `ServiceRepositories.tsx`, `useServiceNeeds.ts`; modify
`needsYou.ts`, `useNeeds.ts`, `NeedsList.tsx`.

- [ ] Tests: the switch saves the yes; production asks once more; older skills say so; answers saved in one go with the
  suggestion picked first; Needs you has one row while services wait and none after.
- [ ] Implement; run; commit.

### Task 8: Check for real and ship

- [ ] A real read of `shellie-telemetry` through the real runner into a scratch brain; the screen in Chrome with made-up
  services, dark and light.
- [ ] Change note, spec brought in line with what was built; full `npm test`, typecheck, lint; independent review of the
  branch; fixes; PR; merge on green; release; check the release.
