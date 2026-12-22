import { readFile } from 'node:fs/promises';
import net from 'node:net';
import { sleep, withTimeout } from '../async';
import type { hostFiles } from './endpoint';
import { FrameDecoder, encodeFrame } from './frames';
import { isNonce, handshakeProof, newNonce, proofMatches } from './handshake';
import {
  TERMINAL_HOST_VERSION,
  type FromTermHost,
  type HostTerminal,
  type SessionFromHost,
  type TerminalMeta,
  type ToTermHost,
} from './protocol';

type HostFiles = ReturnType<typeof hostFiles>;

export type PtyOptions = {
  file: string;
  args: string[];
  cols: number;
  rows: number;
  cwd: string;
  env: Record<string, string>;
  /** Kept by the host, so main can restore the terminal after a restart. */
  meta: TerminalMeta;
};

/** A terminal in the host, as TerminalManager holds it. */
export type PtyProcess = {
  /** The process id, once the host started it. */
  pid?: number;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  /** Kills a running process; an exited one is forgotten. */
  kill(): void;
};

export type PtyListeners = {
  data(data: string): void;
  /** `exitCode` is what node-pty reported (undefined when the host went away, then `hostLost` is true). */
  exit(exitCode: unknown, hostLost?: boolean): void;
};

/** What TerminalManager needs from the host: TerminalHostClient in the app. */
export interface TerminalHost {
  /** `started` rejects with node-pty's error when the process could not be started; no exit follows then. */
  spawn(
    o: PtyOptions,
    on: PtyListeners,
  ): { proc: PtyProcess; started: Promise<void> };
  attach(
    n: number,
    on: PtyListeners,
  ): { proc: PtyProcess; scrollback: Promise<string> };
  detach(): void;
}

/** How long to wait for the host's answer to `releasePort`. */
const RELEASE_PORT_MS = 2000;
/** How often a launched host is tried until it answers. */
const RETRY_MS = 100;

type Pty = {
  /** The terminal's number: set once its spawn is sent (a spawn waiting for the host has none yet). */
  ref: { n?: number };
  on: PtyListeners;
  started?: { resolve(): void; reject(e: Error): void };
  scrollback?: (data: string) => void;
  proc: PtyProcess;
  /** The host answered the spawn (or the terminal was attached). */
  spawned: boolean;
  exited: boolean;
  forgotten: boolean;
};

type SpawnFields = Omit<Extract<ToTermHost, { t: 'spawn' }>, 't' | 'n'>;

/** A message waiting for the host: a spawn, or a message for a terminal whose spawn waits. */
type Queued =
  | { spawn: SpawnFields; pty: Pty }
  | { pty: Pty; make(n: number): ToTermHost };

/**
 * The frames of one read with a terminal's consecutive output as one message. A busy terminal sends many small chunks,
 * and each is scanned, kept and sent to the window on its own; what arrived together goes on together, none later.
 */
function joinData(frames: unknown[]): unknown[] {
  if (frames.length < 2) return frames;
  const out: unknown[] = [];
  let last = null as { t: 'data'; n: number; data: string } | null;
  for (const f of frames) {
    const m = f as FromTermHost;
    if (m?.t !== 'data') last = null;
    else if (last?.n === m.n) {
      last.data += m.data;
      continue;
    } else {
      last = { t: 'data', n: m.n, data: m.data };
      out.push(last);
      continue;
    }
    out.push(f);
  }
  return out;
}

/**
 * Main's side of the terminal host: connects to a host that outlived the previous app (`connect`, then `attach`), or
 * launches one on the first spawn. When the host goes away (`gone()`), every terminal exits with `hostLost` and
 * pending spawns fail; `detach` only closes the socket, leaving the terminals running in the host.
 * A spawn made while not connected waits, and gets its number only once the host listed its terminals, so it never
 * takes the number of one the host still holds.
 */
