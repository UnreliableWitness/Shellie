# Git that isn't on PATH, and a plain message when there is none

A colleague could not use a brain shared on GitHub: "Can't reach … on github.com: spawn git ENOENT". Shellie started
`git` by its bare name, so a machine where git is not on Shellie's PATH (Git for Windows not installed, installed
without adding itself to PATH, or installed after Shellie was started) could not run any git command, and the
message was Node's.

## What changed

- `src/main/services/gitBinary.ts`: `findGit()` takes git from PATH, else on Windows from where Git for Windows
  installs itself (`%ProgramW6432%`, `%ProgramFiles%`, `%ProgramFiles(x86)%`, `%LOCALAPPDATA%\Programs`, each
  `\Git\cmd\git.exe`). `GitClient` runs that git; the path is kept once found.
- `GitClient`: an ENOENT is now "Git isn't installed on this computer, or Shellie can't find it. Install Git for
  Windows (…), then quit and reopen Shellie." (on macOS: `xcode-select --install`), or "The folder … does not exist."
  when it is the folder git runs in that is missing (Node says ENOENT for both).
- A shared brain's "Can't reach" shows that message alone (`cantReach` in `brain/share/repoSignIn.ts`).

## Verified

- Unit tests for `findGit` (PATH, Program Files, per-user install, none), the missing-folder message and
  `cantReach`; typecheck and lint.

## Not verified

- Not run on a Windows machine without git; terminals the person opens still use their own PATH.
