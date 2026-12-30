import { describe, expect, it } from 'vitest';
import {
  BOT_USED_UP,
  COMPUTER_USED_UP,
  roomLeft,
  dayRoom,
  withCeiling,
  type Room,
} from './ceiling';
import { BotCallFailed, BotLimitReached } from './opencodeBot';

const day = (tokens: number, eur: number | null = 0) => ({
  day: '2026-12-05',
  tokens,
  eur,
});

describe('what a run that starts now may still use', () => {
  it('what is left of the day, in the limit’s own unit; nothing to hold to without a limit', () => {
    expect(roomLeft({ kind: 'tokens', perDay: 500 }, day(120))).toEqual({
      kind: 'tokens',
      left: 380,
    });
    expect(roomLeft({ kind: 'tokens', perDay: 500 }, day(900))).toEqual({
      kind: 'tokens',
      left: 0,
    });
    expect(roomLeft({ kind: 'eur', perDay: 2 }, day(0, 0.5))).toEqual({
      kind: 'eur',
      left: 1.5,
    });
    // Euros nobody can count: a euro limit leaves no room.
    expect(roomLeft({ kind: 'eur', perDay: 2 }, day(0, null))).toEqual({
      kind: 'eur',
      left: 0,
    });
    expect(roomLeft({ kind: 'none' }, day(1e9))).toBeNull();
  });
});

describe('a run held to what is left of the day', () => {
  const live = () => new AbortController().signal;
  /** A run that goes on until it is told to stop. */
  const endless = (signal: AbortSignal) =>
    new Promise<string>((_resolve, reject) => {
      signal.addEventListener('abort', () =>
        reject(new BotCallFailed('stopped')),
      );
    });

  it('does not start when nothing is left', async () => {
    let started = false;
    await expect(
      withCeiling({
        room: { kind: 'tokens', left: 0 },
        signal: live(),
        used: () => ({ tokens: 0, eur: 0 }),
        run: async () => {
          started = true;
        },
      }),
    ).rejects.toEqual(
      new BotLimitReached('Today’s limit is used up', 'nothing'),
    );
    expect(started).toBe(false);
  });

  it('is stopped when it passes what was left, and says so', async () => {
    let used = 0;
    const going = withCeiling({
      room: { kind: 'tokens', left: 300_000 },
      signal: live(),
      used: () => ({ tokens: (used += 200_000), eur: null }),
      everyMs: 5,
      run: endless,
    });
    await expect(going).rejects.toEqual(
      new BotLimitReached(
        'Stopped at today’s limit: 300 000 tokens were left for this run',
      ),
    );
  });

  it('a euro limit stops on euros, and cannot judge a use without a price', async () => {
    let eur: number | null = null;
    const going = withCeiling({
      room: { kind: 'eur', left: 0.5 },
      signal: live(),
      used: () => ({ tokens: 9e9, eur }),
      everyMs: 5,
      run: endless,
    });
    await new Promise((r) => setTimeout(r, 30));
    eur = 0.6;
    await expect(going).rejects.toEqual(
      new BotLimitReached(
        'Stopped at today’s limit: €0.50 was left for this run',
      ),
    );
  });

  it('a run under its room ends as it ends, and a stop by the person stays a stop', async () => {
    expect(
      await withCeiling({
        room: { kind: 'tokens', left: 10 },
        signal: live(),
        used: () => ({ tokens: 1, eur: 0 }),
        everyMs: 5,
        run: async () => 'done',
      }),
    ).toBe('done');
    const person = new AbortController();
    const going = withCeiling({
      room: { kind: 'tokens', left: 10 },
      signal: person.signal,
      used: () => ({ tokens: 1, eur: 0 }),
      everyMs: 5,
      run: endless,
    });
    person.abort();
    await expect(going).rejects.toEqual(new BotCallFailed('stopped'));
    // No limit: nothing is watched.
    expect(
      await withCeiling({
        room: null,
        signal: live(),
        used: () => {
          throw new Error('not asked');
        },
        run: async () => 'free',
      }),
    ).toBe('free');
  });

  it('a use that takes long to read is waited for, not asked for again beside it', async () => {
    let asked = 0;
    let answer!: (used: { tokens: number; eur: number }) => void;
    const run = withCeiling({
      room: { kind: 'tokens', left: 100 },
      signal: live(),
      everyMs: 5,
      used: () => {
        asked++;
        return new Promise((resolve) => (answer = resolve));
      },
      run: endless,
    });
    run.catch(() => undefined);
    await new Promise((done) => setTimeout(done, 50));
    expect(asked).toBe(1);
    answer({ tokens: 100, eur: 0 });
    await expect(run).rejects.toBeInstanceOf(BotLimitReached);
    expect(asked).toBe(1);
  });

  it('goes on after a use that could not be read, and looks again', async () => {
    let asked = 0;
    const run = withCeiling({
      room: { kind: 'tokens', left: 100 },
      signal: live(),
      everyMs: 5,
      used: () =>
        ++asked < 3
          ? Promise.reject(new Error('database is locked'))
          : Promise.resolve({ tokens: 100, eur: 0 }),
      run: endless,
    });
    await expect(run).rejects.toBeInstanceOf(BotLimitReached);
    expect(asked).toBe(3);
  });

  it('this computer’s limit for all projects: no start when it is used, and a stop that names it', async () => {
    let started = false;
    await expect(
      withCeiling({
        room: { kind: 'tokens', left: 400_000 },
        computer: { kind: 'tokens', left: 0 },
        signal: live(),
        used: () => ({ tokens: 0, eur: 0 }),
        run: async () => {
          started = true;
        },
      }),
    ).rejects.toEqual(new BotLimitReached(COMPUTER_USED_UP, 'nothing'));
    expect(started).toBe(false);
    // Nearer than the project's own: the run stops there, and says which limit it was.
    let used = 0;
    await expect(
      withCeiling({
        room: { kind: 'eur', left: 5 },
        computer: { kind: 'tokens', left: 150_000 },
        signal: live(),
        used: () => ({ tokens: (used += 100_000), eur: 0.01 }),
        everyMs: 5,
        run: endless,
      }),
    ).rejects.toEqual(
      new BotLimitReached(
        'Stopped at this computer’s daily limit for all projects: 150 000 tokens were left for this run',
      ),
    );
    // A project without a limit is still held to the computer's.
    expect(
      await withCeiling({
        room: null,
        computer: { kind: 'tokens', left: 10 },
        signal: live(),
        used: () => ({ tokens: 1, eur: 0 }),
        everyMs: 5,
        run: async () => 'held',
      }),
    ).toBe('held');
  });

  it('a bot’s own limit: no start when it is used up, and a stop that names it', async () => {
    let started = false;
    await expect(
      withCeiling({
        room: { kind: 'tokens', left: 400_000 },
        computer: { kind: 'tokens', left: 900_000 },
        bot: { kind: 'tokens', left: 0 },
        signal: live(),
        used: () => ({ tokens: 0, eur: 0 }),
        run: async () => {
          started = true;
        },
      }),
    ).rejects.toEqual(new BotLimitReached(BOT_USED_UP, 'nothing'));
    expect(started).toBe(false);
    // Without any other limit it still holds.
    let used = 0;
    await expect(
      withCeiling({
        room: null,
        bot: { kind: 'tokens', left: 150_000 },
        signal: live(),
        used: () => ({ tokens: (used += 100_000), eur: 0 }),
        everyMs: 5,
        run: endless,
      }),
    ).rejects.toEqual(
      new BotLimitReached(
        'Stopped at this bot’s daily limit: 150 000 tokens were left for this run',
      ),
    );
  });

  const tokens = (left: number): Room => ({ kind: 'tokens', left });
  it.each([
    ['project', { room: tokens(100), computer: tokens(300), bot: tokens(200) }],
    [
      'computer',
      { room: tokens(300), computer: tokens(100), bot: tokens(200) },
    ],
    ['bot', { room: tokens(300), computer: tokens(200), bot: tokens(100) }],
    // In euros the project's cannot be compared by its number: the one passed by the most came first.
    [
      'bot',
      {
        room: { kind: 'eur', left: 4 } as Room,
        computer: tokens(200),
        bot: tokens(100),
      },
    ],
    [
      'project',
      {
        room: { kind: 'eur', left: 0.5 } as Room,
        computer: tokens(400),
        bot: tokens(300),
      },
    ],
  ])(
    'a use that passes all three at one look is stopped at the least: the %s’s',
    async (which, rooms) => {
      const said = {
        project: /^Stopped at today’s limit: /,
        computer: /^Stopped at this computer’s daily limit for all projects: /,
        bot: /^Stopped at this bot’s daily limit: /,
      }[which] as RegExp;
      const going = withCeiling({
        ...rooms,
        signal: live(),
        used: () => ({ tokens: 1000, eur: 5 }),
        everyMs: 5,
        run: endless,
      });
      await expect(going).rejects.toBeInstanceOf(BotLimitReached);
      await expect(going).rejects.toThrow(said);
    },
  );
});

