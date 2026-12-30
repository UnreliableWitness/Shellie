import { describe, expect, it } from 'vitest';
import { type FromShared, sharedHost, type ToShared } from './shared';

function setup() {
  const hosts: {
    posted: ToShared[];
    say(m: FromShared): void;
    exit(): void;
  }[] = [];
  const shared = sharedHost((on) => {
    const posted: ToShared[] = [];
    hosts.push({ posted, say: on.message, exit: on.exit });
    return { post: (m) => posted.push(m) };
  });
  const log: string[] = [];
  const pty = () =>
    shared.pty({
      message: (m) => log.push(`pty ${m.t}`),
      exit: () => log.push('pty exit'),
    });
  const programs = () =>
    shared.programs({
      message: (m) => log.push(`program ${m.t}`),
      exit: () => log.push('program exit'),
    });
  return { hosts, log, pty, programs };
}

describe('sharedHost', () => {
  it('runs both clients in one process and gives each its own messages', () => {
    const { hosts, log, pty, programs } = setup();
    pty().post({ t: 'cancelRun', n: 1 });
    programs().post({ t: 'cancel', n: 1 });
    expect(hosts).toHaveLength(1);
    expect(hosts[0].posted).toEqual([
      { t: 'cancelRun', n: 1 },
      { program: { t: 'cancel', n: 1 } },
    ]);
    hosts[0].say({ t: 'ran', n: 1, stdout: '' });
    hosts[0].say({
      program: {
        t: 'done',
        n: 1,
        result: { error: null, stdout: '', stderr: '' },
      },
    });
    expect(log).toEqual(['pty ran', 'program done']);
  });

  it('tells a client that comes later that the process is ready', async () => {
    const { hosts, log, pty, programs } = setup();
    pty();
    hosts[0].say({ program: { t: 'ready' } });
    programs();
    expect(log).toEqual([]);
    await Promise.resolve();
    expect(log).toEqual(['program ready']);
  });

  it('tells both when it ends, and starts a new one for the next', () => {
    const { hosts, log, pty, programs } = setup();
    pty();
    programs();
    hosts[0].exit();
    expect(log).toEqual(['pty exit', 'program exit']);
    pty();
    programs();
    expect(hosts).toHaveLength(2);
  });
});
