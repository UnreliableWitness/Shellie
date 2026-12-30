import { describe, expect, it } from 'vitest';
import { createHost } from './host';
import type { FromHost, Hooks } from './protocol';

describe('createHost', () => {
  it('holds back output main has not read', async () => {
    const posted: FromHost<string>[] = [];
    let hooks: Hooks = {};
    const handle = createHost<object, string>(
      (m) => posted.push(m),
      (_, h) => {
        hooks = h ?? {};
        return new Promise(() => {});
      },
    );
    handle({ t: 'run', n: 1, job: {}, stdout: true });
    let wait: void | Promise<void> = undefined;
    let sent = 0;
    while (!wait && sent < 1000) {
      wait = hooks.onStdout?.('x');
      sent++;
    }
    expect(sent).toBe(16);
    let free = false;
    void Promise.resolve(wait).then(() => (free = true));
    await Promise.resolve();
    expect(free).toBe(false);
    handle({ t: 'read', n: 1 });
    await wait;
    expect(posted.filter((m) => m.t === 'stdout')).toHaveLength(16);
  });
});
