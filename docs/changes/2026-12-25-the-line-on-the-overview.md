# The line on the Overview (step 8, release A)

Design: `docs/superpowers/specs/2026-12-25-factory-line-design.md`, approved by the owner on 2026-12-25. The Overview now
starts with the project's work from item to merged: where it stands, what it took, and where a person stepped in.

## What changed

- **A band on top, "From item to merged"**, with five stages and how many are in each. A press lists a stage; without
  one the list shows what is being built and reviewed, and when nothing is, what was merged last.
- **A row** says who builds it, person hours, agent hours and AI cost, and behind the ⓘ which part was sizing, building or a
  person's task. For the Implementer's builds it says where a person stepped in. What waits for you has its button.
- Under the list: how much of what was merged the bot built, and on how much of that a person stepped in.
- "Recently finished" is gone: merged is the line's last stage.

## How it works

- `src/main/line/readLine.ts` asks the tracker (new items without a size, triaged items, open and closed pull requests)
  while the Overview is open, and keeps the answer five minutes. A read that fails leaves the rest standing.
- `src/main/line/line.ts` joins that with this computer's tasks and builds. The furthest stage a source knows of wins, but
  for a task that is open again after a merge.
- The figures are the cost report's own rows (`costReport`), over all time, billable or not. So they equal the export of
  the same requests.
- A change asked in review comes from the brain's record of the work (`sources/way-uses/`).

## Verified

- Tests of the joining, the reads, the call and the band; the band looked at with made-up data, light and dark.
- Not done: the walk of one item through all stages on the two test projects.

## Known gaps

- Cost and hours are of this computer only. Work of colleagues shows without figures.
- A pull request nobody linked is known by the number its branch starts with (`feature/412-…`). Without one it stands
  on the line by its own title.
- An item somebody started without a size, on another computer, shows only once it has a pull request.
- Azure DevOps gives at most 50 pull requests that ended, and 20 items without a size: the count then has a `+`.
- On GitHub two issues with one number show no cost of bots, since a bot's run is filed under the number alone.
- Dreaming about an item is not in its figures: it is filed under the project.
- A task finished without a pull request is no longer listed on the Overview.
