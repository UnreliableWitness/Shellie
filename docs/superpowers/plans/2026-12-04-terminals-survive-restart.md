# Terminals Survive an Update or Restart: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Task tabs and brain terminals keep running in a detached terminal host while Shellie updates, quits or
crashes, and reattach with their scrollback when Shellie starts again; agent usage sent meanwhile is spooled and priced.

**Architecture:** A new terminal host (`src/terminalHost.ts`, logic in `src/main/terminalHost/`) runs as a detached
process from a per-version copy in `userData/terminal-host/<hash>/`, on a standalone Node runtime. Main talks to it
over a Unix socket / named pipe with length-prefixed JSON frames and a token. `TerminalManager` uses it for ptys;
the existing `utilityProcess` pty host keeps headless brain jobs only. While main is away the host also binds the
OTLP port and spools what arrives.

**Tech Stack:** Electron 3x, TypeScript, node-pty 1.2 (N-API), `node:net`, `node:http`, Vitest, Electron Forge.

**Spec:** `docs/superpowers/specs/2026-12-04-terminals-survive-restart-design.md`

## Global Constraints

- Scrollback per terminal: last 200 000 characters, raw, kept in the host.
- Host exits by itself after 10 minutes with no running terminal; kills every terminal and exits after 24 hours with
  no client connected.
- One host per protocol version: `TERMINAL_HOST_VERSION = 1`. Endpoint names carry the version and a flavour
  (`dev` when `!app.isPackaged`, else none) so a dev app never takes over the installed app's host.
- Socket `userData/terminal-host/v<N>[-dev].sock` (macOS); pipe `\\.\pipe\shellie-terminal-host-<sha256(userData) first
  12 hex>-v<N>[-dev]` (Windows). Token file `v<N>[-dev].token` (32 random bytes hex, mode 0600), pid file
  `v<N>[-dev].pid`, spool `userData/terminal-host/otlp-spool/`.
- A client's first frame must be `hello` with the right token (constant-time compare) or the connection is closed.
  One client at a time; a new authenticated `hello` replaces the old client.
- Leak watch: replayed scrollback goes through `TerminalManager`'s output filter exactly like live output.
- Brain headless jobs (`run`/`cancelRun`) stay on `PtyHostClient` + `utilityPtyHost`, unchanged.
- All detached spawning goes behind the `Platform` interface.
- Spawned processes, shell and path logic are unchanged otherwise; Windows keeps `useConptyDll: true`.
- New telemetry events, listed in `docs/telemetry.md`: `terminalHost.started`, `terminalHost.reattached`
  (`terminals`, `exitedMeanwhile`), `terminalHost.connectFailed` (`reason`: `noRuntime|spawnFailed|timeout|refused`).
  No paths, ids or names.
- Formatting: oxfmt (not prettier). Checks: `npm test`, `npm run typecheck`, `npm run lint`.
- A change note `docs/changes/2026-12-04-terminals-survive-restart.md` (never notes in CLAUDE.md).

## Review Focus