export class TerminalHostClient implements TerminalHost {
  /** Set once the host welcomed this client and listed its terminals. */
  private socket: net.Socket | null = null;
  /** The connect or launch in progress, with the host's terminals once it answered; spawns wait behind it. */
  private connecting: Promise<HostTerminal[] | null> | null = null;
  /** The launch in progress (true when it started a host): one at a time, even across a detach. */
  private launching: Promise<boolean> | null = null;
  /** Raised by detach: a connect begun before it gives up. */
  private generation = 0;
  private queue: Queued[] = [];
  private next = 1;
  private q = 1;
  private readonly ptys = new Map<number, Pty>();
  private readonly lists = new Map<
    number,
    (t: HostTerminal[] | null) => void
  >();
  private readonly releases = new Map<number, (spool: string | null) => void>();
  private readonly connectedListeners = new Set<() => void>();
  private readonly files: HostFiles;
  private readonly launch: () => Promise<void>;
  private readonly connectTimeoutMs: number;
  private readonly onStartTimeout: () => void;

  /** `onStartTimeout`: a launched host did not answer within `connectTimeoutMs`. */
  constructor(o: {
    files: HostFiles;
    launch(): Promise<void>;
    connectTimeoutMs?: number;
    onStartTimeout?(): void;
  }) {
    this.files = o.files;
    this.launch = o.launch;
    this.connectTimeoutMs = o.connectTimeoutMs ?? 2000;
    this.onStartTimeout = o.onStartTimeout ?? (() => {});
  }

  /** The host's terminals, when a host answers; null when none runs (none is started). */
  async connect(): Promise<HostTerminal[] | null> {
    if (!this.socket) return this.begin(false);
    const q = this.q++;
    return new Promise<HostTerminal[] | null>((resolve) => {
      this.lists.set(q, resolve);
      this.write({ t: 'list', q });
    });
  }

  spawn(
    o: PtyOptions,
    on: PtyListeners,
  ): { proc: PtyProcess; started: Promise<void> } {
    let started!: NonNullable<Pty['started']>;
    const startedPromise = new Promise<void>((resolve, reject) => {
      started = { resolve, reject };
    });
    const ref: Pty['ref'] = {};
    const pty: Pty = {
      ref,
      on,
      started,
      proc: this.proc(ref),
      spawned: false,
      exited: false,
      forgotten: false,
    };
    const { file, args, cols, rows, cwd, env, meta } = o;
    if (!meta) {
      // The host keeps meta to restore the terminal; one without it could not be.
      started.reject(new Error('Terminal meta missing'));
      return { proc: pty.proc, started: startedPromise };
    }
    const fields: SpawnFields = { file, args, cols, rows, cwd, env, meta };
    if (this.socket) this.sendSpawn(fields, pty);
    else {
      this.queue.push({ spawn: fields, pty });
      void this.begin(true);
    }
    return { proc: pty.proc, started: startedPromise };
  }

  /**
   * Takes over a terminal the host runs: its scrollback first, then its live output and exit go to `on`. Call it only
   * after `connect()` returned a list holding `n`.
   */
  attach(
    n: number,
    on: PtyListeners,
  ): { proc: PtyProcess; scrollback: Promise<string> } {
    const ref = { n };
    const proc = this.proc(ref);
    if (!this.socket) {
      // No host: the terminal is gone.
      setImmediate(() => on.exit(undefined, true));
      return { proc, scrollback: Promise.resolve('') };
    }
    const scrollback = new Promise<string>((resolve) => {
      this.ptys.set(n, {
        ref,
        on,
        scrollback: resolve,
        proc,
        spawned: true,
        exited: false,
        forgotten: false,
      });
    });
    this.write({ t: 'attach', n });
    return { proc, scrollback };
  }

  /** Resolves once no launch of the host is in progress (at once when none is). */
  async launchSettled(): Promise<void> {
    while (this.launching) await this.launching;
  }

