/**
 * The messages between main and the terminal host: a detached process that owns the terminals, so they survive an
 * update or restart of the app. Frames are length-prefixed JSON (`frames.ts`) on a local socket.
 * `n` is allocated by main's client, as in the pty host. The host keeps it across clients, so a new client continues
 * numbering from `max(n)+1` of the `listed` answer.
 * Only v1 exists, so there is no compatibility layer yet; from v2 on main keeps speaking an older host's version.
 */
export const TERMINAL_HOST_VERSION = 1;

/** A terminal as main starts it (`TerminalManager`'s `SpawnOptions`), stored opaquely by the host. */
export type TerminalMeta = {
  id: string;
  taskId: string;
  cwd: string;
  command: string;
  args: string[];
  cols?: number;
  rows?: number;
  env?: Record<string, string>;
  /** The output goes through the output filter (agent tabs: leak watch). */
  filtered?: boolean;
};

export type HostTerminal = {
  n: number;
  meta: TerminalMeta;
  pid: number;
  startedAt: number;
  exited: boolean;
  exitCode?: unknown;
};

/** The client's side of the handshake (`handshake.ts`), which the server runs before the session. */
export type HandshakeToHost =
  /** Opens the handshake: the client's nonce. */
  | { t: 'hello'; version: number; nonce: string }
  /** The client's proof of the host's nonce; the host welcomes it or closes. */
  | { t: 'prove'; proof: string };

/** What a welcomed client sends; the host's core handles these. */
export type SessionToHost =
  | {
      t: 'spawn';
      n: number;
      file: string;
      args: string[];
      cols: number;
      rows: number;
      cwd: string;
      env: Record<string, string>;
      meta: TerminalMeta;
    }
  | { t: 'write'; n: number; data: string }
  | { t: 'resize'; n: number; cols: number; rows: number }
  | { t: 'kill'; n: number }
  /** Drops an exited terminal (its scrollback) from the host. */
  | { t: 'forget'; n: number }
  | { t: 'list'; q: number }
  /** Asks for the terminal's scrollback; its live `data` and `exit` follow, to this client only. */
  | { t: 'attach'; n: number }
  | { t: 'takePort'; port: number; attentionTokens: string[] }
  | { t: 'releasePort'; q: number }
  | { t: 'shutdown' };

export type ToTermHost = HandshakeToHost | SessionToHost;

/** The host's side of the handshake. */
export type HandshakeFromHost =
  /** The host's proof of the client's nonce, and a nonce for the client to prove. */
  | { t: 'challenge'; version: number; proof: string; nonce: string }
  | { t: 'welcome'; version: number; pid: number };

/** `data` and `exit` go only to a client that attached that `n` (a spawning client is attached to its own spawns). */
export type SessionFromHost =
  | { t: 'spawned'; n: number; pid: number }
  | { t: 'spawnError'; n: number; message: string }
  | { t: 'data'; n: number; data: string }
  | { t: 'exit'; n: number; exitCode: unknown }
  | { t: 'listed'; q: number; terminals: HostTerminal[] }
  | { t: 'scrollback'; n: number; data: string }
  | { t: 'portReleased'; q: number; spool: string | null };

export type FromTermHost = HandshakeFromHost | SessionFromHost;
