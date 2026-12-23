import type { IPty, IPtyForkOptions, IWindowsPtyForkOptions } from 'node-pty';
import { errorMessage } from '../../shared/errors';
import type { HostTerminal, SessionFromHost, SessionToHost } from './protocol';

/** The part of node-pty the host uses. */
export type PtyModule = {
  spawn(
    file: string,
    args: string[],
    options: IPtyForkOptions | IWindowsPtyForkOptions,
  ): IPty;
};

/** The options for a terminal's pty. */
export function ptySpawnOptions(m: {
  cols: number;
  rows: number;
  cwd: string;
  env: Record<string, string>;
}): IPtyForkOptions | IWindowsPtyForkOptions {
  return {
    name: 'xterm-256color',
    cols: m.cols,
    rows: m.rows,
    cwd: m.cwd,
    env: m.env,
    // Windows: the bundled conpty.dll. The default (system ConPTY) kill path forks a helper with
    // child_process.fork, which the RunAsNode fuse turns into a second Shellie.exe launch.
    // node-pty is pinned to 1.2.0-beta.15 or later: 1.1.0 has a data race on its Windows pty handle
    // list (microsoft/node-pty#921, fixed in 1.2.0-beta.13) that crashes the process with an access
    // violation when one pty exits while another is spawned, resized or killed.
    ...(process.platform === 'win32' ? { useConptyDll: true } : {}),
  };
}

/** The raw output kept per terminal, for a client that attaches later. */
const SCROLLBACK_CHARS = 200_000;
/** How far into the kept output a trim looks for a line break to start at. */
const TRIM_LINE_WINDOW = 4096;

/**
 * The last `limit` characters of `buffer`, starting at a safe place: never on the second half of a surrogate pair,
 * and just after the first line break when one is within the first 4 KB, so the replay starts at a line rather than
 * halfway through one (or through an escape sequence).
 */
export function trimScrollback(buffer: string, limit: number): string {
  if (buffer.length <= limit) return buffer;
  let start = buffer.length - limit;
  const unit = buffer.charCodeAt(start);
  if (unit >= 0xdc00 && unit <= 0xdfff) start++;
  const nl = buffer.indexOf('\n', start);
  if (nl !== -1 && nl - start < TRIM_LINE_WINDOW) start = nl + 1;
  return buffer.slice(start);
}
/**
 * On Windows the terminal can close just before its program's exit code is there: node-pty then says that it ended
 * without one, and knows it a moment later. Who waits for the setup of a task has to know whether it worked.
 */
const LATE_CODE_MS = 3_000;
/** The host exits this long after its last terminal ended. */
const IDLE_MS = 10 * 60_000;
/** The host kills its terminals and exits this long after its last client left. */
const ORPHAN_MS = 24 * 60 * 60_000;

type Term = HostTerminal & {
  proc: IPty;
  buffer: string;
  /** A client asked to end it: its exit code says nothing then, and is not waited for. */
  killed?: boolean;
};

export type TerminalHostCore = {
  connect(send: (m: SessionFromHost) => void): {
    receive(m: SessionToHost): void;
    close(): void;
  };
  running(): number;
  terminals(): HostTerminal[];
  /** The attention token of every running terminal, for the port the host serves. */
  envTokens(): string[];
};

/**
 * The terminal host's logic, without a transport: owns the ptys and their scrollback, talks to one client at a time
 * and ends itself when idle or abandoned. `data` and `exit` go only to the current client, for the terminals it
 * attached (a spawn counts as attached).
 */
