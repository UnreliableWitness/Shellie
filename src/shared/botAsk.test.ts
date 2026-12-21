import { describe, expect, it } from 'vitest';
import {
  BOT_JOB_MAX,
  checkAskReply,
  isAskReply,
  redoAt,
  savedText,
  spend,
  undoAt,
  type BotAskRow,
  sameText,
  UNRUNNABLE,
} from './botAsk';

const now = { name: 'Triage', job: 'Rate every new item.' };

describe('checkAskReply', () => {
  it('takes a whole new name and job', () => {
    expect(
      checkAskReply(
        { name: ' Intake ', job: ' New job\r\nline two ', note: 'Shorter' },
        now,
      ),
    ).toEqual({
      ok: true,
      kind: 'changed',
      text: { name: 'Intake', job: 'New job\nline two' },
      note: 'Shorter',
    });
  });

  it('keeps the name when none is given', () => {
    const r = checkAskReply({ job: 'New job' }, now);
    expect(r.ok && r.kind === 'changed' && r.text.name).toBe('Triage');
  });

  it('takes an answer', () => {
    expect(checkAskReply({ answer: 'It rates items.' }, now)).toEqual({
      ok: true,
      kind: 'answer',
      note: 'It rates items.',
    });
  });

  it('reads a reply that changes nothing as an answer', () => {
    expect(checkAskReply({ ...now, note: 'It already says so.' }, now)).toEqual(
      { ok: true, kind: 'answer', note: 'It already says so.' },
    );
  });

  it('makes the name one short line', () => {
    const r = checkAskReply(
      { name: `In\ntake ${'x'.repeat(80)}`, job: 'J' },
      now,
    );
    const name = r.ok && r.kind === 'changed' ? r.text.name : '';
    expect(name.startsWith('In take x')).toBe(true);
    expect(name.length).toBeLessThanOrEqual(60);
  });

  it('refuses an empty job, one too long and anything unreadable', () => {
    expect(checkAskReply({ job: '  ' }, now)).toEqual({
      ok: false,
      reason: 'The agent handed back an empty job',
    });
    expect(checkAskReply({ job: 'x'.repeat(BOT_JOB_MAX + 1) }, now)).toEqual({
      ok: false,
      reason: 'The agent’s job is too long',
    });
    for (const raw of [null, 'text', ['a'], {}, { answer: ' ' }])
      expect(checkAskReply(raw, now)).toEqual({
        ok: false,
        reason: 'The agent handed back nothing readable',
      });
  });
});

it('knows a reply from other objects', () => {
  expect(isAskReply({ job: 'x' })).toBe(true);
  expect(isAskReply({ answer: 'x' })).toBe(true);
  expect(isAskReply({ size: 's', risk: 'low' })).toBe(false);
});

describe('undo and redo', () => {
  const row = (o: Partial<BotAskRow> = {}): BotAskRow => ({
    id: 'a',
    at: '2026-12-06T10:00:00.000Z',
    ask: 'Change it',
    quote: null,
    outcome: 'changed',
    note: '',
    before: now,
    after: { ...now, job: 'Other' },
    tookMs: 1000,
    ...o,
  });

  it('takes back the newest change that stands', () => {
    expect(undoAt([])).toBe(-1);
    expect(undoAt([row(), row(), row({ outcome: 'answer' })])).toBe(1);
    expect(undoAt([row(), row({ undone: true })])).toBe(0);
  });

  it('puts back the oldest change taken back', () => {
    expect(redoAt([row(), row()])).toBe(-1);
    expect(redoAt([row(), row({ undone: true }), row({ undone: true })])).toBe(
      1,
    );
    expect(redoAt([row({ undone: true }), row({ undone: true })])).toBe(0);
  });

  it('cannot put back what was taken back before a later change', () => {
    expect(redoAt([row({ undone: true }), row()])).toBe(-1);
  });

  it('cannot put back what a newer change left behind, also once that change is taken back', () => {
    // B was taken back, then C was made from A: taking C back must not offer B again.
    const asks = spend([row({ id: 'a' }), row({ id: 'b', undone: true })]);
    const later = [...asks, row({ id: 'c', undone: true })];
    expect(redoAt(later)).toBe(2);
    expect(later[1].spent).toBe(true);
  });

  it('leaves what was saved for the team alone', () => {
    expect(undoAt([row({ saved: true })])).toBe(-1);
    expect(undoAt([row({ saved: true }), row()])).toBe(1);
    expect(redoAt([row({ saved: true, undone: true })])).toBe(-1);
  });
});

