# New pictures, and a private way to report a weak spot

The owner said yes on 2027-01-01 to three things that writing the public documentation (`2027-01-01-public-documentation.md`) had turned up.

## What changed

- **Pictures:** the nine screenshots and the tour in `docs/screenshots` show today's app. `dream.png` is now the Dreams tab with a way of working, as new rules no longer come straight from sessions. `tour.gif` starts with a press on Start.
- **`SECURITY.md`**, with GitHub's private vulnerability reporting, which the owner had switched on for this repository. The README and three pages of the documentation point to it.
- **Names in Azure:** `docs/telemetry.md`, `docs/agents.md` and `CLAUDE.md` no longer name the resource and resource group. They are no secret and give no access; a public page does not need them.

## How the pictures were made

The demo of shellie.dev is the real app on a made-up project. A copy of it was built against this commit, and headless Chrome took the pictures at 1440 wide, twice the size, made smaller to 1920. The tour is a recording of the demo's Start; the agent's words in it are written by hand. Nothing real was read and no AI was used.

## Known gaps

- Older change notes, specs and plans, and the git history, still have the Azure names.
- Dark theme only. `banner.jpg` and `social-preview.jpg` were left as they were.
