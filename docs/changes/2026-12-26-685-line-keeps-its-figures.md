# The Overview line keeps its cost figures with the tracker read

Issue #685, branch `agent/issues/685-overview-line-builds-an-all-time-cost-re`.

## What changed

- **The line's cost and change figures are kept with what the tracker said**, no longer worked out on every refresh.
  Before, each refresh of the Overview built the all-time cost report of every project and read each build's use file
  in the brain again, so the work grew with the whole ledger.
- The figures are worked out again when the tracker is read again: on the first look, when `fresh` is asked, when
  triage was switched on or off, or after 5 minutes (`LINE_KEEP_MS`). Also when the project's tasks change or a build
  gets a pull request, so a new item or build has its figures at once.
- The line and its figures are the same as before. The cost report and the Cost page are not changed.

## Verified

- A test in `handlers.part3.test.ts`: a second look within 5 minutes does not walk the ledger and gives the same line;
  a fresh look and one after 5 minutes walk it again and show the new hours.

## Known gaps

- Hours and cost of an item can be up to 5 minutes old on the line. The screen does not ask for `fresh` today, so
  nothing on it makes them newer sooner.
- How much time this saves is not measured.
