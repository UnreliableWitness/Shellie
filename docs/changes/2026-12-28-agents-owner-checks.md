# Agents: issues from telemetry wait for the owner, and build scripts are the owner's

Asked by the owner. The rules are in `docs/agents.md` ("Trust", and the two file lists).

## How it works

- **Issues written from app telemetry wait for `agent:go`**, as product ideas did already: `source:health`,
  `source:performance` and `source:product`. Triage writes the spec, shows it whole and asks. Issues written from the
  repository itself (`source:simplify`, `source:gardener`) go on as before. `tools/agents/sources.mjs` decides it, from the
  label and the hidden block that the script writes; a source nobody judged yet waits.
- The owner's go is kept in the status block (`ownerGo`). Triage asks about an issue that was made ready without it, and
  the implementer's pick skips one, so open issues are covered too. A new triage needs a new go.
- Titles of such issues stay out of the prompts of the code review, the gardener and the triage of other issues, until they
  are built.
- **The gardener reads test reports only from CI runs of a push to `main`** in this repository (`test-runs.mjs`).
- **A card counts as dragged to Ready only when it moved after the last question.** Triage takes `agent:needs-owner`
  off and puts it on again at every question, so GitHub dates it, and takes off an `agent:go` given before. The sync reads the
  board again right before it passes on a go. `agent:needs-owner` now wins over `agent:ready` for the column.
- **`tools/ci/`, `tools/forge/` and `tools/windows-sign/` are never changed by an agent**, like `tools/release/`, nor any
  `node_modules` folder. Configs that npm, vite, Forge, oxlint or oxfmt pick up by name are the owner's to merge. Paths are
  compared without regard to capitals.
- `protected-files.test.ts` follows every workflow job with a secret, a login or a write token to the scripts and configs
  it runs, and fails when one is on neither list. The app's own code (`src/`, `reader/`) is not covered by the lists. It
  also keeps `.github/CODEOWNERS` the same as the list.

## Verified

`npm run lint`, `npm run typecheck`, the tests under `tools/`. Read-only against GitHub: the two ready health issues would be
asked about, their cards would not count as a go-ahead, and the run list gives 25 runs of `main`.

## Known gaps

- Not run in Actions yet.
- A pull request that was already open for a telemetry issue is not held by this.
- The test reads scripts by their text: a path put together while running is not seen.
- A person's report of a problem that a waiting telemetry issue describes is not recognised as its duplicate.
