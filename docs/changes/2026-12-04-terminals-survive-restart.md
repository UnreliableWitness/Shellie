# Terminals keep running over an update or restart

Task tabs and the brain's terminal now run in a terminal host: a detached process that outlives Shellie (2026-12-04, branch `feat/terminals-survive-restart`, spec `docs/superpowers/specs/2026-12-04-terminals-survive-restart-design.md`, plan `docs/superpowers/plans/2026-12-04-terminals-survive-restart.md`). Before this, a quit killed the pty host (a `utilityProcess`, a child of main), so an update twice a day stopped every agent mid-turn and every tab showed "Process ended". Now an update restart leaves the terminals running, and when Shellie is back each tab shows its scrollback and carries on live. Agent usage (OTLP) sent while Shellie is away is kept and handed to the usage receiver when Shellie is back.

How it works:

- The host is `src/terminalHost.ts` (built as `terminalHost.cjs`, a fourth main-target entry in `forge.config.mts`), with its logic in `src/main/terminalHost/`. `host.ts` holds the ptys and the last 200 000 characters of raw output per terminal (trimmed once it passes twice that, starting after a line break near the cut and never inside a surrogate pair). It exits by itself after 10 minutes with no running terminal, and stops every terminal and exits after 24 hours with no client connected.
- It runs on plain Node, not Electron: the fuses turn `RunAsNode` off and only load the app from the asar, so no Shellie binary can run it. The packaged app carries Node 22 LTS (v22.23.5) as `Resources/terminal-host-runtime/node` (`node.exe` on Windows). `tools/release/fetch-node.mjs` downloads it from nodejs.org, checks the checksum pinned in the script (darwin-arm64 and win-x64 only) and keeps the archive in `out/node-download/`. Forge's `prePackage` hook runs it, and CI runs it as a step of its own next to every Electron download.
- The host's folder (`terminalHostRoot` in `endpoint.ts`) holds the runtime copies, token, pid, spool and `host.log`. On a packaged Windows app it is `%LOCALAPPDATA%\Shellie\terminal-host\` (inside Squirrel's install folder, out of the roaming profile, since a copy is some 90 MB and none of it belongs on another machine); everywhere else (macOS, dev, `SHELLIE_USER_DATA`) it is `<userData>/terminal-host/`. Main passes it to the host as `--host-dir`. The pipe name still comes from user data.
- At the first terminal, `launch.ts` copies the Node binary, `terminalHost.cjs` and node-pty's runtime files to `terminal-host/runtime-<hash>/`, where the hash covers all of them (hashed once per process, shared by the launch and the cleanup). It copies to a temp folder and renames it, so a half copy is never used. Then it starts the host from the copy, detached and with stdio ignored, through `Platform.spawnDetached`, with main's environment minus `NODE_OPTIONS` and `NODE_PATH`. The client's wait for the new host (2 s) starts once the launch (the copy) is done, so a slow first copy does not use it up. An update that replaces the app bundle (or Squirrel's `app-x.y.z` folder) leaves the copy alone. At launch, a packaged app removes copies no live host runs from (each host names its folder in its pid file); a dev app leaves them alone, as it may share user data with the installed app. In dev, `npm start` runs the host on Electron as Node (`ELECTRON_RUN_AS_NODE`) from `.vite/build`, and needs no runtime.
- Main talks to the host over a Unix socket (`terminal-host/v1.sock`) or a named pipe (`\\.\pipe\shellie-terminal-host-<hash of userData>-v1`), in length-prefixed JSON frames (`frames.ts`, `protocol.ts`). A connection opens with a mutual challenge (`handshake.ts`) keyed with the token from `v1.token` (owner-only): the client sends `hello` with a random nonce, the host answers `challenge` with HMAC-SHA256(token, `host:<nonce>`) and a nonce of its own, the client checks that in constant time and answers `prove` with HMAC-SHA256(token, `client:<host nonce>`), and the host checks it and sends `welcome`. Anything else closes the connection, on either side. The token itself never goes over the socket or pipe, so a program that took the pipe name first learns nothing and gets no spawn. The host's hello timeout (5 s) covers the whole handshake. One client at a time: a new client replaces the old one. A dev app uses its own `v1-dev` host and never takes over the installed app's.
- `client.ts` (`TerminalHostClient`) is main's side and takes the place of `PtyHostClient` for terminals. The headless brain jobs stay on the old pty host. (Its unused terminal path was removed later, #456: see `2026-12-09-456-pty-host-run-only.md`.) `TerminalManager` can adopt a terminal from the host: the scrollback goes through the output filter (leak watch) like live output, and the colour-scheme state is rebuilt from it.
- At launch, before the window loads, `reattach.ts` lists the host's terminals and adopts each one that an open tab or a brain claims. It kills unclaimed running ones and forgets unclaimed exited ones. A terminal that ended while Shellie was away shows its exit code. If the host does not answer within 5 s, the window opens without the terminals, and the tabs take the "Process ended" path as before.
- Quitting (`quit.ts`): an update restart always keeps the terminals. A normal quit with terminals running asks "Keep N terminals running in the background?" (Keep running / Stop them, with "Don't ask again"). The answer is stored in the setting "When Shellie quits with terminals running" (Settings › Agents and terminals: ask, keep, stop). Escape or a failed dialog keeps them. Stop them kills every terminal (waiting at most 3 s) before the quit, then, if the host holds nothing that still runs (a terminal no tab took back keeps it), tells it to shut down instead of idling for 10 minutes. This never starts a host. On Windows, `--squirrel-uninstall` stops the host, waits for it to go, then removes `terminal-host/`.
- Usage while Shellie is away (`spool.ts`, `usagePort.ts`): a quit that keeps terminals asks the host to take the usage port. The host binds it once main has let go, answers `/v1/logs`, `/v1/metrics` and `/v1/attention` with success, and writes each body to `terminal-host/otlp-spool/`, keeping only the latest attention per terminal. `/v1/run` gets a 503 "Shellie is restarting". At launch main asks the host to let go of the port, binds it (retrying for 3 s), replays the spool through `UsageReceiver` and deletes what it took. Request ids it has seen are skipped, so nothing counts twice. When a client connects the host stops spooling. If the reattach timed out, main takes the port back once the host connects. What this protects: Claude Code's priced cost comes from its transcripts (`ClaudeTranscriptReader`, read by the ledger), not from OTLP. Its OTLP records feed the Usage panel and tie a task's session ids to its transcripts, which is how the ledger attributes that cost to the task. So for Claude Code the spool keeps the attribution and the Usage panel whole; the transcripts are on disk either way. Copilot CLI requests enter the ledger from the usage store, so for those the spooled records are what gets priced. After a main crash nothing is spooled: the host takes the port only on a quit (`takePort`), so usage sent between the crash and the next launch is lost.
- Agents that kept running still hold the attention token and `shellie run` token of the launch that started them. The host returns them per terminal, and main accepts them for that terminal's task until it exits.
- The packaged smoke check (`SHELLIE_SMOKE=1`) now spawns its pty through a terminal host of its own, in a temp user data folder. It shuts that host down and removes the folder afterwards. So CI proves that the runtime copies out of the package, starts on plain Node and loads node-pty.
- Only protocol version 1 exists, so there is no layer for older versions yet. The spec's rule (keep speaking an older host's version) applies from version 2 on.