describe('whether a run had a whole day’s limit', () => {
  it('the room says when nothing was used yet', () => {
    const limit = { kind: 'tokens', perDay: 500 } as const;
    expect(roomLeft(limit, day(0))?.whole).toBe(true);
    expect(roomLeft(limit, day(1))?.whole).toBeUndefined();
    expect(roomLeft({ kind: 'eur', perDay: 2 }, day(0, 0))?.whole).toBe(true);
    expect(roomLeft({ kind: 'eur', perDay: 2 }, day(5, null))?.whole).toBe(
      undefined,
    );
    expect(
      dayRoom({ kind: 'tokens', perDay: 500 }, { tokens: 0, eur: 0 }),
    ).toEqual({
      kind: 'tokens',
      left: 500,
      whole: true,
    });
  });
  it.each([
    [
      'whole',
      dayRoom({ kind: 'tokens', perDay: 100 }, { tokens: 0, eur: 0 }),
      dayRoom({ kind: 'tokens', perDay: 1000 }, { tokens: 500, eur: 0 }),
    ],
    [
      'rest',
      dayRoom({ kind: 'tokens', perDay: 1000 }, { tokens: 900, eur: 0 }),
      dayRoom({ kind: 'tokens', perDay: 500 }, { tokens: 0, eur: 0 }),
    ],
  ] as const)(
    'the limit that stopped it decides: %s',
    async (had, room, bot) => {
      await expect(
        withCeiling({
          room,
          bot,
          signal: new AbortController().signal,
          used: () => ({ tokens: 200, eur: 0 }),
          everyMs: 5,
          run: (signal) =>
            new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () =>
                reject(new BotCallFailed('stopped')),
              );
            }),
        }),
      ).rejects.toMatchObject({ had });
    },
  );
});
