import { describe, expect, it, vi } from 'vitest';
import {
  IMPLEMENTER_SIGNATURE,
  REPLY_LINE,
} from '../../../shared/botImplement';
import type { BotPage } from '../../../shared/bots';
import type { ItemDetails } from '../../../shared/tracker';
import type { BotItem, ItemPullRequest } from '../../../shared/botTracker';
import { carriesTags, hasTag } from '../../../shared/botTags';
import { TrackerError, TrackerRateLimited } from '../../trackers/TrackerError';
import {
  contentOf,
  lookBlocked,
  lookTriaged,
  readTarget,
  type ImplementLookDeps,
} from './look';

const NOW = Date.parse('2026-12-22T12:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const PLACE = 'Shellie';
const ME = 'an@example.com';

const BOT: BotPage = {
  id: 'implementer',
  name: 'Implementer',
  kind: 'implementer',
  since: '2026-12-01T00:00:00Z',
  job: '',
};

const QUESTION = `Which list?\n\n${REPLY_LINE}\n\n${IMPLEMENTER_SIGNATURE}`;
const comment = (minutes: number, text: string, author = 'An') => ({
  author,
  createdDate: ago(minutes),
  text,
});
const ANSWERED = [comment(60, QUESTION), comment(10, 'The second')];

const READY = ['triaged', 'size-s', 'risk-low'];
const ASKED = [...READY, 'implementer-asked'];

type Fake = Partial<BotItem> & {
  id: number;
  assignedTo?: string | null;
  prs?: Partial<ItemPullRequest>[];
  comments?: { author: string; createdDate: string; text: string }[];
};

const OPEN_PR = { merged: false, closedDate: null };

function setup(
  fakes: Fake[],
  over: Partial<Omit<ImplementLookDeps, 'tracker'>> & {
    isPublic?: (repo: string) => boolean | null;
    states?: { name: string; category: 'todo' | 'doing' | 'done' }[];
  } = {},
) {
  const items = fakes.map((f) => ({
    rev: 1,
    project: PLACE,
    repo: null,
    type: 'Bug',
    title: `Item ${f.id}`,
    state: 'To Do',
    tags: READY,
    createdDate: `2026-12-${String(f.id).padStart(2, '0')}T00:00:00Z`,
    changedDate: ago(120),
    changedBy: null,
    closedDate: null,
    ...f,
  }));
  const of = (id: number) => items.find((i) => i.id === id)!;
  const tracker = {
    items: {
      forBot: vi.fn(async (_p: string, id: number) => of(id) ?? null),
      forStart: vi.fn(async ({ id }: { id: number }) => ({
        type: of(id).type,
        state: of(id).state,
        assignedTo: of(id).assignedTo ?? null,
      })),
      typeStates: vi.fn(
        async () =>
          over.states ?? [
            { name: 'To Do', category: 'todo' as const },
            { name: 'Doing', category: 'doing' as const },
            { name: 'Done', category: 'done' as const },
          ],
      ),
      pullRequests: vi.fn(
        async (_p: string, id: number) =>
          (of(id).prs ?? []) as ItemPullRequest[],
      ),
      comments: vi.fn(
        async ({ id }: { id: number }, _o?: { strict?: boolean }) =>
          of(id).comments ?? [],
      ),
      details: vi.fn(async ({ id }: { id: number }) => details(of(id))),
    },
    marks: {
      taggedItems: vi.fn(
        async (
          _p: string,
          o: { all: string[]; none: string[]; createdSince: string },
          skip: string[] = [],
        ) =>
          items.filter(
            (i) =>
              i.closedDate === null &&
              i.createdDate >= o.createdSince &&
              !skip.includes(String(i.id)) &&
              carriesTags(i.tags, o),
          ),
      ),
      staleBotClaims: vi.fn(
        async (_p: string, _since: string, olderThan: string) =>
          items.filter(
            (i) =>
              hasTag(i.tags, 'implementer-checking') &&
              i.changedDate < olderThan,
          ),
      ),
    },
    repos: {
      isPublic: vi.fn(async (_p: string, repo: string) =>
        over.isPublic ? over.isPublic(repo) : false,
      ),
    },
  };
  const d: ImplementLookDeps = {
    tracker,
    me: over.me === undefined ? ME : over.me,
    brain: over.brain ?? true,
    hasTask: over.hasTask ?? (() => false),
    github: items.some((i) => i.repo !== null),
    workRepositories:
      over.workRepositories ??
      (async () => [{ name: 'web', here: true, place: PLACE, path: '/code' }]),
    now: () => NOW,
  };
  return { d, tracker, items };
}

/** The item as a tracker tells it whole: its tags among the fields, and what every write moves among the others. */
const details = (i: {
  title: string;
  tags: string[];
  rev?: number;
  text?: string;
}): ItemDetails => ({
  title: i.title,
  place: PLACE,
  headline: [
    { label: 'Title', value: i.title },
    { label: 'State', value: 'To Do' },
    { label: 'Tags', value: i.tags.join('; ') },
  ],
  texts: [{ label: 'Description', text: i.text ?? 'As it was.' }],
  other: [{ name: 'System.ChangedDate', value: `rev ${i.rev}` }],
  url: '',
  links: [],
  comments: [],
});

const look = (
  d: ImplementLookDeps,
  o: Partial<Parameters<typeof lookTriaged>[1]> = {},
) =>
  lookTriaged(d, {
    place: PLACE,
    bot: BOT,
    skip: [],
    postedHere: new Set(),
    pickedHere: new Set(),
    seen: new Map(),
    ...o,
  });

const ids = (r: { found: { itemId: number }[] }) =>
  r.found.map((f) => f.itemId);

/** One item through both doors: the look, and the read of the run. */
async function both(fake: Partial<Fake>, o: Parameters<typeof setup>[1] = {}) {
  const { d } = setup([{ id: 7, ...fake }], o);
  const target = await readTarget(d, {
    place: PLACE,
    itemId: 7,
    repo: null,
    asked: false,
  });
  return { found: (await look(d)).found, target };
}

describe('setup commands that wait for a yes', () => {
  const waits = (w: boolean) => {
    const s = setup([{ id: 1 }]);
    const setupWaits = vi.fn(async () => w);
    return { d: { ...s.d, setupWaits }, setupWaits };
  };
  it('keep the bot from a check that could not be built, and say where the yes is given', async () => {
    const { d } = waits(true);
    const { note, found } = await look(d);
    expect(found).toEqual([]);
    expect(note).toMatch(/setup commands of web .*yes.*settings of web/);
  });
  it('count for the bot that looks, and for a build that begins; not for a try', async () => {
    const { d, setupWaits } = waits(true);
    await look(d);
    expect(setupWaits).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: 'web' }),
      BOT,
    );
    expect(await lookBlocked(d, undefined, {})).toContain('setup commands');
    expect(await lookBlocked(d)).toBeNull();
  });
  it('that were accepted keep nothing', async () => {
    expect((await look(waits(false).d)).found).toHaveLength(1);
  });
});

