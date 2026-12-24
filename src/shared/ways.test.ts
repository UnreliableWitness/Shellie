import { describe, expect, it } from 'vitest';
import {
  SightingSchema,
  WAY_LIMITS,
  WayStepSchema,
  isWayPage,
  isWayPath,
  isWaysFile,
  sameSteps,
  sightingFile,
  stepsOf,
  stepsText,
  wayState,
  waySlug,
  wayTitle,
  whenOf,
  branchWork,
  workKey,
  type WayStep,
  readsAsSteps,
} from './ways';

describe('wayState', () => {
  it('is what a person set, else worth trying', () => {
    expect(wayState(null)).toBe('trying');
    expect(wayState('pinned')).toBe('pinned');
    expect(wayState('removed')).toBe('removed');
  });
});

describe('the steps of a way', () => {
  const step = (what: string, over: Partial<WayStep> = {}): WayStep => ({
    do: what,
    needs: '',
    outside: false,
    ...over,
  });
  const read = (...steps: WayStep[]) => stepsOf(stepsText(steps));

  it('are written one per line, with what each needs below it', () => {
    expect(
      stepsText([
        step('Get the real answer', { needs: '`npm run ask`', outside: true }),
        step('Write the code'),
      ]),
    ).toBe(
      '1. Get the real answer *(reaches another system)*\n   Needs: `npm run ask`\n2. Write the code',
    );
    expect(stepsText([])).toBe('');
  });

  it('are read back as they were written', () => {
    const steps = [
      step('Get the real answer', { needs: '`npm run ask`', outside: true }),
      step('Write the code'),
      step('Try it', { needs: 'The test shop, see Needs: above' }),
      step('Put it live', { outside: true }),
      step('Needs: a name'),
    ];
    expect(WayStepSchema.array().parse(read(...steps))).toEqual(steps);
    expect(stepsOf(stepsText(steps).replaceAll('\n', '\r\n\r\n'))).toEqual(
      steps,
    );
  });

  it('stay one step each, whatever their text holds', () => {
    expect(
      read(
        step('3. Ask\n4. Then\n\n   Needs: x', { needs: 'a\n2. b' }),
        step('Next'),
      ),
    ).toEqual([
      step('3. Ask 4. Then Needs: x', { needs: 'a 2. b' }),
      step('Next'),
    ]);
  });

  it('say that they reach another system once, also when the words said it', () => {
    expect(read(step('Send it *(reaches another system)*'))).toEqual([
      step('Send it', { outside: true }),
    ]);
  });

  it('are at most 8, short, without empty ones and what a reader does not see', () => {
    const many = Array.from({ length: 10 }, (_, i) => step(`Step ${i}`));
    expect(read(...many)).toEqual(many.slice(0, 8));
    const [long] = read(step('d'.repeat(900), { needs: 'n'.repeat(900) }));
    expect(long.do).toHaveLength(WAY_LIMITS.step);
    expect(long.needs).toHaveLength(WAY_LIMITS.needs);
    expect(read(step(' \u200B\n'), step('Do\u202E it.\u0007'))).toEqual([
      step('Do it.'),
    ]);
  });

  it('are still read when a person wrapped or indented them otherwise', () => {
    expect(
      stepsOf(
        '1. Ask the API\n   once, with a\n\tkey\n   Needs: `npm run ask`\n   and a key\n2) Write it\nNeeds: the answer\n3. Send it\n   on *(reaches another\n   system)*\n  Needs:\n  a name',
      ),
    ).toEqual([
      step('Ask the API once, with a key', {
        needs: '`npm run ask` and a key',
      }),
      step('Write it', { needs: 'the answer' }),
      step('Send it on', { needs: 'a name', outside: true }),
    ]);
  });

  it('know the outside mark as a person may write it, and write one form', () => {
    for (const mark of [
      '*(reaches another system)*',
      '_(reaches another system)_',
      '*(Reaches another SYSTEM)*',
      '_(reaches another system)_.',
    ]) {
      const read = stepsOf(`1. Send it ${mark}`);
      expect(read, mark).toEqual([step('Send it', { outside: true })]);
      expect(stepsText(read)).toBe('1. Send it *(reaches another system)*');
    }
    // Without its emphasis it is no mark to take off, but the step is not taken to stay inside.
    expect(stepsOf('1. It (reaches another system)')).toEqual([
      step('It (reaches another system)', { outside: true }),
    ]);
  });

  it('leave the mark out of their words wherever a person put it', () => {
    const read = stepsOf(
      '1. Send *(reaches another system)* the *(reaches another system)* form. *(reaches another system)*.\n   Needs: a key _(reaches another system)_ of ours',
    );
    expect(read).toEqual([
      step('Send the form.', { needs: 'a key of ours', outside: true }),
    ]);
    expect(stepsOf(stepsText(read))).toEqual(read);
  });

  it('are one step when the text is no list of steps', () => {
    for (const text of [
      '- Ask\n- Write',
      '1. Ask\n- Write',
      '# Ask\n1. Write',
      '1. Ask\n   Needs: a\n   Needs: b',
    ])
      expect(stepsOf(text), text).toEqual([step(text.replace(/\s+/g, ' '))]);
    expect(stepsOf('free words\nmore')).toEqual([step('free words more')]);
    expect(stepsOf('1. Ask\nand wait')).toEqual([step('1. Ask and wait')]);
    expect(stepsOf('   Needs: x\n1. Ask')).toEqual([step('Needs: x 1. Ask')]);
    expect(stepsOf('w'.repeat(900))[0].do).toHaveLength(WAY_LIMITS.step);
    expect(stepsOf(' \n')).toEqual([]);
  });

  it('are the same whatever their case, spacing and end marks', () => {
    const a = [step('Ask the  API.', { needs: 'A key' }), step('Write')];
    expect(
      sameSteps(a, [step('ask the API', { needs: 'a key.' }), step('Write!')]),
    ).toBe(true);
    expect(sameSteps(a, a.slice(0, 1))).toBe(false);
    expect(sameSteps(a, [...a].reverse())).toBe(false);
    expect(sameSteps(a, [step('Ask the API'), a[1]])).toBe(false);
    expect(sameSteps(a, [a[0], step('Write', { outside: true })])).toBe(false);
  });
});

