import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { LessonStore } from './LessonStore';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-lessons-'));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const OF = { work: 'item-7', from: 'Invoice', at: '2026-12-25T09:00:00.000Z' };
const found = (title: string) => ({
  title,
  rule: 'r',
  happened: '',
  cause: '',
  fix: '',
  repository: null,
});

it('keeps what waits per brain across a restart, and none twice', async () => {
  const file = path.join(dir, 'lessons.json');
  const store = new LessonStore(file);
  expect(await store.add('b1', OF, [found('One'), found('Two')])).toEqual(
    store.waiting('b1').map((l) => l.id),
  );
  expect(await store.add('b1', OF, [found('one!')])).toEqual([]);
  const again = new LessonStore(file);
  await again.load();
  expect(again.waiting('b1').map((l) => l.title)).toEqual(['One', 'Two']);
  expect(again.waiting('b1')[0]).toMatchObject(OF);
  expect(again.waiting('b2')).toEqual([]);
});

it('remembers the title of what was left out, and nothing of what was kept', async () => {
  const store = new LessonStore(path.join(dir, 'lessons.json'));
  await store.add('b1', OF, [found('One'), found('Two')]);
  const [one, two] = store.waiting('b1');
  await store.answered('b1', one.id, true);
  await store.answered('b1', two.id, false);
  await store.answered('b1', 'gone', true);
  expect(store.waiting('b1')).toEqual([]);
  expect(store.leftOut('b1')).toEqual(['One']);
});