describe('which items the Implementer takes', () => {
  it.each<[string, Partial<Fake>]>([
    ['a bug', {}],
    ['a task, whatever its case', { type: 'TASK' }],
    ['an issue', { type: 'Issue' }],
    ['size m and risk medium', { tags: ['Triaged', 'Size-M', 'risk-medium'] }],
    ['assigned to me', { assignedTo: 'An@Example.com' }],
    ['a merged pull request', { prs: [{ merged: true, closedDate: ago(5) }] }],
    [
      'an abandoned pull request',
      { prs: [{ merged: false, closedDate: ago(5) }] },
    ],
  ])('takes %s', async (_name, fake) => {
    const r = await both(fake);
    expect(r.found).toEqual([{ itemId: 7, takeOver: false }]);
    expect(r.target).toMatchObject({
      item: { id: 7 },
    });
  });

  it.each<[string, Partial<Fake>]>([
    ['a user story', { type: 'User Story' }],
    ['a feature', { type: 'Feature' }],
    ['an item not triaged', { tags: ['size-s', 'risk-low'] }],
    ['size l', { tags: ['triaged', 'size-l', 'risk-low'] }],
    ['no size', { tags: ['triaged', 'risk-low'] }],
    ['high risk', { tags: ['triaged', 'size-s', 'risk-high'] }],
    ['no risk', { tags: ['triaged', 'size-s'] }],
    ['an item in progress', { state: 'Doing' }],
    ['a state the type does not have', { state: 'Open' }],
    ['someone else’s item', { assignedTo: 'bo@example.com' }],
    ['an open pull request', { prs: [OPEN_PR] }],
    ['a clear item', { tags: [...READY, 'implementer-clear'] }],
    ['an item being built', { tags: [...READY, 'implementer-working'] }],
    ['a checked item', { tags: [...READY, 'Implementer-Checked'] }],
    ['a failed item', { tags: [...READY, 'implementer-check-failed'] }],
    [
      'a fresh claim',
      { tags: [...READY, 'implementer-checking'], changedDate: ago(29) },
    ],
  ])('leaves %s', async (_name, fake) => {
    const r = await both(fake);
    expect(r).toEqual({ found: [], target: null });
  });

  it('takes a GitHub issue that is not on the board, in its repository', async () => {
    const { d, tracker } = setup([{ id: 7, repo: 'web', state: 'Open' }]);
    expect((await look(d)).found).toEqual([
      { itemId: 7, takeOver: false, repo: 'web' },
    ]);
    expect(tracker.items.forStart).toHaveBeenCalledWith({
      place: 'web',
      id: 7,
    });
  });

  it('leaves an assigned item when nobody is signed in by name', async () => {
    const r = await both({ assignedTo: ME }, { me: null });
    expect(r).toEqual({ found: [], target: null });
  });

  it('takes over a claim that went stale', async () => {
    const r = await both({
      tags: [...READY, 'implementer-checking'],
      changedDate: ago(31),
    });
    expect(r.found).toEqual([{ itemId: 7, takeOver: true }]);
    expect(r.target).not.toBeNull();
  });

  it('asks for claims and items with its own tags and since', async () => {
    const { d, tracker } = setup([]);
    await look(d, { skip: ['3'] });
    expect(tracker.marks.staleBotClaims).toHaveBeenCalledWith(
      PLACE,
      BOT.since,
      ago(30),
      expect.objectContaining({ claim: 'implementer-checking' }),
    );
    expect(tracker.marks.taggedItems).toHaveBeenCalledWith(
      PLACE,
      expect.objectContaining({ createdSince: BOT.since }),
      ['3'],
    );
  });

  it('leaves a stale claim this computer skips', async () => {
    const { d } = setup([{ id: 7, tags: [...READY, 'implementer-checking'] }]);
    expect((await look(d, { skip: ['7'] })).found).toEqual([]);
  });
});