export function createTerminalHost(
  pty: PtyModule,
  o: {
    now(): number;
    setTimer: typeof setTimeout;
    clearTimer: typeof clearTimeout;
    exit(): void;
    /** Serves the usage port while main is away; `stop` answers the spool folder when it holds requests. */
    spool?: {
      start(port: number, tokens: () => Set<string>): Promise<void>;
      stop(): Promise<string | null>;
    };
  },
): TerminalHostCore {
  const terms = new Map<number, Term>();
  let current: {
    send: (m: SessionFromHost) => void;
    attached: Set<number>;
  } | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let orphanTimer: ReturnType<typeof setTimeout> | undefined;
  /** The tokens main handed over with `takePort`; null while the host does not serve the port. */
  let portTokens: string[] | null = null;

  /** The host stops serving the usage port; answers the spool folder when it holds requests. */
  const dropPort = (): Promise<string | null> => {
    portTokens = null;
    return o.spool ? o.spool.stop() : Promise.resolve(null);
  };

  const running = () => [...terms.values()].filter((t) => !t.exited).length;
  const killAll = () => {
    for (const t of terms.values()) {
      if (t.exited) continue;
      try {
        t.proc.kill();
      } catch {
        // Already gone.
      }
    }
  };
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    o.clearTimer(idleTimer);
    o.clearTimer(orphanTimer);
    idleTimer = undefined;
    orphanTimer = undefined;
    killAll();
    if (portTokens === null || !o.spool) return o.exit();
    // The spool lets go of the port before the host exits; at most a second.
    let cap: ReturnType<typeof setTimeout> | undefined;
    void Promise.race([
      dropPort().catch(() => undefined),
      new Promise((resolve) => (cap = o.setTimer(resolve, 1000))),
    ]).then(() => {
      o.clearTimer(cap);
      o.exit();
    });
  };
  const startIdle = () => {
    if (done || idleTimer !== undefined || running() > 0) return;
    idleTimer = o.setTimer(() => {
      idleTimer = undefined;
      if (running() === 0) finish();
    }, IDLE_MS);
  };
  const stopIdle = () => {
    o.clearTimer(idleTimer);
    idleTimer = undefined;
  };
  const startOrphan = () => {
    if (done) return;
    o.clearTimer(orphanTimer);
    orphanTimer = o.setTimer(finish, ORPHAN_MS);
  };
  startIdle();
  startOrphan();

  const spawn = (
    client: NonNullable<typeof current>,
    m: Extract<SessionToHost, { t: 'spawn' }>,
  ) => {
    if (terms.get(m.n) && !terms.get(m.n)?.exited) {
      client.send({
        t: 'spawnError',
        n: m.n,
        message: `Terminal ${m.n} already exists`,
      });
      return;
    }
    let proc: IPty;
    try {
      proc = pty.spawn(m.file, m.args, ptySpawnOptions(m));
    } catch (e) {
      client.send({ t: 'spawnError', n: m.n, message: errorMessage(e) });
      return;
    }
    const term: Term = {
      n: m.n,
      meta: m.meta,
      proc,
      pid: proc.pid,
      startedAt: o.now(),
      exited: false,
      buffer: '',
    };
    terms.set(m.n, term);
    stopIdle();
    client.attached.add(m.n);
    client.send({ t: 'spawned', n: m.n, pid: proc.pid });
    proc.onData((data) => {
      term.buffer += data;
      // Trimmed only once twice over the limit, so a busy terminal does not copy its scrollback on every chunk.
      if (term.buffer.length > 2 * SCROLLBACK_CHARS)
        term.buffer = trimScrollback(term.buffer, SCROLLBACK_CHARS);
      if (current?.attached.has(m.n)) current.send({ t: 'data', n: m.n, data });
    });
    const ended = (exitCode: unknown) => {
      term.exited = true;
      term.exitCode = exitCode;
      if (current?.attached.has(m.n))
        current.send({ t: 'exit', n: m.n, exitCode });
      startIdle();
    };
    proc.onExit(({ exitCode }) => {
      const agent = (proc as { _agent?: { exitCode?: unknown } })._agent;
      const until = o.now() + LATE_CODE_MS;
      const look = (code: unknown) => {
        if (code !== undefined || !agent || term.killed || o.now() >= until)
          ended(code);
        else o.setTimer(() => look(agent.exitCode), 50);
      };
      look(exitCode);
    });
  };

  const envTokens = () =>
    [...terms.values()]
      .filter((t) => !t.exited)
      .map((t) => t.meta.env?.SHELLIE_ATTENTION_TOKEN)
      .filter((v): v is string => typeof v === 'string');

  const takePort = (m: Extract<SessionToHost, { t: 'takePort' }>) => {
    const serving = portTokens !== null;
    portTokens = m.attentionTokens;
    if (serving || !o.spool) return;
    // Read per request: a terminal that exits meanwhile no longer vouches for its token.
    void o.spool
      .start(m.port, () => new Set([...(portTokens ?? []), ...envTokens()]))
      .catch(() => undefined);
  };

  const releasePort = (client: NonNullable<typeof current>, q: number) => {
    // Also when this host never served the port: an earlier one may have left requests in the folder.
    void dropPort().then(
      (spool) => client.send({ t: 'portReleased', q, spool }),
      () => client.send({ t: 'portReleased', q, spool: null }),
    );
  };

  const forget = (n: number) => {
    if (terms.get(n)?.exited) terms.delete(n);
  };

  const list = (): HostTerminal[] =>
    [...terms.values()].map((t) => ({
      n: t.n,
      meta: t.meta,
      pid: t.pid,
      startedAt: t.startedAt,
      exited: t.exited,
      ...(t.exited ? { exitCode: t.exitCode } : {}),
    }));

  return {
    connect(send) {
      const client = { send, attached: new Set<number>() };
      current = client;
      // Main is back: the spool's job is done (also when main then never asks, after a reattach that timed out).
      if (portTokens !== null) void dropPort().catch(() => undefined);
      o.clearTimer(orphanTimer);
      orphanTimer = undefined;
      return {
        receive(m) {
          if (current !== client) return;
          switch (m.t) {
            case 'spawn':
              return spawn(client, m);
            case 'write':
              terms.get(m.n)?.proc.write(m.data);
              return;
            case 'resize':
              try {
                terms.get(m.n)?.proc.resize(m.cols, m.rows);
              } catch {
                // The pty closed in the meantime; its exit is on the way.
              }
              return;
            case 'kill': {
              const t = terms.get(m.n);
              if (!t) return;
              if (t.exited) {
                forget(m.n);
                return;
              }
              t.killed = true;
              try {
                t.proc.kill();
              } catch {
                // Already gone; its exit is on the way.
              }
              return;
            }
            case 'forget':
              return forget(m.n);
            case 'list':
              client.send({ t: 'listed', q: m.q, terminals: list() });
              return;
            case 'attach': {
              const t = terms.get(m.n);
              if (!t) {
                // Gone (forgotten or never there): a client waiting for the terminal still gets an answer.
                client.send({ t: 'scrollback', n: m.n, data: '' });
                client.send({ t: 'exit', n: m.n, exitCode: undefined });
                return;
              }
              t.buffer = trimScrollback(t.buffer, SCROLLBACK_CHARS);
              client.send({ t: 'scrollback', n: m.n, data: t.buffer });
              client.attached.add(m.n);
              return;
            }
            case 'takePort':
              return takePort(m);
            case 'releasePort':
              return releasePort(client, m.q);
            case 'shutdown':
              return finish();
          }
        },
        close() {
          if (current !== client) return;
          current = null;
          startOrphan();
        },
      };
    },
    running,
    terminals: list,
    envTokens,
  };
}