describe('whenOf', () => {
  it('is the clause that stands after "When"', () => {
    expect(whenOf(' When a  screen changes. ')).toBe('a screen changes');
    expect(whenOf('a screen changes')).toBe('a screen changes');
    expect(whenOf('whenever it rains')).toBe('whenever it rains');
  });
});

describe('wayTitle', () => {
  it('is the clause as a title, short and without what a reader does not see', () => {
    expect(wayTitle('When a \u200Bscreen\n changes.')).toBe('A screen changes');
    expect(wayTitle('écrans change')).toBe('Écrans change');
    expect(wayTitle('w'.repeat(200))).toHaveLength(80);
    expect(wayTitle(' ')).toBe('');
  });
});

describe('the files of ways of working', () => {
  it('knows the record of where a way was seen', () => {
    expect(isWaysFile('sources/ways/a.json')).toBe(true);
    expect(isWaysFile('sources/wayside.md')).toBe(false);
  });

  it('knows a way page by its name', () => {
    expect(isWayPath('wiki/way-ask-the-api.md')).toBe(true);
    expect(isWayPath('wiki/wayfinding.md')).toBe(false);
    expect(isWayPath('wiki/digests/way-x.md')).toBe(false);
    expect(isWayPath('sources/way-x.md')).toBe(false);
  });

  it("is a way by its name and its type: a brain's own page may have either", () => {
    const is = (path: string, type: string | null) => isWayPage({ path, type });
    expect(is('wiki/way-ask.md', 'shellieWay')).toBe(true);
    expect(is('wiki/way-of-working.md', null)).toBe(false);
    expect(is('wiki/way-of-working.md', 'subject')).toBe(false);
    expect(is('wiki/notes.md', 'shellieWay')).toBe(false);
  });

  it('names a sighting after the work and the install', () => {
    expect(sightingFile('item-412', 'abcdef0123456789')).toBe(
      'sources/ways/item-412-abcdef01.json',
    );
  });
});

