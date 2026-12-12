import { describe, expect, it } from 'vitest';
import type { CostRecord } from '../../shared/ledger';
import { unpricedModels } from './unpriced';

const r = (o: Partial<CostRecord>): CostRecord =>
  ({
    id: 'x',
    tool: 'claude-code',
    model: 'claude-opus-5-5',
    costEur: 1,
    ...o,
  }) as CostRecord;

describe('unpricedModels', () => {
  it('counts the requests without a price per model and tool, most first', () => {
    expect(
      unpricedModels([
        r({ id: 'a', model: 'claude-fable-5-9', costEur: null }),
        r({ id: 'b', model: 'claude-fable-5-9', costEur: null }),
        r({
          id: 'c',
          model: 'opencode/big-pickle',
          tool: 'opencode',
          costEur: null,
        }),
        r({ id: 'd' }),
      ]),
    ).toEqual([
      { model: 'claude-fable-5-9', tool: 'claude-code', requests: 2 },
      { model: 'opencode/big-pickle', tool: 'opencode', requests: 1 },
    ]);
  });
});