  /**
   * Ends a terminal the host listed that no tab claims, without attaching it: a running one is killed, an exited one
   * forgotten. Its exit is not reported to anyone.
   */
  discard(t: Pick<HostTerminal, 'n' | 'exited'>): void {
    if (this.ptys.has(t.n)) return;
    this.write(t.exited ? { t: 'forget', n: t.n } : { t: 'kill', n: t.n });
  }

  /** Closes the socket and forgets the terminals, leaving them running in the host. A connect in progress gives up. */
  detach(): void {
    this.generation++;
    this.connecting = null;
    const socket = this.socket;
    this.socket = null;
    socket?.destroy();
    const waiting = this.takeQueuedSpawns();
    for (const p of [...this.drop(), ...waiting])
      if (!p.spawned)
        p.started?.reject(new Error('Detached from the terminal host'));
  }

  /** Calls `cb` each time a connection to the host is made; returns the unsubscribe. */
  onConnected(cb: () => void): () => void {
    this.connectedListeners.add(cb);
    return () => this.connectedListeners.delete(cb);
  }

  /** Whether a host is connected now. */
  get connected(): boolean {
    return this.live !== null;
  }

  /** The socket to the host while it is open. */
  private get live(): net.Socket | null {
    return this.socket && !this.socket.destroyed ? this.socket : null;
  }

  /** Asks the host to serve the usage port while main is away; resolves once the frame is written (at once when not connected). */
  takePort(port: number, attentionTokens: string[]): Promise<void> {
    return this.flushed({ t: 'takePort', port, attentionTokens });
  }

  /** Tells the host to stop every terminal and exit; resolves once the frame is written (at once when not connected). */
  shutdown(): Promise<void> {
    return this.flushed({ t: 'shutdown' });
  }

  /** Resolves when the connection to the host closes (at once when not connected). */
  closed(): Promise<void> {
    const socket = this.live;
    if (!socket) return Promise.resolve();
    return new Promise((resolve) => socket.once('close', () => resolve()));
  }

  /** The host's OTLP spool folder once it stopped serving the port; null when no host answers within 2 s. */
  releasePort(): Promise<string | null> {
    if (!this.socket) return Promise.resolve(null);
    const q = this.q++;
    const released = new Promise<string | null>((resolve) => {
      this.releases.set(q, resolve);
      this.write({ t: 'releasePort', q });
    });
    return withTimeout(released, RELEASE_PORT_MS, () => null).finally(() =>
      this.releases.delete(q),
    );
  }

  private proc(ref: Pty['ref']): PtyProcess {
    return {
      write: (data) => this.send(ref, (n) => ({ t: 'write', n, data })),
      resize: (cols, rows) =>
        this.send(ref, (n) => ({ t: 'resize', n, cols, rows })),
      kill: () => {
        const p = this.pty(ref);
        if (!p) return;
        if (p.exited) {
          // The host keeps an exited terminal's scrollback until told to forget it.
          this.send(ref, (n) => ({ t: 'forget', n }));
          if (ref.n !== undefined) this.ptys.delete(ref.n);
        } else {
          // Kept until its exit arrives, which settles the caller's wait.
          p.forgotten = true;
          this.send(ref, (n) => ({ t: 'kill', n }));
        }
      },
    };
  }

  /** The terminal behind `ref`, numbered or still waiting for the host. */
  private pty(ref: Pty['ref']): Pty | undefined {
    if (ref.n !== undefined) {
      const p = this.ptys.get(ref.n);
      return p?.ref === ref ? p : undefined;
    }
    return this.queue.find((q) => 'spawn' in q && q.pty.ref === ref)?.pty;
  }

  /** Numbers the terminal and sends its spawn. */
  private sendSpawn(fields: SpawnFields, pty: Pty): void {
    const n = this.next++;
    pty.ref.n = n;
    this.ptys.set(n, pty);
    this.write({ t: 'spawn', n, ...fields });
  }