Telemetry: `terminalHost.started`, `terminalHost.reattached` (`terminals`, `exitedMeanwhile`) and `terminalHost.connectFailed` (`reason`: `noRuntime`, `spawnFailed`, `timeout`, `refused`), listed in `docs/telemetry.md`. The host writes its own errors to `terminal-host/host.log` (capped at 1 MB).

Size: the Node binary adds about 113 MB to the macOS app (87 MB on Windows) before compression, and a copy of that size goes into the host's folder per build that changes the runtime files.

Verified:

- Unit and integration tests for each part: frames and the handshake (both sides refuse a wrong token; a squatting fake host gets neither the token nor a spawn), the host core (scrollback and its trim, list, attach, forget, idle and orphan exit), the socket server with a real host, the host folder per platform, the stop-on-quit shutdown rule, a launch slower than the connect wait, the client (reconnect, spawns during connect, host lost), the runtime copy and cleanup, `TerminalManager.adopt`, reattach, the quit flow, and the spool and port handover. `fetch-node.test.ts` checks the archive names and that a checksum mismatch is refused. Both pinned checksums were checked against real downloads (2026-12-04).
- `npm run package` on macOS (arm64): `Shellie.app/Contents/Resources/terminal-host-runtime/node` is there, and `.vite/build/terminalHost.cjs` keeps `require("node-pty")` external. `SHELLIE_SMOKE=1` on the packaged app passes. `ps` showed the host running on the copied `node` in the smoke check's temp folder, and afterwards no host was left and the folder was gone.