describe('an asked item', () => {
  it('is taken once a person answered, the account that asked included', async () => {
    const r = await both({ tags: ASKED, comments: ANSWERED });
    expect(r.found).toEqual([{ itemId: 7, takeOver: false }]);
    expect(r.target).not.toBeNull();
  });

  it('is taken when the reply quotes the question below it', async () => {
    const reply = `The second\n\n> Which list?\n> ${REPLY_LINE}\n> ${IMPLEMENTER_SIGNATURE}`;
    const r = await both({
      tags: ASKED,
      comments: [comment(60, QUESTION), comment(10, reply)],
    });
    expect(r.found).toEqual([{ itemId: 7, takeOver: false }]);
    expect(r.target).not.toBeNull();
  });

  it('reads the comments strictly', async () => {
    const { d, tracker } = setup([{ id: 7, tags: ASKED, comments: ANSWERED }]);
    await look(d);
    expect(tracker.items.comments).toHaveBeenCalledWith(
      { place: PLACE, id: 7 },
      { strict: true },
    );
  });

  it.each<[string, Partial<Fake>]>([
    ['nobody answered', { comments: [comment(60, QUESTION)] }],
    [
      'only Triage wrote after',
      {
        comments: [
          comment(60, QUESTION),
          comment(30, 'Done.\n\nTriage, by Shellie'),
        ],
      },
    ],
    [
      'the reply is 4 minutes old',
      { comments: [comment(60, QUESTION), comment(4, 'The second')] },
    ],
    [
      'it was closed',
      { closedDate: ago(5), state: 'Done', comments: ANSWERED },
    ],
    [
      'it is someone else’s now',
      { assignedTo: 'bo@example.com', comments: ANSWERED },
    ],
    ['it was started', { state: 'Doing', comments: ANSWERED }],
    [
      'it is large after all',
      {
        tags: ['triaged', 'size-l', 'risk-low', 'implementer-asked'],
        comments: ANSWERED,
      },
    ],
  ])('is left when %s', async (_name, fake) => {
    const r = await both({ tags: ASKED, ...fake });
    expect(r).toEqual({ found: [], target: null });
  });

  it('is taken over when its second look went stale', async () => {
    const r = await both({
      tags: [...ASKED, 'implementer-checking'],
      comments: ANSWERED,
    });
    expect(r.found).toEqual([{ itemId: 7, takeOver: true }]);
    expect(r.target).not.toBeNull();
  });

  it('a comment that cannot be read is an error, never no answer', async () => {
    const { d, tracker } = setup([{ id: 7, tags: ASKED }]);
    tracker.items.comments.mockRejectedValue(new Error('offline'));
    const seen = new Map<string, number>();
    await expect(look(d, { seen })).rejects.toThrow('offline');
    expect(seen.size).toBe(0);
  });
});

