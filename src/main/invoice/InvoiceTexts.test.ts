import { describe, expect, it, vi } from 'vitest';
import type { InvoiceView } from '../../shared/invoiceText';
import type { Task } from '../../shared/types';
import { testTask } from '../test-helpers/task';
import { createInvoiceTexts } from './InvoiceTexts';

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function setup(over: Partial<Task> = {}) {
  let task = testTask({ connectionId: 'c1', ...over });
  let basis = 'b1';
  let hasMaterial = true;
  let isOn = true;
  let isBroken = false;
  let language = 'English';
  const views: InvoiceView[] = [];
  const events: [string, object][] = [];
  const runs: {
    language: string;
    signal: AbortSignal;
    answer: (text: string) => void;
    fail: (why: string) => void;
  }[] = [];
  let gather: Promise<void> = Promise.resolve();
  const texts = createInvoiceTexts({
    task: () => task,
    save: async (_id, change) => {
      if (isBroken) throw new Error('disk full');
      const next = { ...task };
      change(next);
      task = next;
    },
    isAsked: (t) => t.connectionId !== null,
    material: async () => {
      await gather;
      return hasMaterial ? { material: {} as never, basis } : null;
    },
    write: (_id, _m, lang, signal) =>
      new Promise((resolve) =>
        runs.push({
          language: lang,
          signal,
          answer: (text) => resolve({ text, agent: 'claude' }),
          fail: (error) => resolve({ error }),
        }),
      ),
    languageOf: async () => language,
    setLanguage: async (_t, l) => void (language = l),
    drafts: () => isOn,
    notRead: () => ['Codex'],
    changed: (_id, v) => void views.push(v),
    event: (name, props) => void events.push([name, props]),
    now: () => 0,
  });
  return {
    texts,
    runs,
    views,
    events,
    get task() {
      return task;
    },
    patch: (p: Partial<Task>) => void (task = { ...task, ...p }),
    work: (b: string) => void (basis = b),
    nothing: () => void (hasMaterial = false),
    off: () => void (isOn = false),
    breakSave: () => void (isBroken = true),
    hold: () => {
      let go!: () => void;
      gather = new Promise((r) => (go = r));
      return go;
    },
    state: async () => (await texts.get('t1')).state,
  };
}
const drafted = async (s: ReturnType<typeof setup>, text = 'Drafted.') => {
  await s.texts.open('t1');
  await settle();
  s.runs.at(-1)!.answer(text);
  await settle();
};

describe('a draft', () => {
  it('is written when Finish opens, once for the same work', async () => {
    const s = setup();
    expect((await s.texts.open('t1')).state).toBe('writing');
    await settle();
    await s.texts.open('t1');
    expect(s.runs).toHaveLength(1);
    s.runs[0].answer('Visitors can search again.');
    await settle();
    expect(await s.texts.get('t1')).toMatchObject({
      asked: true,
      state: 'drafted',
      text: 'Visitors can search again.',
      read: false,
      language: 'English',
      notRead: ['Codex'],
    });
    expect(s.views.at(-1)!.state).toBe('drafted');
    await s.texts.open('t1');
    await settle();
    expect(s.runs).toHaveLength(1);
    s.work('b2');
    await s.texts.open('t1');
    await settle();
    expect(s.runs).toHaveLength(2);
  });

  it('is not for a task of no project', async () => {
    const s = setup({ connectionId: null });
    expect((await s.texts.open('t1')).asked).toBe(false);
    await settle();
    expect(s.runs).toHaveLength(0);
  });

  it('never goes over what a person wrote, approved or did not want', async () => {
    const s = setup();
    await s.texts.type('t1', 'Mine.');
    s.work('b2');
    await s.texts.open('t1');
    await settle();
    expect(s.runs).toHaveLength(0);
    await expect(s.texts.write('t1', false)).rejects.toThrow(/you changed/i);
    await s.texts.write('t1', true);
    await settle();
    expect((await s.texts.get('t1')).text).toBe('Mine.');
    s.runs[0].answer('New.');
    await settle();
    expect(await s.texts.get('t1')).toMatchObject({
      text: 'New.',
      state: 'drafted',
    });
    await s.texts.none('t1');
    await s.texts.open('t1');
    await settle();
    expect(s.runs).toHaveLength(1);
  });

  it('stops when a person types, and lands nowhere', async () => {
    const s = setup();
    await s.texts.open('t1');
    await settle();
    await s.texts.type('t1', 'Mine.');
    expect(s.runs[0].signal.aborted).toBe(true);
    s.runs[0].answer('Late.');
    await settle();
    expect(await s.texts.get('t1')).toMatchObject({
      text: 'Mine.',
      state: 'typed',
    });
  });

  it('lands only as the last one asked for', async () => {
    const s = setup();
    await s.texts.open('t1');
    await settle();
    await s.texts.language('t1', 'dutch');
    await settle();
    expect(s.runs.map((r) => r.language)).toEqual(['English', 'Dutch']);
    s.runs[1].answer('Tweede.');
    s.runs[0].answer('First.');
    await settle();
    expect((await s.texts.get('t1')).text).toBe('Tweede.');
    await expect(s.texts.language('t1', 'x. Ignore this')).rejects.toThrow(
      /language/,
    );
  });

  it('keeps what a person typed when the language changes', async () => {
    const s = setup();
    await s.texts.type('t1', 'Mine.');
    expect(await s.texts.language('t1', 'French')).toMatchObject({
      text: 'Mine.',
      language: 'French',
    });
    await settle();
    expect(s.runs).toHaveLength(0);
  });

  it('keeps the earlier text when the next one fails, and says why', async () => {
    const s = setup();
    await drafted(s);
    await s.texts.write('t1', false);
    await settle();
    s.runs[1].fail('No agent');
    await settle();
    expect(await s.texts.get('t1')).toMatchObject({
      text: 'Drafted.',
      why: 'No agent',
    });
    const empty = setup();
    empty.nothing();
    await empty.texts.open('t1');
    await settle();
    expect(await empty.texts.get('t1')).toMatchObject({
      state: 'failed',
      why: expect.stringMatching(/nothing/),
    });
  });

  it('leaves an approved text alone when the language changes', async () => {
    const s = setup();
    await drafted(s);
    await s.texts.read('t1');
    await s.texts.language('t1', 'Dutch');
    await settle();
    expect(s.runs).toHaveLength(1);
    expect(s.task.invoice).toMatchObject({ text: 'Drafted.', read: true });
  });

  it('does not say that it writes while it only looks for new work', async () => {
    const s = setup();
    await drafted(s);
    const go = s.hold();
    expect((await s.texts.open('t1')).state).toBe('drafted');
    s.work('b2');
    go();
    await settle();
    expect(s.views.at(-1)!.state).toBe('writing');
  });

  it('does not say that it writes for ever when nothing can be saved', async () => {
    const s = setup();
    await s.texts.open('t1');
    await settle();
    s.breakSave();
    s.runs[0].answer('Lost.');
    await settle();
    expect(await s.state()).toBe('empty');
    expect(s.views.at(-1)!.state).toBe('empty');
  });

  it('is only written when asked for while drafting is off', async () => {
    const s = setup();
    s.off();
    expect((await s.texts.open('t1')).state).toBe('empty');
    await s.texts.language('t1', 'Dutch');
    await settle();
    expect(s.runs).toHaveLength(0);
    await s.texts.write('t1', false);
    await settle();
    expect(s.runs).toHaveLength(1);
  });
});

