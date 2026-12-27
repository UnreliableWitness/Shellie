import { expect, it } from 'vitest';
import {
  LIVE_LINES,
  phaseWords,
  withChange,
  withLines,
  type BuildLive,
  type BuildLogLine,
} from './buildLive';

const line = (n: number, text = `line ${n}`): BuildLogLine => ({
  n,
  at: null,
  who: 'shellie',
  kind: 'mark',
  text,
});

it('says each phase, with the repository of tests', () => {
  expect(phaseWords({ what: 'tests-before', repo: 'web' })).toBe(
    'Running the tests before the change in web',
  );
  expect(phaseWords({ what: 'agent', repo: null, spoken: false })).toBe(
    'Waiting for the builder’s first word',
  );
  expect(phaseWords({ what: 'agent', repo: null, spoken: true })).toBe(
    'The builder works',
  );
  for (const spoken of [false, true])
    expect(phaseWords({ what: 'direction', repo: null, spoken })).toBe(
      'Taking in what you decided',
    );
});

it('puts a line that comes again in the place of the first, and keeps the last ones', () => {
  const log = [line(1), line(2)];
  expect(withLines(log, [])).toBe(log);
  expect(withLines(log, [line(1, 'done'), line(3)]).map((l) => l.text)).toEqual(
    ['done', 'line 2', 'line 3'],
  );
  const many = withLines(
    [],
    Array.from({ length: LIVE_LINES + 5 }, (_, i) => line(i)),
  );
  expect(many).toHaveLength(LIVE_LINES);
  expect(many[0].n).toBe(5);
});

it('drops an old change, and keeps the output that did not change', () => {
  const live: BuildLive = {
    seq: 4,
    now: null,
    output: { command: 'npm ci', lines: ['a'], terminalId: null },
    lines: [line(1)],
    going: true,
  };
  expect(withChange(live, { seq: 4, now: null, lines: [line(2)] })).toBe(live);
  const next = withChange(live, { seq: 5, now: null, lines: [line(2)] });
  expect(next.output).toBe(live.output);
  expect(next.lines).toHaveLength(2);
  expect(
    withChange(live, { seq: 5, now: null, output: null, lines: [] }).output,
  ).toBeNull();
});
