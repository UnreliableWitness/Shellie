# The Windows installer is signed, and the downloads are easier to find

2026-12-12. No spec: the owner asked for a signed release and for people to find the signed installer easily.

## What changed

- **Signing is on.** The `release` environment now has all six variables the `windows-release` job needs, so the
  job signs the app's `.exe` files and `Shellie-Setup.exe` with Azure Artifact Signing. The first signed release
  is v1.183.0, made from the same commit as v1.182.0 by pushing the tag by hand (there were no app changes to
  release). No code in the job changed for this; it already signed when the variables were present.
- **README.** Two large download buttons at the top (Windows, macOS) that always fetch the newest version, a line
  saying who signed them, and the Install table and note no longer say the Windows installer is unsigned.
- **Release pages.** The release step puts one line above the generated notes with direct links to that
  release's Windows installer and macOS disk image, and says whether the installer is signed. The line has no
  bullet, because Home's What's new card reads the bullets of a release body as the changes
  (`src/main/releaseNotes.ts`).
- **A tag pushed by hand releases macOS too.** v1.183.0 came out without the macOS build: on a tag push
  `release-needed` is skipped, and GitHub then skips `macos-release` as well, because it had no `always()` in its
  condition. It now runs whenever `windows-release` succeeded and made a release. v1.184.0 was tagged after this
  merged so the newest release has both platforms again.
- **Repository page.** The repository's website link (About, top right) points at the newest release.

## The Azure side (owner setup, not in the repo)

- Artifact Signing account `shellie-signing` (resource group `shellie-signing`, North Europe), Public Trust
  certificate profile `shellie-public`, organization identity "Hoebeke, Dries" (validation valid until 2029-03-15).
- The CI app `miac-ci-signing` has the role Artifact Signing Certificate Profile Signer on that profile and signs
  in through the `release` environment's OIDC trust.
- The signing certificates are short-lived (days) and renewed by Azure; signatures stay valid through the
  timestamp.

## Verified

- Release run 49019748125 (v1.183.0): "Verify signatures" passed for `Shellie-Setup.exe`, `Shellie.exe`, both
  `node.exe` copies and both `OpenConsole.exe` copies (`signtool verify /pa`, issued to "Hoebeke, Dries").
- `shortNotes` ignores the new download line: it only reads lines that start with `*` or `-`.

## Known gaps

- The download line and the macOS fix were not run before merging; v1.184.0 is their first run.
- SmartScreen can still warn for a new publisher until enough people have installed the app.
- The macOS link in the download line is dead on a release whose macOS build failed or was unsigned (the disk
  image is then not attached).