describe('an item a person picked', () => {
  const pick = (d: ImplementLookDeps) =>
    readTarget(d, { place: PLACE, itemId: 7, repo: null, asked: true });

  it('may be of any size, risk, type and person', async () => {
    const { d } = setup([
      {
        id: 7,
        type: 'Feature',
        tags: ['size-l', 'risk-high'],
        assignedTo: 'bo@example.com',
      },
    ]);
    expect(await pick(d)).not.toBeNull();
  });

  it.each<[string, Partial<Fake>]>([
    ['started', { state: 'Doing' }],
    ['with an open pull request', { prs: [OPEN_PR] }],
    ['already clear', { tags: [...READY, 'implementer-clear'] }],
    ['closed', { closedDate: ago(5) }],
    [
      'asked and not answered',
      { tags: ['implementer-asked'], comments: [comment(60, QUESTION)] },
    ],
  ])('is still not taken when %s', async (_name, fake) => {
    const { d } = setup([{ id: 7, ...fake }]);
    expect(await pick(d)).toBeNull();
  });

  it('is nothing when it is gone', async () => {
    const { d, tracker } = setup([]);
    tracker.items.forBot.mockResolvedValue(null as never);
    expect(await pick(d)).toBeNull();
  });
});

describe('an item that anyone could have written', () => {
  const missing = () => {
    throw new TrackerError('not-found', 'No such repository', 404);
  };
  const elsewhere = async () => [
    { name: 'web', here: true, place: 'Code', path: '/code' },
  ];

  it.each<[string, () => boolean | null]>([
    ['public', () => true],
    ['of unknown visibility', () => null],
    ['not found', missing],
  ])(
    'is passed over unread when its repository is %s, and the others go on',
    async (_name, docs) => {
      let isPublic = docs;
      const { d, tracker } = setup(
        [
          { id: 5, repo: 'docs' },
          { id: 6, repo: 'docs' },
          { id: 7, repo: 'web' },
        ],
        { isPublic: (name) => (name === 'docs' ? isPublic() : false) },
      );
      const seen = new Map<string, number>();
      const r = await look(d, { seen });
      expect(r).toEqual({
        found: [{ itemId: 7, takeOver: false, repo: 'web' }],
      });
      expect(tracker.items.forStart).toHaveBeenCalledTimes(1);
      // Asked once a look, however many items it has.
      expect(
        tracker.repos.isPublic.mock.calls.filter(([, name]) => name === 'docs'),
      ).toHaveLength(1);
      expect(seen.size).toBe(0);
      // A repository can become private.
      isPublic = () => false;
      expect(ids(await look(d, { seen }))).toEqual([5, 6, 7]);
    },
  );

  it.each<[string, () => boolean | null, string]>([
    [
      'public',
      () => true,
      'The project is public, so anyone could give this bot work. It does not run here.',
    ],
    [
      'of unknown visibility',
      () => null,
      'Shellie cannot tell whether the project is public, so this bot does not run here.',
    ],
    [
      'not found',
      missing,
      'Shellie cannot tell whether the project is public, so this bot does not run here.',
    ],
  ])(
    'on Azure DevOps its project decides, wherever the code is, and the look says why: %s',
    async (_name, project, note) => {
      const { d, tracker } = setup([{ id: 7 }], {
        workRepositories: elsewhere,
        isPublic: (name) => (name === PLACE ? project() : false),
      });
      expect(await look(d)).toEqual({ found: [], note });
      expect(tracker.repos.isPublic).toHaveBeenCalledWith(PLACE, PLACE);
      // It is said also when the project has no items for the bot, so none are asked for.
      expect(tracker.marks.taggedItems).not.toHaveBeenCalled();
    },
  );

  it('stops the look when the tracker does not answer', async () => {
    const error = new TrackerRateLimited('no requests left', 403);
    const { d } = setup([{ id: 7, repo: 'docs' }], {
      isPublic: (name) => {
        if (name === 'docs') throw error;
        return false;
      },
    });
    await expect(look(d)).rejects.toBe(error);
  });

  it.each<[string, () => boolean | null, string]>([
    [
      'public',
      () => true,
      'docs is public, so anyone could give this bot work. It does not run here.',
    ],
    [
      'unknown',
      () => null,
      'Shellie cannot tell whether docs is public, so this bot does not run here.',
    ],
    [
      'not found',
      missing,
      'Shellie cannot tell whether docs is public, so this bot does not run here.',
    ],
  ])('holds its run back too: %s', async (_name, docs, note) => {
    const { d } = setup([], {
      isPublic: (name) => (name === 'docs' ? docs() : false),
    });
    expect(await lookBlocked(d, { place: PLACE, repo: 'docs' })).toBe(note);
    expect(await lookBlocked(d)).toBeNull();
  });
});

