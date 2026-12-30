import type { Starter } from '../programHost/client';
import type { FromHost, ToHost } from '../programHost/protocol';
import type { ProgramEnd, ProgramJob } from '../platform/program';
import type { HostStarter } from './client';
import type { FromHost as FromPty, ToHost as ToPty } from './protocol';

/** What goes over the pty host's channel: its headless runs as they are, the other programs wrapped. */
export type ToShared = ToPty | { program: ToHost<ProgramJob> };
export type FromShared = FromPty | { program: FromHost<ProgramEnd> };

type SharedStarter = (on: { message(m: FromShared): void; exit(): void }) => {
  post(m: ToShared): void;
};

type On<M> = { message(m: M): void; exit(): void };

/**
 * One helper process for two clients: headless runs (`PtyHostClient`) and every other program but git. It runs within
 * seconds of the launch anyway, so programs cost no process of their own, and git, which has one, never waits for them.
 * Whoever needs it first starts it.
 */
export function sharedHost(start: SharedStarter): {
  pty: HostStarter;
  programs: Starter<ProgramJob, ProgramEnd>;
} {
  type Host = {
    channel: { post(m: ToShared): void } | null;
    pty: On<FromPty> | null;
    programs: On<FromHost<ProgramEnd>> | null;
    ready: boolean;
  };
  let live: Host | null = null;
  const open = (): Host => {
    if (live) return live;
    const h: Host = { channel: null, pty: null, programs: null, ready: false };
    h.channel = start({
      message: (m) => {
        if (!('program' in m)) return h.pty?.message(m);
        if (m.program.t === 'ready') h.ready = true;
        h.programs?.message(m.program);
      },
      exit: () => {
        if (live === h) live = null;
        h.pty?.exit();
        h.programs?.exit();
      },
    });
    live = h;
    return h;
  };
  return {
    pty: (on) => {
      const h = open();
      h.pty = on;
      return { post: (m) => h.channel?.post(m) };
    },
    programs: (on) => {
      const h = open();
      h.programs = on;
      // It loaded before this client came; the client has its channel only after this returns.
      if (h.ready) queueMicrotask(() => on.message({ t: 'ready' }));
      return {
        post: (m) => h.channel?.post({ program: m }),
        // Headless runs may be going on in it.
        kill: () => {
          h.programs = null;
        },
      };
    },
  };
}