  /**
   * Connects, launching the host when none answers and `launch` is set; one connect at a time, which a second caller
   * joins. When no host starts, the queued spawns fail.
   */
  private begin(launch: boolean): Promise<HostTerminal[] | null> {
    if (this.connecting) return this.connecting;
    const generation = this.generation;
    const wanted = () => this.generation === generation;
    const connecting = (async () => {
      const found = await this.open(generation);
      if (found || !launch || !wanted()) return found;
      this.launching ??= this.launch()
        .then(
          () => true,
          // Retried below: another app may have started a host in the meantime.
          () => false,
        )
        .finally(() => (this.launching = null));
      const launched = await this.launching;
      // Counted from here: copying the runtime can take longer than the wait itself (a cold disk, antivirus).
      const end = Date.now() + this.connectTimeoutMs;
      while (wanted() && Date.now() < end) {
        const terminals = await this.open(generation);
        if (terminals) return terminals;
        await sleep(RETRY_MS);
      }
      // A failed launch was reported by the launch itself.
      if (launched && wanted()) this.onStartTimeout();
      return null;
    })();
    this.connecting = connecting;
    void connecting.then((terminals) => {
      if (this.connecting !== connecting) return;
      this.connecting = null;
      if (terminals) return;
      if (launch) this.failQueued('The terminal host did not start');
      // A spawn queued behind a plain connect still needs its host.
      else if (this.queue.some((m) => 'spawn' in m)) void this.begin(true);
    });
    return connecting;
  }

  /** Takes the spawns waiting for the host out of the queue, with their other messages. */
  private takeQueuedSpawns(): Pty[] {
    const queued = this.queue;
    this.queue = [];
    return queued.flatMap((m) => ('spawn' in m ? [m.pty] : []));
  }

  private failQueued(message: string): void {
    for (const p of this.takeQueuedSpawns())
      p.started?.reject(new Error(message));
  }

  /** Once connected: numbers the queued spawns after the host's terminals and sends the queue in order. */
  private adopt(socket: net.Socket, terminals: HostTerminal[]): void {
    this.socket = socket;
    for (const t of terminals) this.next = Math.max(this.next, t.n + 1);
    const queued = this.queue;
    this.queue = [];
    for (const m of queued) {
      if ('spawn' in m) this.sendSpawn(m.spawn, m.pty);
      else if (m.pty.ref.n !== undefined) this.write(m.make(m.pty.ref.n));
    }
    for (const cb of this.connectedListeners) cb();
  }

  /**
   * Opens the socket, runs the handshake with the token the running host wrote (`handshake.ts`: the token is never
   * sent) and asks for its terminals; null when no host answers, when what answers cannot prove the token, or when a
   * detach came in between.
   */
  private async open(generation: number): Promise<HostTerminal[] | null> {
    let token: string;
    try {
      token = await readFile(this.files.token, 'utf8');
    } catch {
      return null;
    }
    return new Promise<HostTerminal[] | null>((resolve) => {
      const socket = net.connect(this.files.address);
      const decoder = new FrameDecoder();
      const q = this.q++;
      const nonce = newNonce();
      let stage: 'challenge' | 'welcome' | 'list' | 'ready' = 'challenge';
      const timer = setTimeout(() => socket.destroy(), this.connectTimeoutMs);
      socket.on('error', () => socket.destroy());
      socket.on('close', () => {
        clearTimeout(timer);
        if (stage !== 'ready') return resolve(null);
        if (this.socket === socket) {
          this.socket = null;
          this.gone();
        }
      });
      socket.on('data', (chunk: Buffer) => {
        let frames: unknown[];
        try {
          frames = decoder.push(chunk);
        } catch {
          // A garbled stream is a host we can no longer follow.
          socket.destroy();
          return;
        }
        for (const f of stage === 'ready' ? joinData(frames) : frames) {
          if (socket.destroyed) return;
          const m = f as FromTermHost;
          if (stage === 'ready') {
            if (this.socket === socket) this.receive(m as SessionFromHost);
            continue;
          }
          if (this.generation !== generation) {
            socket.destroy();
            return;
          }
          if (stage === 'challenge') {
            if (
              m?.t !== 'challenge' ||
              m.version !== TERMINAL_HOST_VERSION ||
              !proofMatches(m.proof, token, 'host', nonce) ||
              !isNonce(m.nonce)
            ) {
              // Not our host (or not this version): it gets nothing more.
              socket.destroy();
              return;
            }
            stage = 'welcome';
            socket.write(
              encodeFrame({
                t: 'prove',
                proof: handshakeProof(token, 'client', m.nonce),
              }),
            );
            continue;
          }
          if (stage === 'welcome') {
            if (m?.t !== 'welcome' || m.version !== TERMINAL_HOST_VERSION) {
              socket.destroy();
              return;
            }
            stage = 'list';
            socket.write(encodeFrame({ t: 'list', q }));
            continue;
          }
          if (m?.t !== 'listed' || m.q !== q) continue;
          stage = 'ready';
          clearTimeout(timer);
          this.adopt(socket, m.terminals);
          resolve(m.terminals);
        }
      });
      socket.write(
        encodeFrame({ t: 'hello', version: TERMINAL_HOST_VERSION, nonce }),
      );
    });
  }

