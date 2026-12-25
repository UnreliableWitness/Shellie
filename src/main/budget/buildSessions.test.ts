import { expect, it } from 'vitest';
import type { CostRecord } from '../../shared/ledger';
import { aBuild } from '../test-helpers/build';
import { buildOfRecords } from './buildSessions';

const rec = (id: string, level: string) =>
  ({
    id,
    at: '2026-12-23T10:00:00.000Z',
    attribution: { level },
  }) as unknown as CostRecord;

it('knows a request of a build by its session, and what a person did in the same task is theirs', () => {
  const session: Record<string, string> = {
    builder: 's-build',
    mine: 's-mine',
    ask: 's-build',
  };
  const of = buildOfRecords({
    tasks: [
      { botBuild: 'b1', botSessions: ['s-build'] },
      { botSessions: ['s-mine'] },
      { botBuild: 'gone', botSessions: ['s-old'] },
    ],
    builds: [aBuild()],
    sessionOf: (id) => session[id] ?? null,
  });
  expect(of(rec('builder', 'task'))).toEqual({
    id: 'b1',
    bot: 'implementer',
    project: 'p1',
  });
  // A task without a connection.
  expect(of(rec('builder', 'repo'))).not.toBeNull();
  expect(of(rec('mine', 'task'))).toBeNull();
  expect(of(rec('unknown', 'task'))).toBeNull();
  // A bot's run is known as one already.
  expect(of(rec('ask', 'bot'))).toBeNull();
});