describe('waySlug', () => {
  it('is the title as a file name, numbered when taken', () => {
    expect(waySlug('Ask the API', new Set())).toBe('way-ask-the-api');
    expect(waySlug('Ask the API', new Set(['way-ask-the-api']))).toBe(
      'way-ask-the-api-2',
    );
    expect(
      waySlug('Ask the API', new Set(['way-ask-the-api', 'way-ask-the-api-2'])),
    ).toBe('way-ask-the-api-3');
  });

  it('keeps only a-z, 0-9 and dashes, at most 60 characters', () => {
    const long = `Éérst vragen: ${'check the v1.2 API '.repeat(10)}`;
    const first = waySlug(long, new Set());
    const second = waySlug(long, new Set([first]));
    for (const slug of [first, second, waySlug('???', new Set())]) {
      expect(slug).toMatch(/^way-[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(slug.length).toBeLessThanOrEqual(60);
    }
    expect(first.startsWith('way-eerst-vragen-check-the-v1-2-api')).toBe(true);
    expect(second.endsWith('-2')).toBe(true);
  });
});

describe('a sighting', () => {
  const sighting = {
    format: 1,
    work: 'item-412',
    title: 'Export the invoices',
    at: '2026-12-24T10:00:00.000Z',
    install: 'abcdef0123456789',
    from: 'finish',
    ways: ['wiki/way-ask-the-api.md'],
  };

  it('has this form', () => {
    expect(SightingSchema.parse(sighting)).toEqual(sighting);
    expect(
      SightingSchema.safeParse({ ...sighting, from: 'elsewhere' }).success,
    ).toBe(false);
    expect(SightingSchema.safeParse({ ...sighting, format: 2 }).success).toBe(
      false,
    );
  });

  it('keeps the limits of a way', () => {
    expect(WAY_LIMITS).toEqual({
      learned: 3,
      full: 3,
      named: 5,
      steps: 8,
      when: 200,
      step: 200,
      needs: 300,
      ends: 200,
      title: 80,
      quoteMin: 12,
    });
  });
});

describe('workKey', () => {
  const task = { workItem: null, branch: 'feature/Pay now', slug: 'pay' };

  it("is the work item's, else the branch's", () => {
    const workItem = {
      id: '412',
      type: 'Issue',
      title: 'Pay',
      url: null,
      project: null,
    };
    expect(workKey({ ...task, workItem })).toBe('item-412');
    expect(workKey(task)).toBe('branch-feature-pay-now');
    expect(branchWork('feature/Pay now')).toBe(workKey(task));
  });

  it('names the project of a work item, for numbers count per repository on GitHub', () => {
    const key = (project: string | null, id: string) =>
      workKey({
        ...task,
        workItem: { id, type: 'Issue', title: 'Pay', url: null, project },
      });
    expect(key('Web Shop', '12')).toBe('item-web-shop-12');
    expect(key('api', '12')).toBe('item-api-12');
    // It becomes a file name: nothing but letters, digits and dashes.
    expect(key('acme/web.shop', '../#12')).toBe('item-acme-web-shop-12');
    expect(key(null, 'A/12')).toBe('item-a-12');
  });

  it("is the task's own name without a branch", () => {
    expect(workKey({ ...task, branch: '' })).toBe('branch-pay');
  });
});

describe('readsAsSteps', () => {
  it('tells real steps from text held as one step', () => {
    expect(readsAsSteps('1. Ask.\n   Needs: `x`\n2. Run.')).toBe(true);
    expect(readsAsSteps('- Ask.\n- Run.')).toBe(false);
    expect(readsAsSteps('1. Ask.\n\nA stray note.')).toBe(false);
  });

  it('takes a step with the mark anywhere as outside, also past the limit', () => {
    expect(
      stepsOf('1. Ask *(reaches another system)* the API.')[0].outside,
    ).toBe(true);
    const far = `1. ${'x '.repeat(150)}(reaches another system) then.`;
    expect(stepsOf(far)[0].outside).toBe(true);
    expect(
      stepsOf('1. Ask.\n   Needs: `x` *(reaches another system)*')[0].outside,
    ).toBe(true);
  });
});
