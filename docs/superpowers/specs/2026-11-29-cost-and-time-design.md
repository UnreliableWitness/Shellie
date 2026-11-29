# Cost and time: an invoicing report, prices you set, Week as a timesheet

Date: 2026-11-29. Group 4 of the underdeveloped-features sweep. The owner picked approach 1 ("an invoicing report
from the ledger") and approved the mockups ("Yes"): canvas https://claude.ai/artifact/QYitjdh5QGvs3EjqTSboGw, page
"Cost and time" (`CostReport`, `Prices`, `Timesheet`).

## Why

Shellie exists to invoice customers for AI cost, but no screen can answer "what did customer X / project Y / work
item Z cost in November?" or show which tasks drove it, and nothing exports more than one task. The ledger has
every request, attributed and priced, but no IPC reads it. 4,628 requests this month have no price
(`claude-fable-5-2`, `opencode/big-pickle`), and that is visible only in the budget band; the task view promises a
repricing that never happens. Three stores price differently and count different scopes, so figures disagree.
Week shows measured time while Azure DevOps gets booked time, one row per task.

## Goals

- **Prices** (step 1): one price book (official rates + prices the person sets for models without one + an
  editable dollar-to-euro rate) read by the ledger, the usage store and the budget. Settings › AI cost › Prices
  lists models without a price (requests, tool) with fields and shortcuts ("Same as <nearest official model>",
  "Free"), marks own prices "yours" (Change, Remove), and reprices everything recorded for that model. A new euro
  rate reprices the current month; earlier months keep theirs. Unpriced requests are named where cost shows, with
  a way to Settings.
- **Report** (step 2): the Cost page reads the ledger: a period (this week, a month, a sprint, dates), group by
  customer (the Azure DevOps organization) / project / work item / task, ranked, expandable, share bars; totals
  (billable and own work, requests, not priced, not linked to a task); rows "Not linked to a task" and "Not
  priced"; billable only. CSV export: Summary (as grouped) and Every request (date, customer, project, work item,
  task, tool, model, tokens, rate, cost, billable).
- **One number** (step 3): the task's AI usage, Home, Project and Sprint read cost from the ledger, so they agree
  with the report and the cost server; the budget keeps counting all use on the computer and says so. The Sprint
  chip counts cost inside the sprint's dates.
- **Timesheet** (step 4): Week gets a Timesheet view: one row per work item (its tasks together), hours per day,
  measured and booked, AI cost; Copy hours (tab-separated) and Export CSV (work item × day).

## Non-goals

- Writing hours per day to Azure DevOps (booking stays at Finish).
- Customers as their own entities, markups or invoice documents.
- Guessing real prices for models: the person sets them.

## Anti-goals

- Figures that disagree between screens. A price change that silently rewrites earlier months' euros.

## Approaches

1. Report from the ledger, one source, prices, timesheet (picked). 2. Fix the numbers only. 3. Report on today's
stores. 1 answers the invoicing question with numbers that agree.

## Settled

- "Customer" is the Azure DevOps organization (owner did not say otherwise; one org under several customers would
  need a customer per project later).
- Own prices are `Rate`s with id `own:<model>`, label "<model> (yours)", standard speed, one tier; official rates
  win for any model they know.
- On this computer every ledger record so far is "not linked" (the work happens outside Shellie tasks); attribution
  is checked with a seeded task while building.