  /** Writes `m`; resolves once it left this process, so a detach or exit right after does not drop it. */
  private flushed(m: ToTermHost): Promise<void> {
    const socket = this.live;
    if (!socket) return Promise.resolve();
    return new Promise((resolve) =>
      socket.write(encodeFrame(m), () => resolve()),
    );
  }

  private write(m: ToTermHost): void {
    this.live?.write(encodeFrame(m));
  }

  /** Messages for a terminal this client does not hold are dropped; one whose spawn waits for the host waits too. */
  private send(ref: Pty['ref'], make: (n: number) => ToTermHost): void {
    const p = this.pty(ref);
    if (!p) return;
    if (ref.n !== undefined) this.write(make(ref.n));
    else this.queue.push({ pty: p, make });
  }

  private receive(m: SessionFromHost): void {
    switch (m.t) {
      case 'listed': {
        const r = this.lists.get(m.q);
        this.lists.delete(m.q);
        return r?.(m.terminals);
      }
      case 'portReleased':
        return this.releases.get(m.q)?.(m.spool);
    }
    const p = this.ptys.get(m.n);
    if (!p) return;
    switch (m.t) {
      case 'scrollback':
        p.scrollback?.(m.data);
        p.scrollback = undefined;
        return;
      case 'spawned':
        p.spawned = true;
        p.proc.pid = m.pid;
        return p.started?.resolve();
      case 'spawnError':
        this.ptys.delete(m.n);
        return p.started?.reject(new Error(m.message));
      case 'data':
        return p.on.data(m.data);
      case 'exit':
        // An exited terminal stays until TerminalManager forgets it: output can still arrive after the exit.
        p.exited = true;
        if (p.forgotten) {
          this.write({ t: 'forget', n: m.n });
          this.ptys.delete(m.n);
        }
        return p.on.exit(m.exitCode);
    }
  }

  /** Settles what waits on the host and forgets the terminals; returns them. */
  private drop(): Pty[] {
    const ptys = [...this.ptys.values()];
    this.ptys.clear();
    for (const r of this.lists.values()) r(null);
    this.lists.clear();
    for (const r of this.releases.values()) r(null);
    for (const p of ptys) p.scrollback?.('');
    return ptys;
  }

  /** The host is gone: ends what it held, so the next spawn launches a new one. */
  private gone(): void {
    const error = () => new Error('The terminal host stopped');
    for (const p of this.drop()) {
      if (p.exited) continue;
      p.exited = true;
      // A spawn the host never answered did not start; one that did has ended.
      if (!p.spawned) p.started?.reject(error());
      else p.on.exit(undefined, true);
    }
  }
}
