import { expect, it, vi } from 'vitest';
import { readLine } from './readLine';

const now = Date.parse('2026-12-25T12:00:00Z');
const tracker = (over: object = {}) => ({
  items: {
    typeStates: vi.fn(async () => [
      { name: 'New', category: 'todo' as const },
      { name: 'Active', category: 'doing' as const },
    ]),
  },
  marks: {
    botCandidates: vi.fn(async () => []),
    taggedItems: vi.fn(async () => [
      { id: 1, type: 'Bug', state: 'New' },
      { id: 2, type: 'Bug', state: 'Active' },
      { id: 3, type: 'Bug', state: 'Odd' },
    ]),
  },
  pulls: { open: vi.fn(async () => []), closed: vi.fn(async () => []) },
  ...over,
});

it('reads the stages, and whether somebody started an item', async () => {
  const t = tracker();
  const r = await readLine(t as never, {
    place: 'Shop',
    github: false,
    triage: true,
    now,
  });
  expect(r.sized.map((x) => x.started)).toEqual([false, true, false]);
  expect(t.items.typeStates).toHaveBeenCalledTimes(1);
  expect(t.pulls.closed).toHaveBeenCalledWith(
    'Shop',
    '2026-11-25T12:00:00.000Z',
  );
  expect(r).toMatchObject({ problem: null, more: [] });
});

it('asks for no sizes without a Triage bot', async () => {
  const t = tracker();
  await readLine(t as never, {
    place: 'Shop',
    github: false,
    triage: false,
    now,
  });
  expect(t.marks.botCandidates).not.toHaveBeenCalled();
  expect(t.marks.taggedItems).not.toHaveBeenCalled();
});

it('keeps what it could read when one read fails, and says when there may be more', async () => {
  const r = await readLine(
    tracker({
      pulls: {
        open: async () => {
          throw new Error('No access to code.');
        },
        closed: async () => Array.from({ length: 50 }, (_, id) => ({ id })),
      },
    }) as never,
    { place: 'Shop', github: false, triage: true, now },
  );
  expect(r).toMatchObject({ problem: 'No access to code.', more: ['merged'] });
  expect(r.sized).toHaveLength(3);
});
