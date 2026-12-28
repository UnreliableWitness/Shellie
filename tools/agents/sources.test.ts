import { describe, expect, it } from 'vitest';
import { LABELS } from './labels.mjs';
import { planIssues, SOURCES } from './nightly-io.mjs';
import { isFromOutside, waitsForOwner } from './sources.mjs';

const bot = 'shellie-agents[bot]';
const now = new Date('2026-12-28T12:00:00Z');
/** An issue as the script files it: the label and the hidden block both come from planIssues, not from the agent. */
const filed = (source: string, labels?: string[]) => {
  const [f] = planIssues(
    [
      {
        signature: 'a:b',
        title: 'T',
        problem: 'p',
        evidence: 'e',
        cause: 'c',
        suggestion: 's',
      },
    ],
    { source: source as never, known: [], max: 1, now, context: 'x' },
  ).file;
  return {
    user: { login: bot },
    body: f.body,
    labels: (labels ?? f.labels).map((name) => ({ name })),
  };
};

describe('waitsForOwner', () => {
  it('holds what is written from telemetry, not what is written from the repository', () => {
    expect(SOURCES.filter((s) => waitsForOwner(filed(s), bot))).toEqual([
      'health',
      'performance',
      'product',
    ]);
  });
  it('does not need the label: the block the script wrote says it too', () => {
    expect(waitsForOwner(filed('health', []), bot)).toBe(true);
    expect(waitsForOwner(filed('health', ['source:simplify']), bot)).toBe(true);
    expect(waitsForOwner(filed('simplify', ['source:health']), bot)).toBe(true);
  });
  it('holds a source nobody has judged yet', () => {
    expect(isFromOutside('something-new')).toBe(true);
    const i = { user: { login: bot }, body: '' };
    expect(waitsForOwner({ ...i, labels: [{ name: 'source:new' }] }, bot)).toBe(
      true,
    );
    expect(waitsForOwner({ ...i, labels: [{ name: 'source:app' }] }, bot)).toBe(
      true,
    );
  });
  it("leaves people's issues and the script's own notice about a red main to the other rules", () => {
    const i = { user: { login: 'maximedebraekeleer' }, body: 'x' };
    expect(waitsForOwner({ ...i, labels: [] }, bot)).toBe(false);
    expect(waitsForOwner({ ...i, labels: [{ name: 'source:app' }] }, bot)).toBe(
      false,
    );
    expect(
      waitsForOwner(
        {
          user: { login: bot },
          body: '',
          labels: [{ name: 'agent:main-red' }],
        },
        bot,
      ),
    ).toBe(false);
  });
  it('knows every source label there is', () => {
    expect(
      LABELS.map((l) => l.name)
        .filter((n) => n.startsWith('source:'))
        .map((n) => n.slice(7))
        .sort(),
    ).toEqual([...SOURCES, 'app'].sort());
  });
});
