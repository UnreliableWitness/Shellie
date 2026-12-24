import { describe, expect, it, vi } from 'vitest';
import { prRequestLine } from '../../prDraft/protocol';
import type { WorkTurn } from '../../sessions/workDigest';
import { workTurnsOf } from './workTurns';

const t = (who: WorkTurn['who'], text: string): WorkTurn => ({
  who,
  text,
  at: null,
});

describe('workTurnsOf', () => {
  it('reads each agent’s sessions in order, without the ones that are gone and Shellie’s own requests', async () => {
    const opencode = vi.fn(async (ids: readonly string[]) =>
      ids.map((id) => (id === 'o1' ? [t('Developer', 'From OpenCode')] : [])),
    );
    const turns = workTurnsOf({
      claudeFile: async (id) => (id === 'c1' ? '/p/c1.jsonl' : null),
      claude: async () => [
        t('Developer', 'Fix it'),
        t('Developer', prRequestLine('.shellie/pr.md')),
        t('Ran', 'Read'),
        t('Claude', 'The description'),
        t('Developer', 'Thanks'),
      ],
      opencode,
    });
    expect(
      await turns([
        { agent: 'opencode', id: 'o1' },
        { agent: 'claude', id: 'gone' },
        { agent: 'claude', id: 'c1' },
        { agent: 'opencode', id: 'o2' },
      ]),
    ).toEqual([
      [t('Developer', 'From OpenCode')],
      [t('Developer', 'Fix it'), t('Developer', 'Thanks')],
    ]);
    expect(opencode.mock.calls).toEqual([[['o1', 'o2']]]);
  });
});
