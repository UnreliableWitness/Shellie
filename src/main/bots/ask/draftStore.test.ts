import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BotAskRow } from '../../../shared/botAsk';
import { createDraftStore } from './draftStore';

const row = (id: string): BotAskRow => ({
  id,
  at: '2026-12-06T10:00:00.000Z',
  ask: `Ask ${id}`,
  quote: null,
  outcome: 'answer',
  note: 'An answer',
  tookMs: 10,
});

describe('the draft store', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-drafts-'));
  });

  it('gives no draft for a bot nobody asked about', async () => {
    const s = createDraftStore(dir);
    expect(await s.get('p1', 'triage')).toEqual({
      text: null,
      base: null,
      asks: [],
    });
    expect(await s.all('p1')).toEqual({});
  });

  it('keeps a draft across stores, per project and bot', async () => {
    const text = { name: 'Triage', job: 'New job' };
    await createDraftStore(dir).update('p1', 'triage', (d) => ({
      text,
      base: null,
      asks: [...d.asks, row('a')],
    }));
    const s = createDraftStore(dir);
    expect(await s.get('p1', 'triage')).toEqual({
      text,
      base: null,
      asks: [row('a')],
    });
    expect(await s.get('p1', 'keeper')).toEqual({
      text: null,
      base: null,
      asks: [],
    });
    expect(await s.get('p2', 'triage')).toEqual({
      text: null,
      base: null,
      asks: [],
    });
  });

  it('lands two changes made at once', async () => {
    const s = createDraftStore(dir);
    await Promise.all(
      ['a', 'b', 'c'].map((id) =>
        s.update('p1', 'triage', (d) => ({ ...d, asks: [...d.asks, row(id)] })),
      ),
    );
    expect((await s.get('p1', 'triage')).asks.map((a) => a.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('keeps the newest twenty asks', async () => {
    const s = createDraftStore(dir);
    const asks = Array.from({ length: 25 }, (_, i) => row(String(i)));
    const kept = await s.update('p1', 'triage', () => ({
      text: null,
      base: null,
      asks,
    }));
    expect(kept?.asks).toHaveLength(20);
    expect(kept?.asks[0].id).toBe('5');
  });

  it('takes an entry away', async () => {
    const s = createDraftStore(dir);
    await s.update('p1', 'triage', () => ({
      text: null,
      base: null,
      asks: [row('a')],
    }));
    expect(await s.update('p1', 'triage', () => null)).toBeNull();
    expect(await s.all('p1')).toEqual({});
  });

  it('reads a broken file as no drafts and writes over it', async () => {
    await fs.mkdir(path.join(dir, 'p1'), { recursive: true });
    await fs.writeFile(path.join(dir, 'p1', 'drafts.json'), '{ not json');
    const s = createDraftStore(dir);
    expect(await s.all('p1')).toEqual({});
    await s.update('p1', 'triage', () => ({
      text: null,
      base: null,
      asks: [row('a')],
    }));
    expect((await s.get('p1', 'triage')).asks).toHaveLength(1);
  });
});
