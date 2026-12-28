# A brain's file opens only when the file behind it is a document

Found by the weekly agent's safety look. Branch `open-real-file`.

## What changed

- **Opening a source** (`brain:openSource`) checked the name only. It now follows links first (`resolveInWorktree`): the real file has to be under `sources/` and be a document or a picture, and that file is what opens. A link to a document elsewhere under `sources/` still works.
- **Links in a shared brain come in as small text files** (`core.symlinks=false`), as they already did for a brain in a Teams folder and for the bots. A join clones with it; a brain joined or shared before gets the setting before its next pull that brings something in (`linksAsText`).

## Verified

New tests, each failing before the change: links out of the brain, to a program in it, to a page and through a linked folder are refused; a pulled link is a plain file and the brain stays clean. Tests, typecheck, lint.

## Known gaps

- Links that are already on disk in a joined brain stay links. Opening them is guarded; other code that reads files under `sources/` was not looked at here.
- Not tried in the running app. The test with links is skipped on Windows, where making one needs extra rights.
