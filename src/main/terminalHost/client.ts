import { readFileSync } from 'node:fs';
import net from 'node:net';
import type {
  PtyHost,
  PtyListeners,
  PtyOptions,
  PtyProcess,
} from '../ptyHost/client';
import type { hostFiles } from './endpoint';
import { FrameDecoder, encodeFrame } from './frames';
import {
  TERMINAL_HOST_VERSION,
  type FromTermHost,
  type HostTerminal,
  type TerminalMeta,
  type ToTermHost,
} from './protocol';

type HostFiles = ReturnType<typeof hostFiles>;

/** How long to wait for the host's answer to `releasePort`. */
const RELEASE_PORT_MS = 2000;
/** How often a launched host is tried until it answers. */
const RETRY_MS = 100;

type Pty = {
  on: PtyListeners;
  started?: { resolve(): void; reject(e: Error): void };
  scrollback?: (data: string) => void;
  proc: PtyProcess;
  /** The host answered the spawn (or the terminal was attached). */
  spawned: boolean;
  exited: boolean;
  forgotten: boolean;
};

/**
 * Main's side of the terminal host: connects to a host that outlived the previous app (`connect`, then `attach`), or
 * launches one on the first spawn. Spawned and attached terminals behave as the pty host's do. When the host goes
 * away, every terminal exits with `hostLost` and pending spawns fail, as in `PtyHostClient.gone()`; `detach` only
 * closes the socket, leaving the terminals running in the host.
 */
export class TerminalHostClient implements PtyHost {
  private socket: net.Socket | null = null;
  /** The connect or launch in progress; spawns wait behind it. */
  private connecting: Promise<boolean> | null = null;
  /** Messages sent while connecting, flushed in order once connected. */
  private queue: ToTermHost[] = [];
  private next = 1;
  private q = 1;
  private readonly ptys = new Map<number, Pty>();
  private readonly lists = new Map<
    number,
    (t: HostTerminal[] | null) => void
  >();
  private readonly releases = new Map<number, (spool: string | null) => void>();
  private readonly files: HostFiles;
  private readonly launch: () => Promise<void>;
  private readonly connectTimeoutMs: number;

  constructor(o: {
    files: HostFiles;
    launch(): Promise<void>;
    connectTimeoutMs?: number;
  }) {
    this.files = o.files;
    this.launch = o.launch;
    this.connectTimeoutMs = o.connectTimeoutMs ?? 2000;
  }

  /** The host's terminals, when a host answers; null when none runs (none is started). */
  async connect(): Promise<HostTerminal[] | null> {
    if (!this.socket && !(await this.begin(false))) return null;
    const q = this.q++;
    const terminals = await new Promise<HostTerminal[] | null>((resolve) => {
      this.lists.set(q, resolve);
      this.write({ t: 'list', q });
    });
    if (terminals) {
      for (const t of terminals) this.next = Math.max(this.next, t.n + 1);
    }
    return terminals;
  }

  spawn(
    o: PtyOptions & { meta: TerminalMeta },
    on: PtyListeners,
  ): { proc: PtyProcess; started: Promise<void> } {
    const n = this.next++;
    let started!: NonNullable<Pty['started']>;
    const startedPromise = new Promise<void>((resolve, reject) => {
      started = { resolve, reject };
    });
    const proc = this.proc(n);
    this.ptys.set(n, {
      on,
      started,
      proc,
      spawned: false,
      exited: false,
      forgotten: false,
    });
    const { file, args, cols, rows, cwd, env, meta } = o;
    const m: ToTermHost = {
      t: 'spawn',
      n,
      file,
      args,
      cols,
      rows,
      cwd,
      env,
      meta,
    };
    if (this.socket) this.write(m);
    else {
      this.queue.push(m);
      void this.begin(true);
    }
    return { proc, started: startedPromise };
  }

