# Agents that only `.zshrc` puts on PATH are found on a Mac

A Claude Code tab said `zsh:1: command not found: claude` while `claude` worked in every terminal.

## Why

An app opened from the Dock has the PATH `/usr/bin:/bin:/usr/sbin:/sbin`. Shellie starts agents, setup commands and checks with
`zsh -l -c`, which reads `.zprofile` but not `.zshrc`. Claude Code's own installer puts `claude` in `~/.local/bin`, and that folder is
usually added to PATH in `.zshrc`. Shellie's own **Install** for Claude Code runs that installer.

## How it works

- `addShellPath` (`src/main/setup/shellPath.ts`) runs at the start of the app and after an install from the setup list. It adds
  `~/.local/bin` at once, then asks the user's interactive shell for its PATH in the background and adds what is missing.
- Folders are added at the end of Shellie's own PATH, so a program that was found before is still the same one. Only absolute
  folders are taken.
- A shell that fails or takes more than 10 seconds changes nothing; `~/.local/bin` is there anyway.
- `Platform.shellPath` says what to ask. Windows has none: it reads the registry (`refreshPath`).

## Verified

- Unit tests, two of them with a real zsh: an agent in a folder only `.zshrc` knows goes from exit 127 to found, and a `.zshrc`
  that hangs is ended.
- On the Mac where it was seen, with the PATH of the running app: the launch command of a Claude Code tab went from exit 127 to
  Claude Code's version.

## Known gaps

- Not seen in a packaged app opened from the Dock yet.
- A tab that opens before a slow `.zshrc` has answered misses folders other than `~/.local/bin`. Restart the tab.
- A `.zprofile` that sets PATH from nothing, without `$PATH` in it, drops the added folders again.