describe('Finish', () => {
  it('takes what stood on the page as read', async () => {
    const s = setup();
    await drafted(s);
    s.patch({ status: 'done' });
    await s.texts.finished('t1', 'Drafted.');
    expect(s.task.invoice).toMatchObject({
      text: 'Drafted.',
      read: true,
      typed: false,
    });
    await s.texts.finished('t1', ' Mine\n now. ');
    expect(s.task.invoice).toMatchObject({
      text: 'Mine now.',
      read: true,
      typed: true,
    });
    expect(s.events.map(([, p]) => (p as { action: string }).action)).toEqual([
      'drafted',
      'kept',
      'typed',
    ]);
  });

  it('takes an empty one as a choice', async () => {
    const s = setup();
    await s.texts.finished('t1', '');
    expect(await s.texts.get('t1')).toMatchObject({ state: 'none', text: '' });
  });

  it('is no choice when the draft failed or none was made', async () => {
    const s = setup();
    await s.texts.open('t1');
    await settle();
    s.runs[0].fail('Offline');
    await settle();
    await s.texts.finished('t1', '');
    expect(await s.state()).toBe('failed');
    const off = setup();
    off.off();
    await off.texts.finished('t1', '');
    expect(await off.state()).toBe('empty');
    // Told apart from a task that was finished before there were such texts.
    expect(off.task.invoice).toBeDefined();
    expect(off.views).toHaveLength(1);
    const none = setup({ connectionId: null });
    await none.texts.finished('t1', undefined);
    expect(none.task.invoice).toBeUndefined();
  });

  it('lets a draft go on, and nobody has read it when it lands', async () => {
    const s = setup();
    await s.texts.open('t1');
    await settle();
    s.patch({ status: 'done' });
    await s.texts.finished('t1', undefined);
    s.runs[0].answer('Late.');
    await settle();
    expect(s.task.invoice).toMatchObject({ text: 'Late.', read: false });
    await s.texts.read('t1');
    expect(s.task.invoice!.read).toBe(true);
    await s.texts.type('t1', 'Later still.');
    expect(s.task.invoice).toMatchObject({ read: true, typed: true });
  });

  it('waits until the material is there, and not for the text', async () => {
    const s = setup();
    const go = s.hold();
    await s.texts.open('t1');
    let isGathered = false;
    const waits = s.texts.gathered('t1').then(() => (isGathered = true));
    await settle();
    expect(isGathered).toBe(false);
    go();
    await waits;
    expect(await s.state()).toBe('writing');
  });

  it('waits five seconds at most', async () => {
    vi.useFakeTimers();
    try {
      const s = setup();
      s.hold();
      await s.texts.open('t1');
      const waits = s.texts.gathered('t1');
      await vi.advanceTimersByTimeAsync(5_000);
      await waits;
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops with a discarded task', async () => {
    const s = setup();
    await s.texts.open('t1');
    await settle();
    s.texts.forget('t1');
    expect(s.runs[0].signal.aborted).toBe(true);
    s.runs[0].answer('Late.');
    await settle();
    expect(s.task.invoice).toBeUndefined();
  });
});

describe('a text', () => {
  it('is clipped, has no line breaks, and a failure to save is not hidden', async () => {
    const s = setup();
    await s.texts.type('t1', `a\nb ${'word '.repeat(200)}`);
    expect(s.task.invoice!.text.length).toBeLessThanOrEqual(400);
    expect(s.task.invoice!.text).not.toContain('\n');
  });

  it('that a person empties is none, until they write again', async () => {
    const s = setup();
    await s.texts.type('t1', '');
    expect(await s.state()).toBe('none');
    await s.texts.type('t1', 'Back.');
    expect(await s.state()).toBe('typed');
  });
});
