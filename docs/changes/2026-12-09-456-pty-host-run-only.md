# The pty host only runs headless jobs

Since terminals moved to the terminal host (#453, `2026-12-04-terminals-survive-restart.md`), the pty host's own terminal path (spawn, write, resize, kill, data, exit and the client's map of ptys) had no user left in the app; only tests still went through it. It is removed (issue #456, branch `agent/issues/456-pty-host-still-carries-a-full-terminal-p`). Nothing changes for users: terminals already ran in the terminal host, and brain jobs keep `ptyHost.run`.

- `PtyHostClient` (`src/main/ptyHost/client.ts`) only has `run`. When the host goes away its pending runs fail, and the next run starts a new host, as before.
- `createPtyHost` (`src/main/ptyHost/host.ts`) handles `run` and `cancelRun` only, and no longer takes node-pty: the pty host's utility process (`src/ptyHost.ts`) does not load it any more. The terminal messages are gone from `src/main/ptyHost/protocol.ts`.
- `ptySpawnOptions` and `PtyModule` moved to `src/main/terminalHost/host.ts`, their only user. `PtyOptions`, `PtyProcess` and `PtyListeners` moved to `src/main/terminalHost/client.ts`, which now also defines `TerminalHost`: `spawn`, `attach` and `detach`, all required. The terminal host's protocol spells out its own `spawned`, `spawnError`, `data` and `exit` messages instead of borrowing them from the pty host's.
- `TerminalManager` takes a `TerminalHost`, so its "This host cannot hand over terminals" check and the optional `detach` call are gone.
- Tests: the handler, smoke and `TerminalManager` tests run on an in-process terminal host (`tempTerminalHosts()` in `src/main/test-helpers/terminalHost.ts`, a temp dir per host), and `src/main/test-helpers/ptyHost.ts` is deleted. The pty host's client and host tests keep only the run tests; the client test now also checks that a run after a lost host starts a new one. The pty spawn options (xterm-256color, conpty.dll on Windows) are checked in the terminal host's test.

Not verified: Windows only through CI; the packaged app was not run (the pty host's utility process now starts without node-pty, which nothing in it used any more).
