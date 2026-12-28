import { describe, expect, it } from 'vitest';
import { auditorCard, botsView } from '../../test-helpers/botFixtures';
import { botNeedsForList } from './botNeeds';

const ID = 'security-auditor';
const rows = (audit: { open: number; unreadable?: true }) =>
  botNeedsForList(
    botsView({ bots: [auditorCard()], audit: { botId: ID, ...audit } }),
  );

describe('the Security auditor in Needs you', () => {
  it('has one row for all of its findings, which leads to its page', () => {
    expect(rows({ open: 3 })).toMatchObject([
      {
        key: 'audit',
        botId: ID,
        text: 'Security auditor · 3 findings to decide on',
        creature: 'angler',
        holds: null,
      },
    ]);
    expect(rows({ open: 1 })[0].text).toBe(
      'Security auditor · 1 finding to decide on',
    );
  });

  it('has none when nothing is open', () => {
    expect(rows({ open: 0 })).toEqual([]);
  });

  it('says in the same row that its file cannot be read', () => {
    expect(rows({ open: 0, unreadable: true })).toMatchObject([
      {
        key: 'audit',
        botId: ID,
        text: 'Security auditor · the file with its findings cannot be read',
      },
    ]);
  });
});
