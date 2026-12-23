import { describe, expect, it, vi } from 'vitest';
import type { AgentProbe } from '../../../shared/agents';
import { opencodeHere } from './opencodeHere';

const at = (version: string | null): AgentProbe => ({
  found: true,
  version,
  path: '/bin/opencode',
});
const settled = () => new Promise((r) => setTimeout(r, 0));

describe('the OpenCode of this computer', () => {
  it('is looked for in the background, soon again while it is too old, and told when that changes', async () => {
    let now = 0;
    let found = at('1.16.2');
    const probe = vi.fn(async () => found);
    const changed = vi.fn();
    const here = opencodeHere({ probe, changed, now: () => now });
    expect(here()).toBeNull();
    here();
    await settled();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(here()).toEqual(found);
    expect(changed).toHaveBeenCalledTimes(1);

    found = at('1.19.3');
    now += 60_000;
    here();
    await settled();
    expect(here()?.version).toBe('1.19.3');
    expect(changed).toHaveBeenCalledTimes(2);
    now += 60_000;
    here();
    expect(probe).toHaveBeenCalledTimes(2);
    now += 60 * 60_000;
    here();
    await settled();
    expect(probe).toHaveBeenCalledTimes(3);
    expect(changed).toHaveBeenCalledTimes(2);
  });
});
