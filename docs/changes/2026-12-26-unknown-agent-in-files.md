# A file from a newer Shellie with an agent this one does not know is no longer "damaged"

Release 0 of `docs/superpowers/specs/2026-12-26-codex-design.md`: it ships before the Codex tab, so that going back a
version after Codex arrives does not look like losing everything.

## What changed

Three files were checked as a whole, agent names included. One unknown agent made Shellie take the file for damaged,
set it aside and start empty: no tasks and repositories (`state.json`), no hours (`time.json`), no budget use
(`budget.json`). Now:

- **Tabs** of an unknown agent are left out; the task and everything else stay. The next save drops them for good.
- **Hours and budget use** of an unknown agent are kept as they are and not counted, until a version that knows the
  agent reads them. The hours are what a company invoices from, so they are never thrown away.

A tab without a kind, or a file that is really broken, is still set aside with a backup.

## Verified

A test per file, each seen to fail first. Versions before this one still take such a file for damaged.