describe('an item a practising bot already practised on', () => {
  it('is left as a new one, and taken for its answer', async () => {
    const o = {
      bot: { ...BOT, shadow: true },
      postedHere: new Set(['7']),
      skipNew: ['7'],
    };
    // Try again took `-asked` off.
    const again = setup([{ id: 7 }, { id: 8 }]);
    expect(ids(await look(again.d, o))).toEqual([8]);
    const stale = setup([{ id: 7, tags: [...READY, 'implementer-checking'] }]);
    expect(ids(await look(stale.d, o))).toEqual([]);
    const asked = setup([{ id: 7, tags: ASKED, comments: ANSWERED }]);
    expect((await look(asked.d, o)).found).toEqual([
      { itemId: 7, takeOver: false, live: true },
    ]);
  });
});

describe('a picked item that was asked about', () => {
  // Nothing an ordinary item would need: untriaged, large, someone else's and older than the bot.
  const picked: Fake = {
    id: 7,
    type: 'Feature',
    tags: ['size-l', 'risk-high', 'implementer-asked'],
    assignedTo: 'bo@example.com',
    createdDate: '2026-01-05T00:00:00Z',
    comments: ANSWERED,
  };
  const pickedHere = new Set(['7']);

  it('is taken once answered, on the computer that picked it', async () => {
    const { d } = setup([picked]);
    expect((await look(d, { pickedHere })).found).toEqual([
      { itemId: 7, takeOver: false },
    ]);
  });

  it('is left on a computer that did not pick it', async () => {
    const { d } = setup([picked]);
    expect((await look(d)).found).toEqual([]);
  });

  // Each has one thing against it: a new, ordinary bug otherwise.
  const bug: Fake = {
    ...picked,
    type: 'Bug',
    assignedTo: null,
    createdDate: '2026-12-07T00:00:00Z',
    tags: ASKED,
  };
  it.each<[string, Partial<Fake>]>([
    ['not triaged', { tags: ['size-s', 'risk-low', 'implementer-asked'] }],
    ['large', { tags: ['triaged', 'size-l', 'risk-low', 'implementer-asked'] }],
    ['older than the bot', { createdDate: picked.createdDate }],
  ])('keeps an ordinary bot from one %s', async (_name, fake) => {
    const { d } = setup([{ ...bug, ...fake }]);
    expect((await look(d)).found).toEqual([]);
    expect((await look(d, { pickedHere: new Set(['8']) })).found).toEqual([]);
  });

  it('is taken over when its second look went stale', async () => {
    const { d } = setup([
      { ...picked, tags: [...picked.tags!, 'implementer-checking'] },
    ]);
    expect((await look(d, { pickedHere })).found).toEqual([
      { itemId: 7, takeOver: true },
    ]);
  });

  it.each<[string, Partial<Fake>]>([
    ['closed', { closedDate: ago(5) }],
    ['started', { state: 'Doing' }],
    ['with an open pull request', { prs: [OPEN_PR] }],
    ['done with', { tags: [...picked.tags!, 'implementer-check-failed'] }],
    ['not answered', { comments: [comment(60, QUESTION)] }],
  ])('is still left when %s', async (_name, fake) => {
    const { d } = setup([{ ...picked, ...fake }]);
    expect((await look(d, { pickedHere })).found).toEqual([]);
  });

  it('runs for real from a practising bot only when its questions were posted', async () => {
    const { d } = setup([picked]);
    const bot = { ...BOT, shadow: true };
    expect((await look(d, { bot, pickedHere })).found).toEqual([]);
    expect(
      (await look(d, { bot, pickedHere, postedHere: pickedHere })).found,
    ).toEqual([{ itemId: 7, takeOver: false, live: true }]);
  });
});

