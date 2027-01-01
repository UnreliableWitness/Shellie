Shellie releases often, and mostly by itself. This page explains when a new version comes, what is in it, and how it reaches an installed app.

## When a version is made

| What happens | Result |
| --- | --- |
| 11:00 and 16:00 UTC, every day | One new version with every app change merged since the last one. That is 12:00 and 17:00 in Brussels in winter, 13:00 and 18:00 in summer |
| A maintainer runs the CI workflow on `main` by hand | The same, at once |
| A maintainer pushes a tag such as `v1.2.3` | Exactly that version |
| A merge to `main` | The tests run. No version |

GitHub can start a scheduled run late.

There is no new version when nothing in the app changed. Changes to docs, tests, the agents on GitHub, the phone reader and most developer tools do not count. The full list is in [needs-release.mjs](https://github.com/UnreliableWitness/Shellie/blob/main/tools/release/needs-release.mjs). A file that is not on that list counts as part of the app.

## The version number

The next version is the highest `vX.Y.Z` tag with one added to the middle number: after `v1.2.3` comes `v1.3.0`. The `version` in `package.json` stays `1.0.0`. CI fills in the real one while it builds.

## The steps

```mermaid
flowchart TD
    A["Scheduled run, or started by hand"] --> B{"App files changed<br/>since the last version?"}
    B -->|No| N["No version"]
    A --> C{"Did CI pass for<br/>this commit already?"}
    C -->|No| D["Run all tests"]
    C -->|Yes| E["Tests passed"]
    D --> E
    B -->|Yes| F["Build Windows and macOS"]
    E --> F
    F --> G["Windows: sign, make the GitHub release"]
    F --> H["macOS: sign, have Apple check it"]
    G --> I["Add the macOS files to that release"]
    H --> I
```

Both builds are started and checked before they go out (`tools/forge/smoke.mjs`). When the macOS build fails, the Windows release stays as it is, and the macOS job can run again to add its files.

## What is in a release

| File | For |
| --- | --- |
| `Shellie-Setup.exe` | Installing on Windows |
| `Shellie.dmg` | Installing on a Mac with Apple Silicon |
| `RELEASES` and a `.nupkg` file | Updates on Windows |
| `Shellie-darwin-arm64-<version>.zip` | Updates on macOS |

CI signs a build only when everything it needs for signing is there. A Windows release without a signature has "(unsigned)" in its title. An unsigned macOS build is never added to a release.

You find all versions under [Releases](https://github.com/UnreliableWitness/Shellie/releases). The notes are made from the titles of the merged pull requests, so a title should say what changed for the person who uses Shellie.

## How an installed app updates

1. Shellie looks for a new version 30 seconds after it starts, then every 10 minutes. It asks update.electronjs.org, a free service that reads the GitHub releases.
2. It downloads the new version in the background.
3. A card offers **Restart and update**.

That service remembers its answer for 15 minutes, so an open app sees a new version within about 25 minutes.

Terminals keep running while Shellie restarts for an update. See [Terminals](Terminals).

An app does not update when:

- it was built from source;
- it is on a Mac and does not run from the Applications folder;
- `"autoUpdate": false` is in `settings.json` in the [data folder](Data-on-disk).

## Limits

- macOS: Apple Silicon only.
- Linux: `forge.config.mts` names Linux packages, but CI does not build or test them.
- There is one line of versions. Older ones get no fixes.

## For a change you make

- Your change is in the next version after its merge, if it touches the app.
- There is no changelog to edit. Write a change note instead. See [Contributing](Contributing).
- For signing and the manual macOS checks, maintainers use [macos-release.md](https://github.com/UnreliableWitness/Shellie/blob/main/docs/macos-release.md).

## See also

- [Install and first start](Install-and-first-start)
- [Build and test](Build-and-test)
- [Agents on GitHub](Agents-on-GitHub)