  /** Takes over a terminal the host runs: its scrollback first, then its live output and exit go to `on`. */
  attach(
    n: number,
    on: PtyListeners,
  ): { proc: PtyProcess; scrollback: Promise<string> } {
    const proc = this.proc(n);
    if (!this.socket) {
      // No host: the terminal is gone.
      setImmediate(() => on.exit(undefined, true));
      return { proc, scrollback: Promise.resolve('') };
    }
    const scrollback = new Promise<string>((resolve) => {
      this.ptys.set(n, {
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

  /** Closes the socket and forgets the terminals, leaving them running in the host. */
  detach(): void {
    const socket = this.socket;
    this.socket = null;
    socket?.destroy();
    this.queue = [];
    for (const p of this.drop())
      if (!p.spawned)
        p.started?.reject(new Error('Detached from the terminal host'));
  }

  takePort(port: number, attentionTokens: string[]): void {
    if (this.socket) this.write({ t: 'takePort', port, attentionTokens });
  }

  /** The host's OTLP spool folder once it stopped serving the port; null when no host answers within 2 s. */
  releasePort(): Promise<string | null> {
    if (!this.socket) return Promise.resolve(null);
    const q = this.q++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => done(null), RELEASE_PORT_MS);
      const done = (spool: string | null) => {
        clearTimeout(timer);
        this.releases.delete(q);
        resolve(spool);
      };
      this.releases.set(q, done);
      this.write({ t: 'releasePort', q });
    });
  }

  private proc(n: number): PtyProcess {
    return {
      write: (data) => this.send({ t: 'write', n, data }),
      resize: (cols, rows) => this.send({ t: 'resize', n, cols, rows }),
      kill: () => {
        const p = this.ptys.get(n);
        if (!p) return;
        if (p.exited) {
          // The host keeps an exited terminal's scrollback until told to forget it.
          this.send({ t: 'forget', n });
          this.ptys.delete(n);
        } else {
          // Kept until its exit arrives, which settles the caller's wait.
          p.forgotten = true;
          this.send({ t: 'kill', n });
        }
      },
    };
  }

  /**
   * Connects, launching the host when none answers and `launch` is set; one connect or launch at a time, which a
   * second caller joins. Once connected the queued messages go out; when no host starts, the queued spawns fail.
   */
  private begin(launch: boolean): Promise<boolean> {
    if (this.connecting) return this.connecting;
    const connecting = (async () => {
      if (await this.open()) return true;
      if (!launch) return false;
      const end = Date.now() + this.connectTimeoutMs;
      try {
        await this.launch();
      } catch {
        // Retried below: another app may have started a host in the meantime.
      }
      while (Date.now() < end) {
        if (await this.open()) return true;
        await new Promise((r) => setTimeout(r, RETRY_MS));
      }
      return false;
    })();
    this.connecting = connecting;
    void connecting.then((ok) => {
      if (this.connecting === connecting) this.connecting = null;
      if (ok) {
        const queued = this.queue;
        this.queue = [];
        for (const m of queued) this.write(m);
      } else if (launch) this.failQueued('The terminal host did not start');
      // A spawn queued behind a plain connect still needs its host.
      else if (this.queue.some((m) => m.t === 'spawn')) void this.begin(true);
    });
    return connecting;
  }

  /** Spawns that never reached a host fail; their other messages are dropped. */
  private failQueued(message: string): void {
    const queued = this.queue;
    this.queue = [];
    for (const m of queued) {
      if (m.t !== 'spawn') continue;
      const p = this.ptys.get(m.n);
      if (!p) continue;
      this.ptys.delete(m.n);
      p.started?.reject(new Error(message));
    }
  }

  /** Opens the socket and says hello with the token the running host wrote; false when no host answers. */
  private open(): Promise<boolean> {
    let token: string;
    try {
      token = readFileSync(this.files.token, 'utf8');
    } catch {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      const socket = net.connect(this.files.address);
      const decoder = new FrameDecoder();
      let welcomed = false;
      const timer = setTimeout(() => socket.destroy(), this.connectTimeoutMs);
      socket.on('error', () => socket.destroy());
      socket.on('close', () => {
        clearTimeout(timer);
        if (!welcomed) return resolve(false);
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
        for (const f of frames) {
          if (socket.destroyed) return;
          const m = f as FromTermHost;
          if (!welcomed) {
            if (m?.t !== 'welcome' || m.version !== TERMINAL_HOST_VERSION) {
              socket.destroy();
              return;
            }
            welcomed = true;
            clearTimeout(timer);
            this.socket = socket;
            resolve(true);
            continue;
          }
          if (this.socket === socket) this.receive(m);
        }
      });
      socket.write(
        encodeFrame({ t: 'hello', version: TERMINAL_HOST_VERSION, token }),
      );
    });
  }

  private write(m: ToTermHost): void {
    if (this.socket && !this.socket.destroyed)
      this.socket.write(encodeFrame(m));
  }

  /** Messages for a terminal this client does not hold are dropped; while connecting they wait in the queue. */
  private send(m: Extract<ToTermHost, { n: number }>): void {
    if (!this.ptys.has(m.n)) return;
    if (this.socket) this.write(m);
    else if (this.connecting) this.queue.push(m);
  }

  private receive(m: FromTermHost): void {
    switch (m.t) {
      case 'welcome':
        return;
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
          this.send({ t: 'forget', n: m.n });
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
