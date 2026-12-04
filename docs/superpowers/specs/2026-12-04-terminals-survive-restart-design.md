# Terminals survive an update or restart

Date: 2026-12-04. Status: approved approaches and choices; design for the owner's approval.

## Intent

When Shellie updates (twice a day since the scheduled releases) or is restarted, every task's terminals keep
running: a Claude Code or OpenCode turn in progress carries on, the dev server stays up, and when Shellie is back each
tab shows its scrollback and continues live, as if nothing happened. Orca does this, and the owner wants the same.

Why: an update now lands in the middle of work. Today the quit kills the pty host (a `utilityProcess`, a child of
main), so every agent loses its turn and every tab shows "Process ended" (#180) and starts again.

## Goals

- Terminal tabs (every kind: claude, opencode, copilot, shell, dev server, custom) and the brain's interactive
  terminal outlive the Shellie process: always on an update restart and a crash of main; on a normal quit when the
  owner says so (see Quit).
- After launch, each open tab reattaches to its running process: the scrollback is redrawn, live output continues,
  input, resize, kill, stop, restart and colour-scheme reports work as before.
- Works on Windows (the release target) and macOS, through updates of the installed app.
- Usage (OTLP) from agents that keep running is still priced and attributed to the task.

## Non-goals

- Brain headless jobs (`run`/`cancelRun`) do not survive. Their result goes to the main that started them. They keep
  running in a `utilityProcess` host as today (the current `src/main/ptyHost/` code, unchanged in behaviour).
- Surviving a reboot or logout. Processes die then; tabs behave as today (#180 path).
- Reattaching from a second Shellie instance at the same time (one client at a time).

## Anti-goals (a failure even if it works)

- An update or the old host's files on disk that block Squirrel's update or cleanup on Windows.
- Another local process or user that can read a terminal's output or type into it (the host holds tabs with secrets).
- Cost records lost or double-counted because main was away during the restart.
- Leak watch (masking Production values in agent tabs) bypassed by the scrollback replay.
- Stray hosts that live on forever after their terminals ended.

## Constraints and facts found

- The current host: `src/main/ptyHost/{protocol,host,client,utility}.ts`, bundled as `ptyHost.cjs` (forge third
  main-target entry). Main owns the scrollback (`TerminalManager`, 200 000 chars per terminal) and the output filter
  (leak watch); the host is a dumb pty relay.
- Electron fuses: `RunAsNode` is off, `OnlyLoadAppFromAsar` is on, so no Shellie binary (main or helper) can run a
  plain script outside the app. Orca copies a renamed Electron helper ("Orca Agents.app", about 97 MB) into
  `Application Support/orca/daemon-host/macos/terminal-host-<hash>/` and talks to it over
  `daemon/daemon-v<N>.sock` with a `.token` file; old protocol versions' sockets stay around.
- node-pty 1.2 is an N-API module, so the same `.node` binaries should load in plain Node (to confirm on both
  platforms, including `spawn-helper` on macOS and `conpty.dll` / the conpty worker on Windows).
- The OTLP receiver (`src/main/usage/UsageReceiver.ts`) listens on a fixed, configurable port in main, and agents get
  `OTEL_EXPORTER_OTLP_*_ENDPOINT` with that port at spawn (`telemetryEnv.ts`). While main is down, exports fail.
- Terminal ids are stable and stored in the task's `terminals` list; tabs already ask `terminals:buffer` at mount and
  treat `null` as "gone" (#180).
- Packaged Windows behaviour cannot be checked on the owner's Mac; Windows CI exists.

## Approaches considered

1. **Copy the host out of the app into userData and run it detached (chosen by the owner).** Survives the bundle or
   `app-x.y.z` folder being replaced on both platforms. Costs disk space and a runtime to ship.
2. **Run the host detached straight from the installed app.** Less work; fine on macOS, but on Windows a host running
   from the old `app-x.y.z` folder locks it, which can break Squirrel's cleanup or update. Rejected: the risk sits on
   the release platform, which cannot be checked here.
3. **Reopen tabs with `claude --resume` / `opencode --session` on launch.** Cheapest, but nothing keeps running.
   Rejected by the owner: "I want the sessions to keep going".

tmux/screen were not considered further: no Windows.

## Design

### Runtime: a standalone Node, copied per version (Claude's call)

Ship a pinned standalone Node binary as an `extraResource` (with `RunAsNode` off we cannot reuse Electron, and a
renamed Electron copy is larger). At launch, main makes sure `userData/terminal-host/<hash>/` holds `node`(`.exe`),
`terminalHost.cjs` and node-pty's runtime files, where `<hash>` covers all of them; it copies (to a temp folder, then
renames, so a half copy is never used) when missing. On macOS the copied `node` needs to stay signed and runnable
outside the bundle (check quarantine and Gatekeeper; Orca's copy is in an `app.noindex` folder to keep Spotlight off).

### Two hosts

- **Terminal host** (new, detached): ptys and their scrollback. Started with the platform's detached spawn
  (`detached: true`, stdio ignored, own process group on macOS; on Windows a new process group, no console window,
  and not in main's job object so it outlives it), from the copied folder, cwd the home folder.
- **Job host**: today's `utilityProcess` host, now for `run`/`cancelRun` only.

Both spawns go behind the `Platform` interface.

### Connection

- One terminal host per protocol version: socket `userData/terminal-host/v<N>.sock` on macOS, named pipe
  `\\.\pipe\shellie-terminal-host-<user>-v<N>` on Windows, with a pid file and a random token file
  (`v<N>.token`, owner-only permissions). A client must send the token first. (Node cannot set a named pipe's ACL; on Windows the token, in the user's
  own profile folder, is the guard. Found while planning.)
- At launch main looks for hosts of every version it speaks (newest first), connects, authenticates and asks for
  `list`. If none answers, it starts one of its own version when the first terminal is spawned.
- Messages are length-prefixed JSON frames. The protocol is today's `spawn/write/resize/kill` + `spawned/data/exit`,
  plus: `hello {version, token}`, `list` → terminals `{id, n, pid, taskId, startedAt, exited, exitCode}`,
  `attach {n}` → `scrollback {n, data}` then live `data`, and `forget {n}` (drop an exited terminal's record).
  Ids travel with each terminal so the host can answer `list` without main's state.
- One client at a time: a new `hello` replaces the old client (a stale main after a crash).

### Scrollback moves to the host

The host keeps the last 200 000 characters of **raw** output per terminal (as main does now). On reattach main gets
it with `attach`, runs it through the output filter (leak watch) like live output, and fills `TerminalManager`'s
buffer; the renderer then gets it through `terminals:buffer` as today. Mode-2031 state (`schemeReports`) is rebuilt
from the replay. Main keeps no second copy of raw output beyond what it already holds.

### Reattach at launch

Before the windows load, main connects and calls `list`. Every running terminal whose id is in a task's `terminals`
list (or is a brain's terminal, see below) is attached and registered in `TerminalManager` as running, with its original `SpawnOptions` rebuilt from the
task's tab definition. A terminal the host runs but no task knows (the task was discarded meanwhile) is killed.
Terminals that exited while main was away show their exit as now, with the exit code from `list`. A tab whose
terminal the host does not know falls back to today's path ("Process ended", autoStart).

### Quit, update and host lifetime (owner's choice, 2026-12-04)

- **Update restart** (`update:install`, the "Restart to update" action): main disconnects, it does not kill. A normal
  quit while an update waits is a normal quit (asks as below), since nothing relaunches right away.
- **Normal quit** (Cmd+Q, last window closed on Windows) with running terminals: Shellie asks "Keep N terminals
  running in the background?" (Keep running / Stop them) with a "Don't ask again" box that stores the answer in a
  setting (Settings, next to the other app settings, where it can be changed back). Stop them kills every terminal
  before the quit, as today. No running terminals: no question.
- **Crash of main**: nothing is asked; the terminals survive.
- Explicit kills (tab close, Stop, Finish, Discard) work as today.
- The host stops every terminal and exits when no client has been connected for 24 hours (owner's choice), and exits
  by itself when it has had no running terminal for 10 minutes. Either way it removes its socket, pid and token
  files. On launch main removes stale files whose pid is gone.
- An older Shellie (a downgrade) does not know a newer host's version and ignores it; that host ends through the two
  rules above. (Claude's call.)
- Windows uninstall (`--squirrel-uninstall`): stop the host (kill its terminals) and delete `terminal-host/`.
  (Claude's call.)
- Old copied folders (`terminal-host/<hash>`) are removed at launch when no host process runs from them.
- An update that changes the protocol: the old host keeps its terminals and main keeps speaking its version (the
  client keeps a compatibility layer per supported version, dropped after a few releases); new terminals go to a
  host of the new version.

### Usage while main is away (owner's choice: catch it)

The agents keep exporting OTLP to the fixed port while main is restarting (seconds to tens of seconds on an update),
and the owner invoices customers for that usage, so it must not be lost.

> Note (2026-12-04, final review): for Claude Code the invoiced amount does not depend on OTLP. The ledger prices
> Claude Code from its transcripts (`ClaudeTranscriptReader`); the OTLP records feed the Usage panel and map a task's
> session ids to its transcripts, which is how that cost is attributed to the task. So for Claude Code the spool keeps
> the attribution and the Usage panel, not the priced amount itself. Copilot CLI requests are priced from the usage
> store, so for those the spooled records are the priced ones. After a main crash nothing is spooled (the host takes
> the port only on a quit).

- When main quits with terminals left running, it tells the host to take the port; the host binds it as soon as main
  has released it (retrying briefly).
- The host answers `/v1/logs`, `/v1/metrics` (and any other OTLP path main accepts) with success and appends each
  request body, with its path, headers main reads and arrival time, to `userData/terminal-host/otlp-spool/`.
- `/v1/attention` is spooled the same way (the latest state per terminal is what matters). `/v1/run` gets a
  503 with a short "Shellie is restarting" message; a run in progress when main quits fails as it does today.
- At launch, main asks the host to release the port, binds it, then replays the spool through `UsageReceiver`'s
  normal handling and deletes it. A record sent twice is not counted twice: `UsageStore` already skips request ids it
  has seen.
- If the port cannot be taken (another program grabbed it), the host logs it and the gap is lost, as today.

### Tokens held by surviving agents (Claude's call)

A surviving agent keeps the attention token (`src/main.ts`, made per launch) and its task's `shellie run` token
(`RunHub`, per launch) from its spawn env. The host already holds each terminal's env; `list` returns those two
values per terminal over the authenticated channel, and main accepts them for that terminal's task alongside the new
ones until the terminal exits. Nothing new is written to disk.

### Brain terminal (Claude's call)

The brain's interactive terminal (`src/main/brain/brainTerminal.ts`, `taskId: brainTaskId(...)`) survives like task
tabs. At reattach, task tabs and brains each claim their own terminal ids; a running terminal that nobody claims
(its task or brain is gone) is killed.

### Telemetry

New events (to add to `docs/telemetry.md`): `terminalHost.started`, `terminalHost.reattached` (count of terminals,
count exited meanwhile), `terminalHost.connectFailed` (reason). No paths, ids or names.

## Testing

- Unit: the host's frame protocol, token check, scrollback trimming, `list`/`attach`/`forget`, idle exit; the client's
  reconnect and version fallback; `TerminalManager` registering attached terminals and filtering the replay.
- Integration (both platforms in CI): start a host as a real detached process, spawn a shell, drop the client, start a
  new client, attach, see the scrollback and type into it.
- By hand: the packaged app on macOS through a real auto-update with a Claude turn running and a dev server up; the
  same on Windows by the owner or a colleague.

## Left to the builder

- Which Node version and how it is fetched and signed in CI (`tools/release`), and the copy layout.
- Frame format details, the compatibility layer's shape, the exact idle timeout.
- How `TerminalManager` splits between "spawned here" and "attached" entries.
