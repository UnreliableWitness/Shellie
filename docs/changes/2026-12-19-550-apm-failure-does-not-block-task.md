# A failing apm install no longer blocks a new task

Date: 2026-12-19, branch `agent/issues/550-start-task-should-not-block`. Issue #550.

## What changed

- **`apm install --target <t>` failing is now a warning** in the task setup (`installAgentPackages` in
  `src/main/services/SetupRunner.ts`). Each target is tried; a failed one is logged and the next target still runs. The
  apm step then shows as a warning, for example "apm install failed for claude: apm install --target claude exited with
  code 1; continuing without it. Installed for copilot", and the later steps (terminals) run as usual. A timeout counts
  as a failure too.
- Committed files apm rewrote still go back to HEAD after a failure, and OpenCode agent files are only converted when
  the opencode target installed.
- The full apm output stays in the setup log.

## Why

A lockfile content hash mismatch made `apm install` exit with code 1, which failed the whole setup and left the user
on a failed task they could not start. apm packages are optional extras, and a missing apm was already a warning.

Nothing is retried or cleaned up automatically: apm says a hash mismatch may be a supply-chain attack, so the user reads
the message in the setup log and decides. If the package copies changed, `apm cache clean --yes` and a new
`apm install` fix it; if `apm.lock.yaml` changed, restore it from git first.

## Not in this change

- Fixing the hash mismatch for the user (`apm cache clean`, restoring `apm.lock.yaml`), or a retry button for apm.
- The failure rules of the other setup steps (git, worktree, copy), and the apm version check.

## Verified

- `SetupRunner.test.ts`: a failing first target still runs the second, the run ends `ok`, the apm step is `warn` with
  the failure in its detail and the terminals step runs; after a failure a rewritten `apm.lock.yaml` is still restored.
- `npm test`, `npm run typecheck`, `npm run lint`.

## Not verified

- The running app, and Windows (CI only).
