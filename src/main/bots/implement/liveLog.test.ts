import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  LIVE_LINES,
  withLines,
  type BuildLogLine,
} from '../../../shared/buildLive';
import { createLiveLogs, KEEP_LIVE_LOGS } from './liveLog';

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-live-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const line = (n: number, over: Partial<BuildLogLine> = {}): BuildLogLine => ({
  n,
  at: '2026-12-23T10:00:00.000Z',
  who: 'shellie',
  kind: 'phase',
  text: `line ${n}`,
  ...over,
});
const fileOf = (id: string) =>
  path.join(root, 'c1', 'logs', `${id}.live.jsonl`);

it('is there after a restart, with each line as it was last', async () => {
  const logs = createLiveLogs(root);
  logs.add('c1', 'b1', line(1, { open: true }), [line(1, { open: true })]);
  await logs.flush();
  logs.add('c1', 'b1', line(1, { ms: 5 }), [line(1, { ms: 5 })]);
  logs.add('c1', 'b1', line(2), [line(1, { ms: 5 }), line(2)]);
  await logs.flush();
  expect(await createLiveLogs(root).read('c1', 'b1')).toEqual([
    line(1, { ms: 5 }),
    line(2),
  ]);
});

it('is for this user only, and goes when it is no longer wanted', async () => {
  const logs = createLiveLogs(root);
  logs.add('c1', 'b1', line(1), [line(1)]);
  await logs.flush();
  logs.add('c1', 'b1', line(2), [line(1), line(2)]);
  await logs.flush();
  if (process.platform !== 'win32')
    expect(fs.statSync(fileOf('b1')).mode & 0o777).toBe(0o600);
  logs.add('c1', 'b1', line(3), [line(1), line(2), line(3)]);
  await logs.remove('c1', 'b1');
  await logs.flush();
  expect(fs.existsSync(fileOf('b1'))).toBe(false);
  await logs.remove('../c1', 'b1');
  await logs.remove('c1', 'none');
});

it('is nothing for a build without one, and reads past what is damaged', async () => {
  const logs = createLiveLogs(root);
  expect(await logs.read('c1', 'old')).toEqual([]);
  expect(await logs.read('../c1', 'b1')).toEqual([]);
  fs.mkdirSync(path.dirname(fileOf('b1')), { recursive: true });
  fs.writeFileSync(
    fileOf('b1'),
    `null\n{"n":1}\n${JSON.stringify(line(2))}\n{"n":3,"te`,
  );
  expect(await logs.read('c1', 'b1')).toEqual([line(2)]);
});

it('does not grow for ever', async () => {
  const logs = createLiveLogs(root);
  let all: BuildLogLine[] = [];
  for (let i = 1; i <= 6000; i++) {
    all = withLines(all, [line(i)]);
    logs.add('c1', 'b1', line(i), all);
    if (i % 100 === 0) await logs.flush();
  }
  const kept = fs.readFileSync(fileOf('b1'), 'utf8').split('\n').length;
  expect(kept).toBeLessThan(2_200);
  const read = await createLiveLogs(root).read('c1', 'b1');
  expect(read).toHaveLength(LIVE_LINES);
  expect(read.at(-1)?.n).toBe(6000);
});

it('keeps the logs of the latest builds, and touches no other file', async () => {
  const dir = path.dirname(fileOf('x'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'run.log'), '');
  for (let i = 0; i < KEEP_LIVE_LOGS + 3; i++) {
    fs.writeFileSync(fileOf(`b${i}`), '');
    fs.utimesSync(fileOf(`b${i}`), i + 1, i + 1);
  }
  const logs = createLiveLogs(root);
  logs.add('c1', 'new', line(1), [line(1)]);
  await logs.flush();
  const names = fs.readdirSync(dir);
  expect(names).toContain('run.log');
  expect(names).toContain('new.live.jsonl');
  expect(names).not.toContain('b0.live.jsonl');
  expect(names).toContain(`b${KEEP_LIVE_LOGS + 2}.live.jsonl`);
});