describe('an item with a task here', () => {
  const hasTask = (repo: string | null, id: number) =>
    repo === null && id === 7;

  it('is left, picked or not, and read again later', async () => {
    const { d, tracker } = setup(
      [{ id: 7 }, { id: 8, tags: ASKED, comments: ANSWERED }],
      { hasTask: (_repo, id) => id > 0 },
    );
    const seen = new Map<string, number>();
    const pickedHere = new Set(['8']);
    expect((await look(d, { seen, pickedHere })).found).toEqual([]);
    expect(seen.size).toBe(0);
    expect(tracker.items.forStart).not.toHaveBeenCalled();
    for (const asked of [false, true])
      expect(
        await readTarget(d, { place: PLACE, itemId: 7, repo: null, asked }),
      ).toBeNull();
  });

  it('is named by its repository and number', async () => {
    const { d } = setup([{ id: 7 }, { id: 8 }], { hasTask });
    expect(ids(await look(d))).toEqual([8]);
  });
});

describe('the order and the reads of a look', () => {
  it('takes answered items, then bugs, then the rest, each oldest first', async () => {
    const { d } = setup([
      { id: 1, type: 'Task' },
      { id: 2 },
      { id: 3, tags: ASKED, comments: ANSWERED },
      { id: 4, type: 'Issue' },
      { id: 5 },
      { id: 6, tags: ASKED, comments: ANSWERED },
    ]);
    expect(ids(await look(d))).toEqual([3, 6, 2, 5, 1]);
  });

  it('stops reading at five', async () => {
    const { d, tracker } = setup([1, 2, 3, 4, 5, 6, 7].map((id) => ({ id })));
    expect(ids(await look(d))).toEqual([1, 2, 3, 4, 5]);
    expect(tracker.items.forStart).toHaveBeenCalledTimes(5);
    // The same for every item of a type.
    expect(tracker.items.typeStates).toHaveBeenCalledTimes(1);
    expect(tracker.items.pullRequests).toHaveBeenCalledTimes(5);
    expect(tracker.items.comments).not.toHaveBeenCalled();
  });

  it('practising with nothing posted from here: does not ask for questions at all', async () => {
    const { d, tracker } = setup([{ id: 1 }]);
    const bot = { ...BOT, shadow: true as const };
    const asks = () =>
      tracker.marks.taggedItems.mock.calls.filter(([, o]) =>
        o.all.includes('implementer-asked'),
      ).length;
    expect(ids(await look(d, { bot }))).toEqual([1]);
    expect(asks()).toBe(0);
    await look(d, { bot, postedHere: new Set(['9']) });
    expect(asks()).toBe(1);
  });

  it('reads nothing of items their tags already rule out', async () => {
    const { d, tracker } = setup([
      { id: 1, type: 'Feature' },
      { id: 2, tags: ['triaged', 'risk-low'] },
    ]);
    await look(d);
    expect(tracker.items.forStart).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<Fake>]>([
    ['a feature', { type: 'Feature' }],
    ['someone else’s item', { assignedTo: 'bo@example.com' }],
    ['an item in progress on Azure DevOps', { state: 'Doing' }],
    [
      'a question nobody answered',
      { tags: ASKED, comments: [comment(60, QUESTION)] },
    ],
  ])('does not read %s again until it changes', async (_name, fake) => {
    const { d, tracker, items } = setup([{ id: 7, ...fake }]);
    const seen = new Map<string, number>();
    await look(d, { seen });
    expect(seen).toEqual(new Map([['7', 1]]));
    const reads = () =>
      [
        tracker.items.forStart,
        tracker.items.pullRequests,
        tracker.items.comments,
      ].reduce((n, f) => n + f.mock.calls.length, 0);
    const first = reads();
    await look(d, { seen });
    expect(reads()).toBe(first);
    items[0].rev = 2;
    await look(d, { seen });
    // A feature is ruled out by what the list already says, so it costs no call either way.
    expect(seen).toEqual(new Map([['7', 2]]));
  });

  // Each of these can end without the item changing.
  it.each<[string, Partial<Fake>]>([
    ['an open pull request, which can close', { prs: [OPEN_PR] }],
    [
      'a claim, which goes stale',
      { tags: [...READY, 'implementer-checking'], changedDate: ago(1) },
    ],
    [
      'a reply still settling',
      {
        tags: ASKED,
        comments: [comment(60, QUESTION), comment(1, 'The second')],
      },
    ],
    [
      'a GitHub board status, which leaves the issue as it was',
      { repo: 'web', state: 'Doing' },
    ],
  ])('keeps reading %s', async (_name, fake) => {
    const { d } = setup([{ id: 7, ...fake }]);
    const seen = new Map<string, number>();
    await look(d, { seen });
    expect(seen.size).toBe(0);
  });

  // It may be mine: signing in by name gives the item no new revision.
  it('keeps reading an assigned item while nobody is signed in by name', async () => {
    const { d } = setup([{ id: 7, assignedTo: ME }], { me: null });
    const seen = new Map<string, number>();
    await look(d, { seen });
    expect(seen.size).toBe(0);
  });

  it('takes an item once its pull request closed, unchanged as it is', async () => {
    const { d, items } = setup([{ id: 7, prs: [OPEN_PR] }]);
    const seen = new Map<string, number>();
    expect(ids(await look(d, { seen }))).toEqual([]);
    items[0].prs = [{ merged: false, closedDate: ago(1) }];
    expect(ids(await look(d, { seen }))).toEqual([7]);
  });
});

describe('a practising bot', () => {
  const bot = { ...BOT, shadow: true };
  const fakes = [
    { id: 1 },
    { id: 2, tags: ASKED, comments: ANSWERED },
    { id: 3, tags: ASKED, comments: ANSWERED },
  ];

  it('takes new items, and answers only to questions posted from here', async () => {
    const { d } = setup(fakes);
    const seen = new Map<string, number>();
    const r = await look(d, { bot, seen, postedHere: new Set(['3']) });
    expect(r.found).toEqual([
      { itemId: 3, takeOver: false, live: true },
      { itemId: 1, takeOver: false },
    ]);
    // Posting from here is not a change of the item.
    expect(seen.size).toBe(0);
  });

  it('takes only the answers once it had its runs of the day, and reads nothing else', async () => {
    const { d, tracker } = setup([
      ...fakes,
      {
        id: 4,
        tags: [...READY, 'implementer-checking'],
        changedDate: ago(60),
      },
    ]);
    const r = await look(d, {
      bot,
      postedHere: new Set(['3']),
      onlyAnswers: true,
    });
    expect(r.found).toEqual([{ itemId: 3, takeOver: false, live: true }]);
    expect(tracker.items.forStart).toHaveBeenCalledTimes(1);
  });

  it('marks nothing live when the bot is real', async () => {
    const { d } = setup(fakes);
    const r = await look(d, { postedHere: new Set(['3']) });
    expect(r.found.some((f) => 'live' in f)).toBe(false);
    expect(ids(r)).toEqual([2, 3, 1]);
  });
});

describe('why the bot does not look', () => {
  const repo = (name: string, here = true) => ({
    name,
    here,
    place: PLACE,
    path: '/code',
  });
  const repos =
    (...list: ReturnType<typeof repo>[]) =>
    async () =>
      list;

  it.each<[string, Parameters<typeof setup>[1], string]>([
    ['no brain', { brain: false }, 'The project has no brain yet.'],
    [
      'a repository that is not here',
      { workRepositories: repos(repo('web'), repo('api', false)) },
      'api is not on this computer. Fetch it in the Project view.',
    ],
    [
      'two that are not here',
      { workRepositories: repos(repo('web', false), repo('api', false)) },
      'web, api are not on this computer. Fetch them in the Project view.',
    ],
    [
      'no work repository',
      { workRepositories: repos() },
      'The project has no repository to work in.',
    ],
    [
      'a public repository',
      {
        workRepositories: repos(repo('web'), repo('site')),
        isPublic: (name) => name === 'site',
      },
      'site is public, so anyone could give this bot work. It does not run here.',
    ],
    [
      'a repository nobody can say of',
      { isPublic: () => null },
      'Shellie cannot tell whether web is public, so this bot does not run here.',
    ],
    [
      'a repository the tracker does not find',
      {
        isPublic: () => {
          throw new TrackerError('not-found', 'No such repository', 404);
        },
      },
      'Shellie cannot tell whether web is public, so this bot does not run here.',
    ],
  ])('%s', async (_name, over, note) => {
    const { d, tracker } = setup([{ id: 7 }], over);
    expect(await lookBlocked(d)).toBe(note);
    expect(await look(d)).toEqual({ found: [], note });
    expect(tracker.marks.taggedItems).not.toHaveBeenCalled();
    expect(tracker.marks.staleBotClaims).not.toHaveBeenCalled();
  });

  it('nothing stands in the way of a private project', async () => {
    const { d } = setup([]);
    expect(await lookBlocked(d)).toBeNull();
  });

  it.each([
    new TrackerError('unreachable', 'offline'),
    new TrackerError('unauthorized', 'signed out', 401),
    new TrackerError('http', 'broken', 500),
    new TrackerRateLimited('no requests left', 403),
  ])('a visibility that cannot be read fails the look: %s', async (error) => {
    const { d, tracker } = setup([{ id: 7 }]);
    tracker.repos.isPublic.mockRejectedValue(error);
    await expect(look(d)).rejects.toBe(error);
    expect(tracker.marks.taggedItems).not.toHaveBeenCalled();
  });
});

it('sees a change of a field the team made itself, not of one that moves with every write', () => {
  const content = (name: string, value: string) =>
    contentOf({
      title: 'A',
      headline: [],
      texts: [],
      other: [{ name, value }],
    });
  expect(content('Custom.BlockedReason', 'a')).not.toBe(
    content('Custom.BlockedReason', 'b'),
  );
  expect(content('System.Reason', 'a')).toBe(content('System.Reason', 'b'));
});