1. **Spawn races at reattach:** a tab mounts and calls `terminals:buffer` before reattach finished. Expected: reattach
   completes before any window loads (Task 7 awaits it in boot, with a 5 s timeout after which tabs fall back to
   today's "Process ended" path). Test in Task 7.
2. **Host gone between list and attach** (killed, crashed): expected every attached terminal exits with
   `UNKNOWN_EXIT` and `hostLost`, and the next spawn starts a new host. Test in Task 4.
3. **Stale socket/pid files** after a crash or reboot: connecting to a dead socket must not hang boot; stale files are
   removed and a new host starts on the first spawn. Test in Task 5.
4. **Output split across frames and multi-byte characters**: frames carry strings, never cut mid UTF-16 pair; a frame
   larger than one `data` event is reassembled. Test in Task 1.
5. **Port handover fails** (main restarts so fast the host has not released the port, or another program holds it):
   main retries the bind for 3 s after asking the host to release, then reports the receiver error as today; the spool
   is still replayed. Test in Task 9.

---

### Task 1: Wire format and protocol types

**Files:**
- Create: `src/main/terminalHost/protocol.ts`, `src/main/terminalHost/frames.ts`
- Test: `src/main/terminalHost/frames.test.ts`

**Interfaces:**
- Produces:
  - `TERMINAL_HOST_VERSION = 1`
  - `TerminalMeta = { id: string; taskId: string; command: string; args: string[]; cwd: string; filtered?: boolean; env?: Record<string,string>; cols?: number; rows?: number }` (main's `SpawnOptions`, stored opaquely by the host)
  - `HostTerminal = { n: number; meta: TerminalMeta; pid: number; startedAt: number; exited: boolean; exitCode?: unknown }`
  - `ToTermHost = { t:'hello'; version: number; token: string } | { t:'spawn'; n; file; args; cols; rows; cwd; env; meta: TerminalMeta } | { t:'write'|'resize'|'kill'|'forget'; n; ... } | { t:'list'; q: number } | { t:'attach'; n } | { t:'takePort'; port: number; attentionTokens: string[] } | { t:'releasePort'; q: number } | { t:'shutdown' }`
  - `FromTermHost = { t:'welcome'; version: number; pid: number } | { t:'spawned'|'spawnError'|'data'|'exit' as in src/main/ptyHost/protocol.ts } | { t:'listed'; q; terminals: HostTerminal[] } | { t:'scrollback'; n; data: string } | { t:'portReleased'; q; spool: string | null }`
  - `encodeFrame(m: unknown): Buffer` (4-byte big-endian length + UTF-8 JSON) and `class FrameDecoder { push(chunk: Buffer): unknown[] }`; frames over 64 MiB throw `Error('frame too large')`.
  - `n` numbers are allocated by main's client, as in today's pty host. The host keeps them across clients, so a new client continues numbering from `max(n)+1` of the `listed` answer.
  - Only v1 exists, so there is no compatibility layer yet; the spec's rule (keep speaking an older host's version) applies from v2 on.

- [ ] **Step 1: Write the failing tests** in `frames.test.ts`:
  - `round-trips messages split at every byte boundary`: encode `{t:'data',n:1,data:'é😀x'}` twice, feed the
    concatenation to a decoder one byte at a time, expect both messages back equal.
  - `decodes several frames from one chunk`.
  - `rejects a length over 64 MiB`: header `0x04000001` → `push` throws `frame too large`.
- [ ] **Step 2: Run** `npx vitest run src/main/terminalHost/frames.test.ts` — FAIL (module missing).
- [ ] **Step 3: Implement** `protocol.ts` (types and constant only) and `frames.ts`.
- [ ] **Step 4: Run** the same command — PASS.
- [ ] **Step 5: Commit** `git commit -m "Terminal host: wire format and protocol"`.

### Task 2: Terminal host core (ptys, scrollback, list/attach, lifetime)

**Files:**
- Create: `src/main/terminalHost/host.ts`
- Test: `src/main/terminalHost/host.test.ts` (fake `PtyModule` from `src/main/ptyHost/host.ts`'s type, fake timers)

**Interfaces:**
- Consumes: Task 1 types; `PtyModule` from `src/main/ptyHost/host.ts`.
- Produces: `createTerminalHost(pty: PtyModule, o: { now(): number; setTimer: typeof setTimeout; clearTimer: typeof clearTimeout; exit(): void }): TerminalHostCore` with
  - `connect(send: (m: FromTermHost) => void): { receive(m: ToTermHost): void; close(): void }` — one client; a second `connect` closes the first (its later messages are ignored).
  - `running(): number`, `terminals(): HostTerminal[]`, `envTokens(): string[]` (every `SHELLIE_ATTENTION_TOKEN` in running terminals' `env`, used by Task 9).
- Rules: `spawn` as in `src/main/ptyHost/host.ts` (same options incl. `useConptyDll` on win32) plus `meta` kept;
  output appended to a per-terminal raw buffer trimmed to the last 200 000 chars, and sent as `data` only to the
  current client **after** that client has `attach`ed `n` (a `spawn` from the current client counts as attached);
  `attach` sends `scrollback` with the buffer then live `data`; `exit` is kept (`exited`, `exitCode`) until `forget`
  or `kill`; `kill` on an exited one forgets it. With no client, output is still buffered.
- Lifetime: 10-minute timer starts whenever `running() === 0` (cancelled by a spawn) → `exit()`; 24-hour timer
  starts when no client is connected (cancelled by `connect`) → kill all, then `exit()`. `shutdown` → kill all,
  `exit()`.

- [ ] **Step 1: Write the failing tests:**
  - `spawns, streams to the client and keeps scrollback` (fake pty emits 'abc'; client gets `spawned`, `data`).
  - `a new client gets nothing until attach, then scrollback then live data`.
  - `trims scrollback to the last 200000 characters`.
  - `list returns meta, pid, exited and exitCode`.
  - `a second connect replaces the first; the first's messages are ignored`.
  - `exits after 10 minutes with nothing running, not before; a spawn cancels it`.
  - `kills every terminal and exits after 24 hours without a client; a connect cancels it`.
  - `envTokens lists the attention tokens of running terminals only`.
- [ ] **Step 2: Run** `npx vitest run src/main/terminalHost/host.test.ts` — FAIL.
- [ ] **Step 3: Implement** `createTerminalHost`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `git commit -m "Terminal host: ptys, scrollback and lifetime"`.

### Task 3: Host server, endpoint files and entry point

**Files:**
- Create: `src/main/terminalHost/endpoint.ts`, `src/main/terminalHost/server.ts`, `src/terminalHost.ts`
- Modify: `forge.config.mts` (add main-target entry `src/terminalHost.ts`, next to `src/ptyHost.ts`)
- Test: `src/main/terminalHost/server.test.ts`, `src/main/terminalHost/endpoint.test.ts`

**Interfaces:**
- Produces:
  - `hostFiles(userData: string, o: { version: number; dev: boolean; platform: NodeJS.Platform }): { dir: string; address: string; token: string; pid: string; spool: string }` (names per Global Constraints).
  - `serveTerminalHost(core: TerminalHostCore, files: ReturnType<typeof hostFiles>): Promise<{ close(): Promise<void> }>` — writes the token file (0600) and pid file, listens on `address` (on macOS removes a stale socket file first), requires `hello` with the token as first frame (else closes the socket), answers `welcome`, pipes frames to `core.connect`. `close()` removes socket, token and pid files.
  - `src/terminalHost.ts`: reads `--user-data <dir> --version <n> [--dev]` from argv, `require('node-pty')`, builds the core with real timers and `exit: () => server.close().then(() => process.exit(0))`, catches `uncaughtException` to log to `<dir>/terminal-host/host.log` (append, 1 MB cap).
- Windows note: Node cannot set a pipe ACL; the token (in the user's own profile folder) is the guard. Record this in the change note.

- [ ] **Step 1: Write the failing tests:**
  - endpoint: `names the socket, token and pid per version and flavour`; `uses a pipe name on win32 that does not contain the user data path`.
  - server (real socket in a temp dir, core with fake pty): `refuses a client whose first frame is not hello with the token`; `welcomes a client with the token and relays spawn`; `writes the token file with mode 0600` (skip on win32); `close removes the socket, token and pid files`; `starts over a stale socket file`.
- [ ] **Step 2: Run** `npx vitest run src/main/terminalHost/` — FAIL.
- [ ] **Step 3: Implement** endpoint, server and entry; add the forge entry.
- [ ] **Step 4: Run** the tests and `npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Terminal host: socket server and entry"`.

### Task 4: Main's client for the terminal host

**Files:**
- Create: `src/main/terminalHost/client.ts`
- Test: `src/main/terminalHost/client.test.ts` (against `serveTerminalHost` in-process with real node-pty, like `src/main/test-helpers/ptyHost.ts`)
- Create: `src/main/test-helpers/terminalHost.ts` (in-process server in a temp dir, returns the client)

**Interfaces:**
- Consumes: Tasks 1–3; `PtyHost`, `PtyListeners`, `PtyProcess` from `src/main/ptyHost/client.ts`.
- Produces: `class TerminalHostClient implements PtyHost` with
  - `constructor(o: { files: HostFiles; launch(): Promise<void>; connectTimeoutMs?: number /* 2000 */ })`
  - `connect(): Promise<HostTerminal[] | null>` — connects to an existing host if one answers (`hello`/`welcome`, then `list`); null when none (no host is started by connect).
  - `attach(n: number, on: PtyListeners): { proc: PtyProcess; scrollback: Promise<string> }`
  - `spawn(o: PtyOptions & { meta: TerminalMeta }, on)` — like `PtyHostClient.spawn`; when not connected, calls `launch()` then connects (retry every 100 ms up to `connectTimeoutMs`), and fails the spawn with `The terminal host did not start` on timeout.
  - `detach(): void` — closes the socket without killing anything.
  - `takePort(port: number, attentionTokens: string[]): void`, `releasePort(): Promise<string | null>` (spool dir or null; resolves null after 2 s if no host).
  - On socket close not caused by `detach`: same as `PtyHostClient.gone()` (spawned ptys exit with `hostLost`, pending spawns reject `The terminal host stopped`).
- `PtyOptions` gains optional `meta`; `PtyHostClient` ignores it.

- [ ] **Step 1: Write the failing tests:**
  - `connect returns null when no host runs`.
  - `spawn launches the host when none runs, then streams output` (launch starts the in-process server).
  - `a second client attaches to a running terminal, gets its scrollback and types into it` (spawn `sh -c 'read x; echo got:$x'` / PowerShell equivalent via `Platform`, detach, new client, `connect`, `attach`, write `hi\r`, expect `got:hi`).
  - `ptys exit with hostLost when the host goes away` (close the server).
  - `releasePort resolves null without a host`.
- [ ] **Step 2: Run** `npx vitest run src/main/terminalHost/client.test.ts` — FAIL.
- [ ] **Step 3: Implement** `TerminalHostClient` and the test helper.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `git commit -m "Terminal host: main's client"`.

### Task 5: Runtime copy and detached launch

**Files:**
- Create: `src/main/terminalHost/launch.ts`
- Modify: `src/main/platform/Platform.ts`, `darwin.ts`, `windows.ts` (+ their tests)
- Test: `src/main/terminalHost/launch.test.ts`

**Interfaces:**
- Produces:
  - `Platform.spawnDetached(file: string, args: string[], o: { cwd: string; env: Record<string,string> }): void` — darwin: `child_process.spawn` with `detached: true`, `stdio: 'ignore'`, then `unref()`; windows: the same plus `windowsHide: true` (detached gives a new process group outside main's console; verify on Windows CI that it outlives the parent, see Step 1).
  - `ensureHostCopy(o: { sourceDir: string; userData: string; files: string[] }): Promise<string>` — hash (sha256 of every file's bytes, first 16 hex) → `userData/terminal-host/runtime-<hash>/`; copies to `runtime-<hash>.tmp-<random>` then renames; returns the dir; an existing dir is reused.
  - `removeOldCopies(userData: string, keep: string, inUse: (dir: string) => boolean): Promise<void>`.
  - `removeStaleFiles(files: HostFiles, alive: (pid: number) => boolean): Promise<void>` — deletes socket/token/pid when the pid file's pid is not alive.
  - `hostLauncher(o: { platform: Platform; packaged: boolean; resourcesPath: string; appDir: string; userData: string; dev: boolean }): () => Promise<void>` — packaged: `ensureHostCopy` of `resources/terminal-host-runtime/node[.exe]`, `terminalHost.cjs` and the unpacked `node_modules/node-pty` tree, then `spawnDetached(<copy>/node, [<copy>/terminalHost.cjs, '--user-data', userData, '--version', '1'])`; dev: `spawnDetached(process.execPath, [appDir/.vite/build/terminalHost.cjs, ..., '--dev'], { env: { ELECTRON_RUN_AS_NODE: '1' } })` with node-pty resolved from the repo.
- `inUse` for copies: a host's pid file names a live pid whose command line contains the dir (darwin `ps -o args= -p`, windows `wmic`/PowerShell `Get-CimInstance Win32_Process`); keep it behind `Platform.processCommandLine(pid): Promise<string | null>`.

- [ ] **Step 1: Write the failing tests:**
  - `ensureHostCopy copies once per content hash and reuses it`; `a half copy (tmp dir) is never returned`.
  - `removeOldCopies keeps the current and in-use copies`.
  - `removeStaleFiles removes files of a dead pid and keeps a live one's`.
  - Platform: `spawnDetached starts a process that outlives the parent` — spawn a Node child that itself
    `spawnDetached`s `node -e "setTimeout(()=>require('fs').writeFileSync(f,'ok'),1500)"` and exits at once; expect the
    file after 3 s. Runs on macOS and Windows CI.
- [ ] **Step 2: Run** `npx vitest run src/main/terminalHost/launch.test.ts src/main/platform` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `git commit -m "Terminal host: per-version runtime copy and detached launch"`.

### Task 6: TerminalManager adopts running terminals

**Files:**
- Modify: `src/main/services/TerminalManager.ts`
- Test: `src/main/services/TerminalManager.test.ts`

**Interfaces:**
- Consumes: `TerminalHostClient` (Task 4), `HostTerminal`.
- Produces:
  - `spawn` passes `meta: options` (the `SpawnOptions`, `env` = `options.env` only, not the merged env) to `host.spawn`.
  - `adopt(t: HostTerminal): Promise<void>` — registers an entry with `options = t.meta`, `startedAt = t.startedAt`; running: `host.attach(t.n, listeners)` with the same listeners `spawn` builds (extract them into one private method), then feeds `scrollback` through `filtered` + `deliver` and `schemeReportsAfter`; exited: entry with `exited`, `exitCode = normaliseExitCode(t.exitCode)` and the scrollback.
  - `detachAll(): void` — forgets every entry without killing (calls `host.detach()`).
  - `heldTokens(): { attention: Set<string>; run: Map<string, string> }` — from running entries' `options.env`: `SHELLIE_ATTENTION_TOKEN`s, and `SHELLIE_RUN_TOKEN` → taskId.
  - The host type widens to `PtyHost & Partial<Pick<TerminalHostClient,'attach'|'detach'>>`.

- [ ] **Step 1: Write the failing tests** (with `src/main/test-helpers/terminalHost.ts`):
  - `adopt shows the scrollback and continues live output` (manager A spawns, `detachAll`; manager B on a new client adopts; `buffer(id)` holds the old output; new output arrives as `data`).
  - `adopt runs the scrollback through the output filter` (filter masks `SECRET`; adopted buffer holds the mask).
  - `adopt keeps colour scheme reports on when the scrollback turned mode 2031 on`.
  - `adopt of an exited terminal gives its exit code`.
  - `heldTokens lists running terminals' tokens only`.
- [ ] **Step 2: Run** `npx vitest run src/main/services/TerminalManager.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS (existing tests unchanged).
- [ ] **Step 5: Commit** `git commit -m "TerminalManager: adopt terminals from the terminal host"`.

### Task 7: Reattach at launch, claims and old tokens

**Files:**
- Create: `src/main/terminalHost/reattach.ts`
- Modify: `src/main.ts` (lines ~366–370 host wiring; boot before the main window loads), `src/main/secrets/RunHub.ts` (`taskFor` fallback), `src/main/usage/UsageReceiver.ts` (attention token check)
- Test: `src/main/terminalHost/reattach.test.ts`, `RunHub.test.ts`, `UsageReceiver.test.ts`

**Interfaces:**
- Consumes: Tasks 4–6.
- Produces:
  - `claimTerminals(list: HostTerminal[], claimed: (id: string) => boolean): { adopt: HostTerminal[]; kill: HostTerminal[] }` — claimed = id in some task's `terminals` or equals some brain's `terminal?.id`.
  - `reattach(o: { client; terminals: TerminalManager; claimed; timeoutMs: number /* 5000 */; track(event, props) }): Promise<void>` — `connect`, `claimTerminals`, `adopt` each, kill the rest (`kill` frame), sends `terminalHost.reattached`; on timeout or error logs `[terminals] reattach failed` and sends `terminalHost.connectFailed`.
  - `RunHub` constructor option `held?: () => Map<string,string>`; `taskFor(token)` checks held tokens (constant time) when no current token matches.
  - `UsageReceiver` attention option becomes `{ tokens(): Set<string>; onSignal }` (current token ∪ `terminals.heldTokens().attention`).
  - main.ts: `terminals = new TerminalManager(terminalHost)`; brain jobs keep `ptyHost.run`; boot runs `removeStaleFiles`, then awaits `reattach` before creating the main window, then `removeOldCopies` in the background; `releasePort` (Task 9) happens before `receiver.start`. The `launch` given to the client sends `terminalHost.started` after a successful start and `terminalHost.connectFailed` (`noRuntime`/`spawnFailed`/`timeout`) otherwise.

- [ ] **Step 1: Write the failing tests:**
  - `claimTerminals adopts tabs and brain terminals and kills the rest`.
  - `reattach gives up after the timeout and leaves the manager empty` (client whose `connect` never resolves).
  - RunHub: `taskFor accepts a running terminal's old token for its task`; `refuses it once that terminal has exited`.
  - UsageReceiver: `accepts attention from an old token held by a running terminal`.
- [ ] **Step 2: Run** the three test files — FAIL.
- [ ] **Step 3: Implement** and wire main.ts.
- [ ] **Step 4: Run** tests + `npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `git commit -m "Reattach running terminals at launch"`.

### Task 8: Quit flow, setting and uninstall

**Files:**
- Create: `src/main/terminalHost/quit.ts`
- Modify: `src/shared/usage.ts` (`AppSettingsSchema`), `src/main.ts` (`before-quit`, `update:install` path via a flag set in `src/main/ipc/handlers.ts` `'update:install'`), `src/renderer/screens/settings/AppearanceCategory.tsx` (or the general category the Settings screen uses for app behaviour), squirrel uninstall before `if (started) app.quit()` (`src/main.ts:221`)
- Test: `src/main/terminalHost/quit.test.ts`, `src/renderer/screens/SettingsScreen.test.tsx`

**Interfaces:**
- Produces:
  - Setting `terminalsOnQuit: z.enum(['ask','keep','stop']).default('ask')`.
  - `quitAction(o: { setting: 'ask'|'keep'|'stop'; running: number; updateRestart: boolean }): 'keep'|'stop'|'ask'` — `updateRestart` → keep; `running === 0` → stop; else the setting.
  - Dialog (main, `dialog.showMessageBox` on the main window): message `Keep ${n} terminal${n===1?'':'s'} running in the background?`, detail `They keep running after Shellie quits, and Shellie picks them up when it starts again.`, buttons `Keep running` (default) / `Stop them`, checkbox `Don't ask again` (stores `keep`/`stop`). Shown once per quit: `before-quit` calls `preventDefault`, asks, then quits with a flag set.
  - keep → `terminals.detachAll()` + `terminalHost.takePort(port, [attentionToken, ...heldTokens().attention])` (Task 9); stop → today's kill loop.
  - Settings UI: "When Shellie quits with terminals running" select: Ask / Keep them running / Stop them.
  - `--squirrel-uninstall` in `process.argv`: connect to the host (1 s), send `shutdown`, remove `userData/terminal-host/`, then continue to `electron-squirrel-startup`'s handling.

- [ ] **Step 1: Write the failing tests:**
  - `quitAction keeps on an update restart whatever the setting`; `stops when nothing runs`; `follows the setting otherwise`.
  - settings: `terminalsOnQuit defaults to ask` (`AppSettingsSchema.parse({version:1, receiverPort:4318})`).
  - SettingsScreen: `changing "When Shellie quits with terminals running" saves terminalsOnQuit`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests + typecheck + lint — PASS.
- [ ] **Step 5: Commit** `git commit -m "Ask whether terminals keep running when Shellie quits"`.

### Task 9: Usage spool while main is away

**Files:**
- Create: `src/main/terminalHost/spool.ts`
- Modify: `src/main/terminalHost/host.ts` (`takePort`/`releasePort`), `src/main/usage/UsageReceiver.ts`, `src/main.ts` (receiver start)
- Test: `src/main/terminalHost/spool.test.ts`, `UsageReceiver.test.ts`

**Interfaces:**
- Produces:
  - `startSpool(o: { port: number; dir: string; tokens(): Set<string>; retryMs: number /* 3000 */ }): Promise<{ close(): Promise<void> }>` — HTTP on `127.0.0.1:port`, retrying `EADDRINUSE` every 100 ms up to `retryMs`. `POST /v1/logs`, `/v1/metrics`: write `{ path, contentType, contentEncoding, body: base64, at }` as one JSON file per request (`<at>-<random>.json`) then `200 {}`. `/v1/attention` with an accepted `x-shellie-token`: same, else 403. `/v1/run`: `503` body `Shellie is restarting; try again in a moment.`. Others 404. Same 5 MB limit as `UsageReceiver`.
  - Host: `takePort` starts it (tokens = given ∪ `envTokens()`); `releasePort` closes it and answers `portReleased` with the spool dir if it has files.
  - `UsageReceiver.accept(path: string, headers: { contentType?: string; contentEncoding?: string; token?: string }, body: Buffer): number` — the status `handle` would give; `handle` uses it. `UsageReceiver.replay(dir: string): Promise<{ replayed: number; failed: number }>` — files in `at` order through `accept` (attention files bypass the token check: the host checked them), deletes each replayed file.
  - main.ts boot: `await terminalHost.releasePort()` → `receiver.start(port)` (retry 3 s on `EADDRINUSE`) → `replay(spool)` if any.
- `UsageStore` already skips seen request ids, so a record arriving twice is counted once.

- [ ] **Step 1: Write the failing tests:**
  - spool: `spools logs and metrics and answers 200`; `refuses attention with an unknown token`; `answers run with 503`; `waits for the port to free up`.
  - UsageReceiver: `replay hands spooled logs to onEvents in arrival order` (dedupe of a twice-sent record is `UsageStore`'s, already tested there); `replay deletes what it replayed and keeps a file that fails`; `accept gives the same statuses as handle` (415, 400, 413).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `git commit -m "Spool agent usage while Shellie restarts"`.

### Task 10: Packaging, telemetry docs, change note and checks in the real app

**Files:**
- Create: `tools/release/fetch-node.mjs` (+ `fetch-node.test.ts`), `docs/changes/2026-12-04-terminals-survive-restart.md`
- Modify: `forge.config.mts` (`extraResource: ['out/terminal-host-runtime']` or the existing resources mechanism; `keepInPackage`), `.github/workflows/ci.yml` (run `fetch-node.mjs` next to each `fetch-electron.mjs`), `tools/forge/macSigning.mjs` (sign `terminal-host-runtime/node` with the hardened runtime and `allow-jit` + `allow-unsigned-executable-memory`; the copy keeps its signature), `src/main/smoke.ts` (spawn through the terminal host), `docs/telemetry.md`, `docs/macos-release.md` (the copied runtime and Gatekeeper)

**Interfaces:**
- `fetch-node.mjs`: downloads the official Node 22 LTS binary for the build's platform/arch from nodejs.org, checks it against the release's `SHASUMS256.txt` pinned in the script, extracts only `node`/`node.exe` to `out/terminal-host-runtime/`, retries 3 times like `fetch-electron.mjs`.

- [ ] **Step 1: Write the failing test** `fetch-node.test.ts`: `picks the darwin-arm64 and win-x64 archive names and refuses a checksum mismatch`.
- [ ] **Step 2: Run** — FAIL; **implement**; run — PASS.
- [ ] **Step 3: Package** `npm run package` on macOS; check `Shellie.app/Contents/Resources/terminal-host-runtime/node` exists and that `SHELLIE_SMOKE=1` on the packaged app passes.
- [ ] **Step 4: Check in the dev app** (`SHELLIE_USER_DATA=<tmp> npm start`, seeded per memory "Theme polish"): open a task with a shell running `top` and a Claude tab mid-turn; quit with "Keep running"; `ps` shows the terminal host with pid 1 as parent; start again: tabs show scrollback and live output, typing works. Quit with "Stop them": no host after 1 s.
- [ ] **Step 5: Check the spool:** quit with Keep; while Shellie is down, `curl -XPOST -H 'content-type: application/json' --data @<fixture> 127.0.0.1:<port>/v1/logs` with a fixture from `src/main/usage/__fixtures__/claude/` whose task id is the open task's; expect `200`; start Shellie again and see the request priced in the task's Usage tab.
- [ ] **Step 6: Write** `docs/telemetry.md` entries and the change note (spec, how it works, what was verified, the Windows pipe ACL gap, not-verified list: packaged Windows update with a running host, Gatekeeper on the copied runtime, a real update of the packaged macOS app).
- [ ] **Step 7: Run** `npm run typecheck && npm run lint && npm test` — all green.
- [ ] **Step 8: Commit** `git commit -m "Ship the terminal host runtime; telemetry and change notes"`.