Checked in the app:

On the macOS dev app with a scratch `SHELLIE_USER_DATA` (2026-12-04, by the controller):

- Quitting with Keep running left the host running (ppid 1) with a shell loop in a task tab.
- A usage request POSTed to the receiver port while the app was down got 200 and was spooled.
- On restart the tab showed the earlier scrollback (tick-1..88, contiguous) and kept receiving live output; typed input worked. The spool was replayed (1 request) and the request appeared in the task's Usage data.
- Stop them killed the terminals but left the idle host running (no shutdown was sent). Fixed afterwards in this branch (the host is now shut down when nothing it holds runs). Re-checked on the dev app: after Stop them no host, no task shell and no socket, token or pid file remained within a second, also when no terminal had been opened; Keep running still kept the host and the shell loop, and the restart showed the earlier scrollback (tick-1..60) with live output and working input.

Not verified:

- A real update of the packaged macOS app with terminals running, and the signed build: whether Gatekeeper lets the copied `node` start from user data (it keeps its signature, since the copy is byte for byte, and Shellie writes it, so it carries no quarantine flag). See `docs/macos-release.md`.
- Anything packaged on Windows: a Squirrel update with a host running from the copy, the uninstall path, the host and ConPTY on plain Node, and the host's folder in `%LOCALAPPDATA%\Shellie\terminal-host\`.
- A real Claude turn surviving an update (the dev-app check used a shell loop).
- `%LOCALAPPDATA%\Shellie` is Squirrel's install folder too; how a Squirrel update and uninstall treat `terminal-host` there is unchecked.
- Windows job objects: if Shellie is started from a launcher that puts it in a kill-on-close job object, the detached host may die with the app. This needs a manual check on a packaged Windows install.

Known gaps:

- Windows: Node cannot set a named pipe's ACL, so the pipe is open to other local users, and any program can create the pipe name first. Thanks to the handshake such a program learns neither the token nor anything it can use, and gets no spawn; it can only keep Shellie's terminals from starting (the launch then times out).
- After a crash of main nothing is spooled (see Usage above): agent usage sent until the next launch is lost.

Left on purpose (minor, from the reviews):

- After a reattach timeout (5 s), a tab whose agent was not adopted starts a second terminal for the same id; the next launch keeps the newest running one and kills the original agent. Adopting on a later connect would avoid it; timeouts should be rare.
- Writes to the socket ignore backpressure, so replaying a large scrollback is written in one go.
- The host logs nothing when it starts or binds, only errors.
- On macOS, two hosts started at the same instant could both pass the probe before `listen`. The launcher starts once per process, and the single-instance lock covers the app.
- The token file is written to `<file>.<pid>.tmp` and renamed; a tmp file left over from earlier could keep a looser mode.
- The server test "close drops a client that sent nothing" waits on the client's connect, not the server's accept.
- Attaching an `n` the client already holds overwrites its entry silently.
- A pty attached after it exited stays in the client's map after a kill (a small leak).
- If an `open` never gets an answer from the host, a detach during it keeps the socket until the connect timeout.
- A kill while an adopted running terminal's scrollback is still pending may wait the whole kill timeout.
- Timing: how quickly `RunHub` answers a token could show whether it matched the current token or a held one.
- The cleanup of old copies (and its hash) starts in the same tick as the window, not after it shows.
- If adopting a terminal threw after its entry was set, the entry would stay while counted as not adopted (theoretical).
- A quit cancelled after the decision runs the cleanup again on the next quit (as before this change).
- Active time may be counted twice if main crashes in the middle of a replay (metrics have no request ids).
- `takePort` does not retry after a failed bind; no test covers a release while a request is in flight.
- The usage port is read at boot, so a later take-back uses the old port if Settings changed it.
- Live attention that arrives while the replay reads the spool can be overwritten by an older spooled one.
- Pid files from hosts without a runtime line protect nothing. That only matters for hosts from before this change, and none exist.
- Forge's `prePackage` fetch of Node throws on Linux (no pinned binary).
- Signing of the loose `Resources/terminal-host-runtime/node` by osx-sign is unproven until a signed CI run.
- The smoke check's 15 s connect timeout may be tight on a Windows CI runner copying 87 MB.
- The pdf.js warning "Cannot access the `require` function" shows in the packaged smoke check's output. It comes from the brain's PDF check, not the terminal host.
