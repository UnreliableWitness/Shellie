# macOS release

Every release carries a signed, notarized Apple Silicon build next to the Windows installer: `Shellie.dmg` (first
install) and `Shellie-darwin-arm64-<version>.zip` (what auto-update downloads). Intel Macs are not supported.

## Install

Open `Shellie.dmg` from the [latest release](https://github.com/UnreliableWitness/Shellie/releases/latest) and drag
Shellie to Applications. Start it from there.

Updates only work from `/Applications`. Started from the mounted DMG (or any other place), Shellie checks nothing and
shows a card, "Move Shellie to Applications to get updates", with **Move** (moves the app and relaunches it from
Applications) and **Not now** (hides the card until the next launch).

Switching from a source build: the signed app asks once for the "Shellie Safe Storage" keychain item. Choose **Always
Allow**; Deny makes every connection ask for its PAT again.

## How it ships

- `.github/workflows/ci.yml` job `macos-release` runs on `macos-latest` beside `windows-release` (since 2026-12-22;
  before, after it) with the version `release-needed` picked, so both platforms carry the same version. Its upload
  waits until `windows-release` has made the release, and adds only to a release whose tag is this commit
  (`tools/release/wait-for-release.mjs`). If Windows made no release, it publishes nothing. When another run released
  the commit meanwhile, both jobs end green without a new version.
- Signing is on when all the secrets below and the variable `APPLE_TEAM_ID` exist (`MAC_SIGN=true`). It imports the certificate into a temporary keychain
  (deleted in an `always()` step), signs with the hardened runtime (`assets/entitlements.mac.plist`), notarizes with the
  App Store Connect API key (`tools/forge/macSigning.mjs`) and uploads the DMG and ZIP to the run's release with
  `gh release upload --clobber`.
- Without all the secrets the build is unsigned and uploaded as a run artifact only, never to a Release. The step
  summary names the missing secrets (names only).
- A failed macOS job never touches the Windows release. Retry it with **Re-run failed jobs**; it uploads to the existing
  release.
- Auto-update (`src/main/autoUpdate.ts`) uses update.electronjs.org (`darwin-arm64`), same schedule as Windows.
- The app carries a plain Node binary, `Contents/Resources/terminal-host-runtime/node` (Node 22 LTS from nodejs.org,
  pinned with its checksum in `tools/release/fetch-node.mjs`): the terminal host runs on it, so terminals keep running
  over an update. `macSigning.mjs` signs it with every other file in the bundle (hardened runtime, the same
  entitlements; Node's JIT needs `allow-jit`). At the first terminal Shellie copies it, with the host's script and
  node-pty, to `~/Library/Application Support/Shellie/terminal-host/runtime-<hash>/` and starts it from there. The copy
  is byte for byte, so it keeps the signature.

## Owner setup

Once, about 20 minutes:

1. In Xcode or developer.apple.com, create a **Developer ID Application** certificate; export it with its private key
   from Keychain Access as a `.p12` with a password.
2. In App Store Connect › Users and Access › Integrations, create an **App Store Connect API key** with the Developer
   role; download the `.p8` and note the Key ID and Issuer ID.
3. Add to the GitHub `release` environment as secrets: `APPLE_CERT_P12_BASE64` (`base64 -i cert.p12`),
   `APPLE_CERT_PASSWORD`, `APPLE_API_KEY_P8_BASE64`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`; and as a variable
   `APPLE_TEAM_ID`.
4. Release (Actions › CI › Run workflow on `main`, or the next scheduled release; a push to `main` alone only runs the tests); check that the release has the `.dmg` and `.zip`.

## Manual check

Not done yet; it needs the setup above.

1. Install vN from the DMG into `/Applications` and start it.
2. Merge an app change to `main` and release it (Actions › CI › Run workflow on `main`, or the next scheduled release).
   Within about 25 minutes of the release (30 s first check, then every 10 minutes, and the update service keeps its
   answer for 15) the update card appears.
3. **Restart and update** relaunches on vN+1. This proves `quitAndInstall` gets past the `will-quit` hold (up to 2 s)
   in `src/main.ts`.
4. Launch another copy from the mounted DMG: the Move card shows; **Move** relaunches it from `/Applications`.
5. `codesign --verify --deep --strict /Applications/Shellie.app` and `spctl --assess` pass.
6. Open a terminal tab, then `codesign --verify --strict` on the copied
   `~/Library/Application Support/Shellie/terminal-host/runtime-*/node` passes and the terminal host runs from it
   (`ps -axo pid,ppid,command | grep terminalHost.cjs`). After the update in step 3 the tab is still running.

## Known gaps

- The first signed build, notarization and the vN to vN+1 update are unverified until the owner's setup.
- Entitlements are `allow-jit`, `allow-unsigned-executable-memory`, microphone, camera and Apple Events (for CLIs run
  in terminals, with matching usage descriptions in Info.plist). `disable-library-validation` may still be needed; the
  first signed run decides.
- The DMG itself is not signed or notarized (the `.app` inside is).
- Gatekeeper on the copied Node runtime outside the bundle is unverified: it is signed and notarized as part of the app
  and carries no quarantine flag (Shellie writes the copy itself), so it should start, but no signed build has run it.
- No Intel build, no delta updates.
