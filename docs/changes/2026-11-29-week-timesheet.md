# Week as a timesheet

Date: 2026-11-29. Step 4 of `docs/superpowers/specs/2026-11-29-cost-and-time-design.md` ("Timesheet"; mockup
"Week as a timesheet" on the canvas's "Cost and time" page).

## What changed

- Week has **Days | Timesheet** (remembered, `shellie.week.view`). Timesheet (`renderer/timesheet.ts`): a row per
  work item (its tasks together; per organization; tasks without one in one row), hours per day in quarters,
  Measured, Booked ("not yet" while a task of it is open; "2.5 + not yet" when some booked), AI cost, a Total row
  that adds the rounded hours. The table scrolls sideways in a narrow window.
- **Copy hours**: tab-separated text for a timesheet (tabs and line breaks in names become spaces; a leading
  `= + - @` is made text). **Export CSV**: a line per work item and day with anything on it: measured hours,
  hours booked that day, AI cost; each number once, so columns add up. Saved through a save dialog with a byte
  order mark (`file:saveCsv`), then "Saved …" with Show in folder.
- `time:week` rows carry `connectionId`, `done`, `bookedSeconds` and `bookedDay` (booked at Finish in this week: a
  task's whole time, on its finish day) and `aiPerDay` (billable task cost from the ledger, one walk per week kept
  5 s). A task finished or paid for in the week has a row though it has no time in it.
- Telemetry: `week.copy`, `week.export`.

## Verified

- `npm run typecheck`, `npm run lint`, renderer (2280), the time and handler tests.
- A fresh review: its important findings fixed (tasks finished this week without time were left out; the booking's
  meaning unsaid; mixed rows lost "not yet"; the CSV counted hours twice; Copy hours unescaped), and per-organization
  rows, row headers, a missing clipboard, telemetry.
- In the running app (scratch data, dark and light): the timesheet row and Total for this week's hour, the choice
  remembered, Copy hours on the clipboard with its notice, the empty week. That check found the table running off a
  900 px window: it now scrolls inside; not seen again. The save dialog opened but could not be driven, so the saved
  CSV and its notice were not seen.

## Known gaps

- Booked counts a task's whole time in its finish week (the booking is one lump at Finish); per-day booking to Azure
  DevOps is out of scope.
- AI cost refreshes with time changes, not with each ledger write.
- Comma-separated with a dot decimal: a Belgian Excel may want semicolons.