describe('an ask about a bot made of blocks', () => {
  const blocks = {
    starts: 'new-work-item' as const,
    reads: ['brain' as const, 'work-items' as const],
    writes: ['comment' as const, 'tags' as const],
    tags: ['scope-in', 'scope-out'],
    creature: 'puffer' as const,
  };
  const now = { name: 'Scope guard', job: 'Guard.', blocks };

  it('may change what the bot is made of, within the menu', () => {
    const r = checkAskReply(
      {
        name: 'Scope guard',
        job: 'Guard.',
        reads: ['work-items', 'brain', 'repos'],
        tags: ['scope-in', 'scope-out', 'scope-unclear'],
        note: 'It reads the code too.',
      },
      now,
      'scope-guard',
    );
    expect(r).toMatchObject({
      ok: true,
      kind: 'changed',
      text: {
        blocks: {
          starts: 'new-work-item',
          reads: ['work-items', 'brain', 'repos'],
          writes: ['comment', 'tags'],
          tags: ['scope-in', 'scope-out', 'scope-unclear'],
          creature: 'puffer',
        },
      },
    });
  });

  it('a reply that leaves the blocks out keeps them, and the same bot in another order is no change', () => {
    expect(
      checkAskReply({ job: 'Guard well.' }, now, 'scope-guard'),
    ).toMatchObject({ kind: 'changed', text: { job: 'Guard well.', blocks } });
    expect(
      checkAskReply(
        { job: 'Guard.', reads: ['work-items', 'brain'], note: 'Same.' },
        now,
        'scope-guard',
      ),
    ).toMatchObject({ ok: true, kind: 'answer' });
  });

  it('a bot that stops writing tags has none, and its face is not an ask’s to change', () => {
    expect(
      checkAskReply({ job: 'Guard.', writes: ['comment'] }, now, 'scope-guard'),
    ).toMatchObject({
      kind: 'changed',
      text: { blocks: { writes: ['comment'], tags: [] } },
    });
    expect(
      checkAskReply({ job: 'Guard.', creature: 'crab' }, now, 'scope-guard'),
    ).toMatchObject({ ok: true, kind: 'answer' });
  });

  it('refuses a bot Shellie cannot run, whatever the agent was talked into', () => {
    for (const over of [
      { writes: ['comment', 'fields'] },
      { tags: ['scope-in', 'triaged'] },
      { starts: 'failed-build' },
      { reads: ['brain'] },
      { writes: [] },
    ])
      expect(
        checkAskReply({ job: 'Guard.', ...over }, now, 'scope-guard'),
      ).toMatchObject({
        ok: false,
        reason: expect.stringContaining(UNRUNNABLE),
      });
  });

  it('Triage and the keeper stay what they are: blocks in a reply are not taken', () => {
    const r = checkAskReply(
      { job: 'Rate it.', writes: ['comment', 'tags', 'fields'] },
      { name: 'Triage', job: 'Rate.' },
    );
    expect(r).toMatchObject({ ok: true, kind: 'changed' });
    if (r.ok && r.kind === 'changed') expect(r.text.blocks).toBeUndefined();
  });

  it('two drafts differ when what the bot is made of differs', () => {
    expect(
      sameText(now, { ...now, blocks: { ...blocks, tags: ['scope-in'] } }),
    ).toBe(false);
    expect(
      sameText(now, {
        ...now,
        blocks: { ...blocks, reads: ['work-items', 'brain'] },
      }),
    ).toBe(true);
    expect(sameText(now, { name: now.name, job: now.job })).toBe(false);
  });
});

describe('the reply that makes a bot', () => {
  const blank = {
    name: '',
    job: '',
    blocks: {
      starts: 'new-work-item' as const,
      reads: ['work-items' as const],
      writes: ['comment' as const],
      tags: [],
      creature: 'angler' as const,
    },
  };
  it('is a whole bot, with the face it was given', () => {
    expect(
      checkAskReply(
        {
          name: 'Duplicate finder',
          job: 'Look for an item that asks the same.',
          reads: ['work-items'],
          writes: ['comment', 'tags'],
          tags: ['duplicate'],
          note: 'It looks for doubles.',
        },
        blank,
        'new-bot',
      ),
    ).toMatchObject({
      kind: 'changed',
      text: {
        name: 'Duplicate finder',
        blocks: {
          writes: ['comment', 'tags'],
          tags: ['duplicate'],
          creature: 'angler',
        },
      },
    });
  });
  it('is refused without a name', () => {
    expect(
      checkAskReply({ job: 'Look for doubles.' }, blank, 'new-bot'),
    ).toEqual({ ok: false, reason: 'The agent gave the bot no name' });
  });
});

describe('savedText', () => {
  const blocks = {
    starts: 'new-work-item' as const,
    reads: ['brain' as const, 'work-items' as const],
    writes: ['comment' as const],
    tags: [],
    creature: 'crab' as const,
  };
  const base = { name: 'Closer', job: 'J0', blocks };

  it('takes of the draft only what it changed: a colleague’s newer job and name stay', () => {
    const draft = { ...base, blocks: { ...blocks, reads: ['brain' as const] } };
    const page = { ...base, name: 'Closer two', job: 'J1' };
    expect(savedText(base, draft, page)).toEqual({
      name: 'Closer two',
      job: 'J1',
      blocks: { ...blocks, reads: ['brain'] },
    });
  });

  it('keeps a colleague’s blocks and face when only the job was drafted', () => {
    const draft = { ...base, job: 'J2' };
    const page = {
      ...base,
      blocks: { ...blocks, tags: ['done'], creature: 'snail' as const },
    };
    expect(savedText(base, draft, page)).toEqual({
      ...page,
      job: 'J2',
    });
  });

  it('a part both changed is the draft’s', () => {
    const draft = {
      ...base,
      job: 'Mine',
      blocks: { ...blocks, creature: 'jelly' as const },
    };
    const page = {
      ...base,
      job: 'Theirs',
      blocks: { ...blocks, creature: 'snail' as const },
    };
    expect(savedText(base, draft, page)).toEqual({
      ...base,
      job: 'Mine',
      blocks: { ...blocks, creature: 'jelly' },
    });
  });

  it('a draft with no base is written as it is', () => {
    const draft = { ...base, job: 'J2' };
    expect(savedText(null, draft, { ...base, name: 'Other' })).toEqual(draft);
  });

  it('a bot without blocks has none', () => {
    const t = { name: 'Triage', job: 'Rate.' };
    expect(savedText(t, { ...t, job: 'Rate well.' }, t)).toEqual({
      name: 'Triage',
      job: 'Rate well.',
    });
  });
});
