import { expect, it, vi } from 'vitest';
import type { AgentProbe } from '../../shared/agents';
import { codexHere } from './codexHere';

const at = (version: string): AgentProbe => ({
  found: true,
  version,
  path: '/bin/codex',
});

it('keeps an answer that will do for an hour, and asks again after any other', async () => {
  let now = 0;
  let found = at('0.179.0');
  const probe = vi.fn(async () => found);
  const { find } = codexHere({
    home: '/h',
    probe,
    now: () => now,
    usedUp: async () => undefined,
  });
  expect(await find()).toEqual(at('0.179.0'));
  // The person may have just installed the new one.
  found = at('0.181.0');
  expect(await find()).toEqual(at('0.181.0'));
  await find();
  expect(probe).toHaveBeenCalledTimes(2);
  now += 60 * 60_000;
  await find();
  expect(probe).toHaveBeenCalledTimes(3);
});
