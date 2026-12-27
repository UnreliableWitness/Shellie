# The apm step no longer starts apm twice, and says where its time goes

Date: 2026-12-27, branch `faster-apm-step`.

## Why

The owner found setting up a task slow in a Windows project. Telemetry over 21 days (4 Windows installs, 107
setups): a setup takes 26 s at the median, and the apm step alone 29 s where it runs, nearly always for one
target. By hand on the owner's computer a fresh `apm install --target claude` took 14.6 s and a repeat with nothing
to do 5.2 s. So about half of the step was not the install.

## What changed

- **No `apm --version` before the install.** It started apm once more only to learn whether it is there, and
  starting apm takes seconds on Windows. The install now runs through `Platform.shellCommand(cmd, 'apm')`: the
  shell ends with code 127 when no such command is installed. A POSIX shell does that by itself; PowerShell is
  asked first with `Get-Command`, because its own error for a missing command is a localised text with code 1.
  The step still ends as the warning "apm is not installed, skipped".
- **`apm install` runs with `--verbose`**, so apm prints one line per phase ("Phase: resolve -> 0.496s"). The
  setup log gets longer by those lines.
- **Metric `setup.apm.ms`** with `part`: `install`, `git` and `apm.<phase>`, added up over the targets
  (`docs/telemetry.md`). `SetupEvent` carries them as `timings` on the apm step.

## Tried and not built

Copying `apm_modules/` from the main checkout into a new worktree. With apm 1.0.2 on macOS and one package
(obra/superpowers, 357 files, 3 MB): fresh worktree 1.1 s, the same with `apm_modules/` copied in first 1.2 s,
without apm's cache 3.0 s, repeat 0.8 s. apm's own cache already skips the download.

## Verified

- `SetupRunner.test.ts` (fake apm): the calls, the missing-apm warning, the timings with phases added up.
  `windows.test.ts`: the PowerShell command text.
- The phase pattern against real `apm install --verbose` output of apm 1.0.2 (14 phase lines).
- `npm run typecheck`, `npm run lint`.

## Not verified

- Windows with a real apm: how much the step gains there, and that `Get-Command` finds apm however it was
  installed. The Windows CI run covers the fake `apm.cmd` only.
- Which phase holds the rest of the time on Windows. Read `setup.apm.ms` by `part` once the release is in use;
  that decides the next step.
