import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BotPage } from '../../../shared/bots';
import { BotStore } from '../BotStore';
import { BotCallFailed, BotLimitReached, BotUsedUp } from '../opencodeBot';
import { TrackerError, TrackerRateLimited } from '../../trackers/TrackerError';
import {
  failure,
  ItemFailure,
  postTried,
  runBot,
  setupReason,
  STOPPED,
  TargetGone,
  TOO_BIG,
  tryBot,
  WRONG_MODEL,
  type BotJob,
  type BotPath,
  type RunDeps,
} from './driver';
import { withCeiling } from '../ceiling';
import type { Held, Lock } from './lock';

/** A target as small as one can be: a note on a board. */
type Note = { id: number; title: string };

let data: string;
let store: BotStore;
let steps: string[];
let stop: AbortController;
/** What the fake agent writes as its report; a function runs instead (to throw, to stop). */
let agent: unknown;
let others: string[];

const bot: BotPage = {
  id: 'toy',
  name: 'Toy',
  kind: 'custom',
  since: '2026-12-01T00:00:00.000Z',
  job: 'Say something about the note.',
} as BotPage;

const deps = (): RunDeps => {
  let n = 0;
  return {
    store,
    call: async (o) => {
      steps.push('call');
      if (typeof agent === 'function')
        await (agent as (out: string) => unknown)(o.out);
      else if (agent !== undefined)
        fs.writeFileSync(
          path.join(o.out, 'report.json'),
          JSON.stringify(agent),
        );
      return { sessionId: 'ses-1', others };
    },
    usage: () => ({ tokens: 10, eur: 0.01 }),
    wait: async () => undefined,
    random: () => 0,
    now: () => Date.parse('2026-12-07T10:00:00Z') + (n += 1000),
    newId: () => `run-${(n += 1)}`,
  };
};

const job = (over: Partial<BotJob> = {}): BotJob => ({
  project: 'c1',
  place: 'Shellie',
  bot,
  itemId: 7,
  repo: null,
  model: 'claude-code:haiku',
  signal: stop.signal,
  ...over,
});

/** A lock that writes nothing and says what it was asked. */
const lock = (over: { lost?: boolean } = {}): Lock<Note> => ({
  jitterMs: 1000,
  claim: async (n, o) => {
    steps.push(`claim${o.posting ? ' to post' : ''}`);
    if (over.lost) return null;
    const held: Held = {
      record: { claimRev: n.id },
      done: async () => {
        steps.push('done');
      },
      release: async (wrote) => {
        steps.push(`release${wrote ? ' after a write' : ''}`);
      },
      failed: async (count) => {
        steps.push(`failed ${count}`);
      },
    };
    return held;
  },
});

type Made = { says: string; notes: string[] };
const toy = (
  over: Partial<BotPath<Note, { work: string; out: string }, Made>> = {},
): BotPath<Note, { work: string; out: string }, Made> => ({
  find: async (at) => {
    steps.push('find');
    return at.itemId === 7 ? { id: 7, title: 'The note' } : null;
  },
  gone: 'The note is gone',
  lock: lock(),
  about: (n) => ({ title: n.title }),
  prepare: async () => {
    steps.push(`prepare (run ${store.runs('c1')[0]?.outcome})`);
    const out = path.join(data, 'out');
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    return { folder: { work: data, out } };
  },
  prompt: () => 'Say it.',
  decide: async (report) => {
    steps.push('decide');
    const says = (report as { says?: unknown } | null)?.says;
    if (typeof says !== 'string')
      throw new ItemFailure('The bot handed back no report');
    return { says, notes: [] };
  },
  record: (m) => ({ comment: m.says }),
  post: async (_n, m, wrote) => {
    steps.push(`post ${m.says}`);
    wrote();
    return {};
  },
  tried: {
    made: (run) =>
      run.comment === null ? null : { says: run.comment, notes: [] },
    lost: async () => 'Someone else has it',
  },
  ...over,
});

beforeEach(async () => {
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-driver-')),
  );
  store = new BotStore(data);
  await store.load();
  steps = [];
  stop = new AbortController();
  agent = { says: 'Hello' };
  others = [];
});
afterEach(() => {
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 });
});

describe('a run, in the one order', () => {
  it('finds, claims, records, prepares, calls, decides, posts, finishes', async () => {
    const r = await runBot(deps(), toy(), job());
    expect(r).toEqual({ outcome: 'posted', runId: 'run-1' });
    expect(steps).toEqual([
      'find',
      'claim',
      'prepare (run running)',
      'call',
      'decide',
      'post Hello',
      'done',
    ]);
    expect(store.run('c1', 'run-1')).toMatchObject({
      outcome: 'posted',
      posted: true,
      comment: 'Hello',
      claimRev: 7,
      sessionId: 'ses-1',
      tokens: 10,
      itemTitle: 'The note',
    });
    expect(store.run('c1', 'run-1')?.unbilledUntilPosted).toBeUndefined();
  });

  it('another computer first: nothing is run or kept', async () => {
    const r = await runBot(deps(), toy({ lock: lock({ lost: true }) }), job());
    expect(r).toEqual({ outcome: 'lost-claim', runId: null });
    expect(steps).toEqual(['find', 'claim']);
    expect(store.runs('c1')).toEqual([]);
  });

  it('a target that is gone, or not due, is not claimed', async () => {
    expect(await runBot(deps(), toy(), job({ itemId: 8 }))).toEqual({
      outcome: 'lost-claim',
      runId: null,
    });
    expect(
      await runBot(deps(), toy({ due: () => false }), job()),
    ).toMatchObject({ outcome: 'lost-claim' });
    expect(steps).toEqual(['find', 'find']);
  });

  it('stopped before the claim: nothing is claimed', async () => {
    stop.abort();
    expect(await runBot(deps(), toy(), job())).toEqual({
      outcome: 'stopped',
      runId: null,
    });
    expect(steps).toEqual([]);
  });

  it('a result already there is finished without the agent', async () => {
    const r = await runBot(
      deps(),
      toy({ already: async () => ({ comment: 'Was there' }) }),
      job(),
    );
    expect(r.outcome).toBe('posted');
    expect(steps).toEqual(['find', 'claim', 'done']);
    expect(store.run('c1', r.runId!)?.comment).toBe('Was there');
  });
});

describe('a second read', () => {
  /** What each call was given, and what the fake agent does in it: writes, says, fails. */
  let calls: Parameters<RunDeps['call']>[0][];
  type Does = {
    writes?: unknown;
    says?: unknown;
    others?: string[];
    session?: string | null;
    after?: () => void;
  };
  const twice = (...does: Does[]): RunDeps => {
    calls = [];
    return {
      ...deps(),
      call: async (o) => {
        const a = does[calls.length];
        calls.push(o);
        steps.push('call');
        if (a.writes !== undefined)
          fs.writeFileSync(
            path.join(o.out, 'report.json'),
            JSON.stringify(a.writes),
          );
        if (a.says !== undefined)
          o.onLine?.(
            JSON.stringify({
              type: 'text',
              part: { text: JSON.stringify(a.says) },
            }),
          );
        a.after?.();
        return {
          sessionId:
            a.session === undefined ? `ses-${calls.length}` : a.session,
          others: a.others ?? [],
        };
      },
    };
  };
  const secondRead = (
    over: Partial<Parameters<typeof toy>[0]> = {},
    prompt: (m: Made) => string | null = (m) => `Is "${m.says}" right?`,
  ) =>
    toy({
      isReport: (r) => 'says' in r,
      second: {
        prompt,
        decide: (report, made) => {
          const says = (report as { says?: unknown } | null)?.says;
          if (typeof says !== 'string')
            throw new ItemFailure('The second read handed back no report');
          return { says: `${made.says}, ${says}`, notes: made.notes };
        },
      },
      ...over,
    });

  it('goes on from the first, and the run keeps both sessions', async () => {
    const d = twice({ writes: { says: 'One' } }, { writes: { says: 'two' } });
    const r = await runBot(d, secondRead({ timeoutMs: 1234 }), job());
    expect(r.outcome).toBe('posted');
    expect(calls.map((c) => [c.prompt, c.goesOn, c.timeoutMs])).toEqual([
      ['Say it.', undefined, 1234],
      ['Is "One" right?', true, 1234],
    ]);
    expect(steps).toContain('post One, two');
    expect(store.run('c1', r.runId!)).toMatchObject({
      sessionId: 'ses-1',
      sessions: ['ses-1', 'ses-2'],
      comment: 'One, two',
      notes: [],
    });
    expect(store.bySession('ses-2')?.run.id).toBe(r.runId);
  });

  it('is not made when the path has nothing to ask, and the run is recorded as any', async () => {
    const d = twice({ writes: { says: 'One' } });
    const r = await runBot(
      d,
      secondRead({}, () => null),
      job(),
    );
    expect(calls).toHaveLength(1);
    expect(store.run('c1', r.runId!)).toMatchObject({
      outcome: 'posted',
      comment: 'One',
      sessionId: 'ses-1',
    });
    expect(store.run('c1', r.runId!)).not.toHaveProperty('sessions');
  });

  it('without one a call has ten minutes and its log begins anew', async () => {
    await runBot(twice({ writes: { says: 'One' } }), toy(), job());
    expect(calls[0].timeoutMs).toBe(10 * 60_000);
    expect(calls[0]).not.toHaveProperty('goesOn');
  });

  it.each<[string, Does]>([
    ['wrote', { writes: { says: 'One' } }],
    ['said', { says: { says: 'One' } }],
  ])(
    'that hands back nothing fails the target, whatever the first %s',
    async (_how, first) => {
      const r = await runBot(twice(first, {}), secondRead(), job());
      expect(r).toMatchObject({
        outcome: 'failed',
        kind: 'item',
        reason: 'The second read handed back no report',
      });
      expect(calls).toHaveLength(2);
      expect(steps).not.toContain('post One');
      expect(store.itemFailures('c1', 7)?.count).toBe(1);
      expect(store.run('c1', r.runId!)?.sessions).toEqual(['ses-1', 'ses-2']);
    },
  );

  it('may be only said too, and the run notes that once', async () => {
    const d = twice({ says: { says: 'One' } }, { says: { says: 'two' } });
    const r = await runBot(d, secondRead(), job());
    expect(store.run('c1', r.runId!)).toMatchObject({
      comment: 'One, two',
      notes: ['The bot said its report instead of writing the file'],
    });
  });

  it('by another model is the agent’s failure', async () => {
    const d = twice(
      { writes: { says: 'One' } },
      { writes: { says: 'two' }, others: ['opencode/other'] },
    );
    expect(await runBot(d, secondRead(), job())).toMatchObject({
      outcome: 'failed',
      kind: 'agent',
      reason: WRONG_MODEL,
    });
    expect(store.itemFailures('c1', 7)).toBeNull();
  });

  it('is not begun when the run was stopped after the first, a try neither', async () => {
    const first = {
      writes: { says: 'One' },
      after: () => stop.abort(),
    };
    expect(await runBot(twice(first), secondRead(), job())).toMatchObject({
      outcome: 'stopped',
    });
    expect(calls).toHaveLength(1);
    expect(steps.at(-1)).toBe('release');
    stop = new AbortController();
    expect(await tryBot(twice(first), secondRead(), job())).toMatchObject({
      outcome: 'stopped',
    });
    expect(calls).toHaveLength(1);
  });

  it('a session the agent did not name is left out', async () => {
    const d = twice(
      { writes: { says: 'One' }, session: null },
      { writes: { says: 'two' } },
    );
    const r = await runBot(d, secondRead(), job());
    expect(store.run('c1', r.runId!)).toMatchObject({
      sessionId: null,
      sessions: ['ses-2'],
    });
  });

  it('with no room left counts as a run a limit stopped: twice, and the target is too big', async () => {
    const full = () =>
      twice(
        { writes: { says: 'One' } },
        {
          after: () => {
            throw new BotLimitReached('Used up', 'nothing');
          },
        },
      );
    expect(await runBot(full(), secondRead(), job())).toMatchObject({
      kind: 'limit',
      reason: 'Used up',
    });
    expect(
      await runBot({ ...full(), newId: () => 'later' }, secondRead(), job()),
    ).toMatchObject({ kind: 'item', reason: `Used up. ${TOO_BIG}` });
  });
});

describe('one rule when it goes wrong', () => {
  it('stopped during the agent: the claim is given back, nothing posted', async () => {
    agent = () => {
      stop.abort();
      throw new BotCallFailed('stopped');
    };
    const r = await runBot(deps(), toy(), job());
    expect(r).toEqual({ outcome: 'stopped', runId: 'run-1' });
    expect(steps.slice(-1)).toEqual(['release']);
    expect(store.run('c1', 'run-1')).toMatchObject({
      outcome: 'stopped',
      reason: STOPPED,
    });
  });

  it('stopped between the agent and the post: nothing is posted', async () => {
    agent = (out: string) => {
      fs.writeFileSync(path.join(out, 'report.json'), '{"says":"Late"}');
      stop.abort();
    };
    const r = await runBot(deps(), toy(), job());
    expect(r.outcome).toBe('stopped');
    expect(steps).toContain('decide');
    expect(steps).not.toContain('post Late');
    expect(steps.slice(-1)).toEqual(['release']);
  });

  it('a session the agent named is kept though the call fails: its cost is that run’s', async () => {
    const d = deps();
    d.call = async (o) => {
      o.onSession?.('ses-early');
      throw new BotCallFailed('stopped');
    };
    await runBot(d, toy(), job());
    expect(store.run('c1', 'run-1')).toMatchObject({
      outcome: 'stopped',
      sessionId: 'ses-early',
    });
  });

  it('an agent that is used up gives the claim back, as a failure of its own kind', async () => {
    agent = () => {
      throw new BotUsedUp('Codex stopped: Your workspace is out of credits.');
    };
    expect(await runBot(deps(), toy(), job())).toMatchObject({
      outcome: 'failed',
      kind: 'used-up',
      reason: 'Codex stopped: Your workspace is out of credits.',
    });
    expect(steps.slice(-1)).toEqual(['release']);
    expect(store.itemFailures('c1', 7)).toBeNull();
  });

  it('this computer’s failure gives the claim back and counts nothing against the target', async () => {
    agent = () => {
      throw new BotCallFailed('OpenCode is not installed');
    };
    expect(await runBot(deps(), toy(), job())).toMatchObject({
      outcome: 'failed',
      kind: 'agent',
      reason: 'OpenCode is not installed',
    });
    expect(steps.slice(-1)).toEqual(['release']);
    expect(store.itemFailures('c1', 7)).toBeNull();
  });

  it('a target that is gone by the time of the post is nobody’s failure', async () => {
    const gone = toy({
      post: async () => {
        throw new TargetGone('Somebody closed the note');
      },
    });
    expect(await runBot(deps(), gone, job())).toEqual({
      outcome: 'lost-claim',
      runId: 'run-1',
    });
    expect(steps.at(-1)).toBe('release');
    expect(store.run('c1', 'run-1')).toMatchObject({
      outcome: 'lost-claim',
      reason: 'Somebody closed the note',
      posted: false,
      tokens: 10,
    });
    expect(store.itemFailures('c1', 7)).toBeNull();
  });

  it('any tracker’s sign-in or network failing is a setup failure', () => {
    expect(
      setupReason(new TrackerError('unauthorized', 'GitHub refused the token')),
    ).toBe('GitHub refused the token');
    expect(setupReason(new TrackerError('unreachable', 'No network'))).toBe(
      'No network',
    );
    expect(setupReason(new TrackerError('not-found', 'Gone'))).toBeNull();
  });

  it('a tracker’s request limit is the setup’s, and the target is not charged; another http error is', async () => {
    const limit = "GitHub's request limit is reached. Try again at 10:30.";
    expect(setupReason(new TrackerRateLimited(limit, 429))).toBe(limit);
    expect(setupReason(new TrackerError('http', 'Server error', 500))).toBe(
      null,
    );
    const limited = toy({
      prepare: async () => {
        throw new TrackerRateLimited(limit, 403);
      },
    });
    expect(await runBot(deps(), limited, job())).toMatchObject({
      outcome: 'failed',
      kind: 'setup',
      reason: limit,
    });
    expect(store.itemFailures('c1', 7)).toBeNull();
    expect(steps.slice(-1)).toEqual(['release']);
  });

  it('a target in a repository is recorded with it, and its failures are kept under its own key', async () => {
    agent = { nothing: 'useful' };
    await runBot(deps(), toy(), job({ repo: 'web' }));
    expect(store.runs('c1')[0]).toMatchObject({ itemId: 7, repo: 'web' });
    expect(store.itemFailures('c1', { repo: 'web', itemId: 7 })?.count).toBe(1);
    expect(store.itemFailures('c1', 7)).toBeNull();
    await runBot(deps(), toy(), job());
    expect(store.runs('c1')[0]).not.toHaveProperty('repo');
  });

  it('another model answering is the agent’s failure', async () => {
    others = ['opencode/other'];
    expect(await runBot(deps(), toy(), job())).toMatchObject({
      outcome: 'failed',
      kind: 'agent',
      reason: WRONG_MODEL,
    });
    expect(steps.slice(-1)).toEqual(['release']);
    expect(store.itemFailures('c1', 7)).toBeNull();
  });

  it('the agent’s sign-in failing is the agent’s; running out of time is the target’s', async () => {
    agent = () => {
      throw new BotCallFailed('Claude Code is not signed in');
    };
    expect(await runBot(deps(), toy(), job())).toMatchObject({
      outcome: 'failed',
      kind: 'agent',
      reason: 'Claude Code is not signed in',
    });
    expect(await tryBot(deps(), toy(), job({ shadow: true }))).toMatchObject({
      outcome: 'failed',
      kind: 'agent',
    });
    expect(store.itemFailures('c1', 7)).toBeNull();
    agent = () => {
      throw new BotCallFailed('timed out after 10 minutes');
    };
    expect(await runBot(deps(), toy(), job())).toMatchObject({
      outcome: 'failed',
      kind: 'item',
    });
    expect(store.itemFailures('c1', 7)?.count).toBe(1);
  });

  it.each([
    ['before it starts', 0, 'Today’s limit is used up'],
    [
      'while it goes',
      5,
      'Stopped at today’s limit: 5 tokens were left for this run',
    ],
  ])(
    'the day’s limit, %s, is no failure of the target or the agent',
    async (_when, left, reason) => {
      const d = deps();
      const r = await runBot(
        {
          ...d,
          call: (o) =>
            withCeiling({
              room: { kind: 'tokens', left },
              signal: o.signal,
              used: () => ({ tokens: 10, eur: 0 }),
              everyMs: 5,
              run: (signal) =>
                new Promise((_resolve, reject) => {
                  signal.addEventListener('abort', () =>
                    reject(new BotCallFailed('stopped')),
                  );
                }),
            }),
        },
        toy(),
        job(),
      );
      expect(r).toEqual({
        outcome: 'failed',
        kind: 'limit',
        reason,
        runId: 'run-1',
      });
      expect(steps.slice(-1)).toEqual(['release']);
      expect(store.itemFailures('c1', 7)).toBeNull();
    },
  );

  it('the tracker refusing the sign-in is the setup’s: thrown before the claim, and during the post', async () => {
    const refused = new TrackerError('unauthorized', 'The token was refused');
    const unfound = toy({
      find: async () => {
        throw refused;
      },
    });
    // Before there is a run to end, the scheduler gets the error itself, and counts it as the setup's.
    await expect(runBot(deps(), unfound, job())).rejects.toBe(refused);
    expect(steps).toEqual([]);
    expect(store.runs('c1')).toEqual([]);
    const unposted = toy({
      post: async () => {
        throw refused;
      },
    });
    expect(await runBot(deps(), unposted, job())).toMatchObject({
      outcome: 'failed',
      kind: 'setup',
      reason: 'The token was refused',
    });
    expect(steps.slice(-1)).toEqual(['release']);
    expect(store.itemFailures('c1', 7)).toBeNull();
  });

  it('a run a limit stopped says so on its record, a real one and a shadow one; no other failure does', async () => {
    agent = () => {
      throw new BotLimitReached('Today’s limit is used up');
    };
    const real = await runBot(deps(), toy(), job());
    expect(store.run('c1', real.runId!)).toMatchObject({
      outcome: 'failed',
      limited: true,
    });
    await tryBot(deps(), toy(), job({ shadow: true }));
    expect(store.runs('c1')[0]).toMatchObject({ shadow: true, limited: true });
    agent = {};
    await tryBot(deps(), toy(), job({ shadow: true }));
    expect(store.runs('c1')[0].limited).toBeUndefined();
  });

  it('a stop by the person comes before the limit', () => {
    stop.abort();
    expect(
      failure(
        stop.signal,
        new BotLimitReached('Today’s limit is used up'),
        false,
      ),
    ).toEqual({ outcome: 'stopped', reason: STOPPED });
  });

  it('the target’s own failure is counted here and handed to the lock; a run that posts forgets it', async () => {
    agent = { nothing: 'useful' };
    for (let i = 0; i < 2; i += 1)
      expect(await runBot(deps(), toy(), job())).toMatchObject({
        outcome: 'failed',
        kind: 'item',
        reason: 'The bot handed back no report',
      });
    expect(steps.filter((s) => s.startsWith('failed'))).toEqual([
      'failed 1',
      'failed 2',
    ]);
    expect(store.skippedItems('c1', 60 * 60_000)).toEqual(['7']);
    agent = { says: 'Now it works' };
    expect((await runBot(deps(), toy(), job())).outcome).toBe('posted');
    expect(store.itemFailures('c1', 7)).toBeNull();
  });

  it('after the bot wrote, any failure is the setup’s and the claim always comes off, stopped or not', async () => {
    const path = toy({
      post: async (_n, _m, wrote) => {
        wrote();
        stop.abort();
        throw new ItemFailure('The tags could not be written');
      },
    });
    expect(await runBot(deps(), path, job())).toMatchObject({
      outcome: 'failed',
      kind: 'setup',
      reason: 'The tags could not be written',
    });
    expect(steps.slice(-1)).toEqual(['release after a write']);
    expect(store.itemFailures('c1', 7)).toBeNull();
  });

  it('a failing done mark after the post is the setup’s, with the claim given back', async () => {
    const path = toy({
      lock: {
        jitterMs: 0,
        claim: async () => ({
          done: async () => {
            throw new Error('The mark was refused');
          },
          release: async (wrote) => {
            steps.push(`release${wrote ? ' after a write' : ''}`);
          },
          failed: async () => undefined,
        }),
      },
      post: async () => ({}),
    });
    expect(await runBot(deps(), path, job())).toMatchObject({
      outcome: 'failed',
      kind: 'setup',
    });
    expect(steps.slice(-1)).toEqual(['release after a write']);
  });
});

describe('a try, and posting it', () => {
  it('a try claims nothing and posts nothing; its failure has no kind', async () => {
    const r = await tryBot(deps(), toy(), job());
    expect(r).toEqual({ outcome: 'tried', runId: 'run-1' });
    expect(steps).toEqual(['find', 'prepare (run running)', 'call', 'decide']);
    expect(store.run('c1', r.runId!)).toMatchObject({
      outcome: 'tried',
      comment: 'Hello',
    });
    agent = {};
    expect(await tryBot(deps(), toy(), job())).toEqual({
      outcome: 'failed',
      reason: 'The bot handed back no report',
      runId: 'run-1',
    });
    // Its record says it was a try: a failure alone would not.
    expect(store.runs('c1')[0]).toMatchObject({
      outcome: 'failed',
      try: true,
      unbilledUntilPosted: true,
    });
    expect(await tryBot(deps(), toy(), job({ itemId: 8 }))).toEqual({
      outcome: 'failed',
      reason: 'The note is gone',
      runId: null,
    });
  });

  it('a shadow run is a try on what a run would take: kept to `due`, marked, its failure has a kind, and it can be posted', async () => {
    // Not due (the reviewer's quiet period): no run at all, as for a real run.
    expect(
      await tryBot(deps(), toy({ due: () => false }), job({ shadow: true })),
    ).toEqual({ outcome: 'lost-claim', runId: null });
    expect(
      await tryBot(deps(), toy(), job({ shadow: true, itemId: 8 })),
    ).toEqual({ outcome: 'lost-claim', runId: null });
    expect(store.runs('c1')).toEqual([]);
    steps = [];
    const r = await tryBot(
      deps(),
      toy({ due: () => true }),
      job({ shadow: true }),
    );
    expect(r).toEqual({ outcome: 'tried', runId: 'run-1' });
    // Nothing claimed, nothing posted.
    expect(steps).toEqual(['find', 'prepare (run running)', 'call', 'decide']);
    expect(store.run('c1', r.runId!)).toMatchObject({
      outcome: 'tried',
      shadow: true,
      comment: 'Hello',
    });
    expect(store.run('c1', r.runId!)?.try).toBeUndefined();
    expect(store.run('c1', r.runId!)?.unbilledUntilPosted).toBe(true);
    agent = {};
    expect(await tryBot(deps(), toy(), job({ shadow: true }))).toEqual({
      outcome: 'failed',
      kind: 'item',
      reason: 'The bot handed back no report',
      runId: 'run-1',
    });
    // What it would have said is posted with the try's own step.
    agent = { says: 'Hello' };
    const kept = await tryBot(deps(), toy(), job({ shadow: true }));
    steps = [];
    expect(
      await postTried(deps(), toy(), {
        project: 'c1',
        place: 'Shellie',
        runId: kept.runId!,
      }),
    ).toEqual({ ok: true });
    expect(steps).toEqual(['find', 'claim to post', 'post Hello', 'done']);
  });

  it('posting a try claims to post, posts, and the run is posted', async () => {
    const { runId } = await tryBot(deps(), toy(), job());
    steps = [];
    const at = { project: 'c1', place: 'Shellie', runId: runId! };
    expect(await postTried(deps(), toy(), at)).toEqual({ ok: true });
    expect(steps).toEqual(['find', 'claim to post', 'post Hello', 'done']);
    expect(store.run('c1', runId!)?.outcome).toBe('posted');
    expect(await postTried(deps(), toy(), at)).toEqual({
      ok: false,
      reason: 'There is nothing to post',
    });
  });

  it('posting a try that fails gives the claim back; a lost claim says why', async () => {
    const { runId } = await tryBot(deps(), toy(), job());
    const at = { project: 'c1', place: 'Shellie', runId: runId! };
    steps = [];
    expect(
      await postTried(
        deps(),
        toy({
          post: async () => {
            throw new Error('Azure DevOps said no');
          },
        }),
        at,
      ),
    ).toEqual({ ok: false, reason: 'Azure DevOps said no' });
    expect(steps.slice(-1)).toEqual(['release']);
    expect(
      await postTried(deps(), toy({ lock: lock({ lost: true }) }), at),
    ).toEqual({ ok: false, reason: 'Someone else has it' });
    expect(store.run('c1', runId!)?.outcome).toBe('tried');
  });
});

describe('a new bot is this small', () => {
  it('a target, a lock, a prompt, a report parser and a post step', async () => {
    // A sixth bot: it reads a release, and leaves one line in a shared changelog. Two computers share the board.
    const releases = new Map([[3, { id: 3, title: 'Release 3' }]]);
    const claimed = new Set<number>();
    const changelog: string[] = [];
    const releaseBot: BotPath<
      { id: number; title: string },
      { work: string; out: string },
      { line: string; notes: string[] }
    > = {
      find: async (at) => releases.get(at.itemId) ?? null,
      gone: 'The release is gone',
      lock: {
        jitterMs: 0,
        claim: async (r) => {
          if (claimed.has(r.id)) return null;
          claimed.add(r.id);
          return {
            release: async () => void claimed.delete(r.id),
            failed: async () => undefined,
          };
        },
      },
      about: (r) => ({ title: r.title }),
      prepare: async () => {
        const out = fs.mkdtempSync(path.join(data, 'release-'));
        return { folder: { work: data, out } };
      },
      prompt: (_f, r) => `Write one changelog line for ${r.title}.`,
      decide: async (report) => {
        const line = (report as { line?: unknown } | null)?.line;
        if (typeof line !== 'string')
          throw new ItemFailure('The bot handed back no line');
        return { line, notes: [] };
      },
      record: (m) => ({ comment: m.line }),
      post: async (_r, m, wrote) => {
        changelog.push(m.line);
        wrote();
        return {};
      },
    };

    agent = { line: 'Release 3 adds dark mode.' };
    const [one, two] = await Promise.all([
      runBot(deps(), releaseBot, job({ itemId: 3 })),
      runBot(deps(), releaseBot, job({ itemId: 3 })),
    ]);
    expect([one.outcome, two.outcome].sort()).toEqual(['lost-claim', 'posted']);
    expect(changelog).toEqual(['Release 3 adds dark mode.']);
    expect((await tryBot(deps(), releaseBot, job({ itemId: 3 }))).outcome).toBe(
      'tried',
    );
    expect(changelog).toHaveLength(1);
  });
});

describe('a target that is too big for the day’s limit', () => {
  const stopped = (had: 'nothing' | 'rest' | 'whole') => () => {
    throw new BotLimitReached('Stopped at today’s limit', had);
  };
  const big = `Stopped at today’s limit. ${TOO_BIG}`;

  it('a run that had the whole limit is the target’s failure, and says what helps', async () => {
    agent = stopped('whole');
    expect(await runBot(deps(), toy(), job())).toMatchObject({
      outcome: 'failed',
      kind: 'item',
      reason: big,
    });
    expect(big).toContain('a higher limit, or choose another model');
    expect(steps.slice(-1)).toEqual(['failed 1']);
    expect(store.itemFailures('c1', 7)?.count).toBe(1);
    expect(store.runs('c1')[0]).toMatchObject({
      limited: true,
      tooBig: true,
      reason: big,
    });
  });

  it('so is the second stop of this bot on it, however much was left; another bot’s or target’s is not', async () => {
    const d = deps();
    agent = stopped('rest');
    const other = { ...bot, id: 'other' };
    const both = toy({ find: async (at) => ({ id: at.itemId, title: 'x' }) });
    const first = await runBot(d, both, job());
    expect(first).toMatchObject({ kind: 'limit' });
    expect(store.runs('c1')[0].tooBig).toBeUndefined();
    expect(await runBot(d, both, job({ bot: other }))).toMatchObject({
      kind: 'limit',
    });
    expect(await runBot(d, both, job({ itemId: 8 }))).toMatchObject({
      kind: 'limit',
    });
    expect(await runBot(d, both, job({ repo: 'web' }))).toMatchObject({
      kind: 'limit',
    });
    expect(store.itemFailures('c1', 7)).toBeNull();
    expect(await runBot(d, both, job())).toMatchObject({
      kind: 'item',
      reason: big,
    });
    expect(store.itemFailures('c1', 7)?.count).toBe(1);
  });

  it('a run that never started counts nothing, before or after', async () => {
    const d = deps();
    const unused = { ...d, usage: () => ({ tokens: 0, eur: 0 }) };
    agent = stopped('nothing');
    expect(await runBot(unused, toy(), job())).toMatchObject({ kind: 'limit' });
    agent = stopped('rest');
    expect(await runBot(d, toy(), job())).toMatchObject({ kind: 'limit' });
    agent = stopped('nothing');
    expect(await runBot(d, toy(), job())).toMatchObject({ kind: 'limit' });
    expect(store.itemFailures('c1', 7)).toBeNull();
  });

  it('a practising bot’s run is told apart the same way', async () => {
    agent = stopped('whole');
    expect(await tryBot(deps(), toy(), job({ shadow: true }))).toMatchObject({
      kind: 'item',
      reason: big,
    });
    expect(store.runs('c1')[0].tooBig).toBe(true);
  });
});

describe('a run without the agent', () => {
  it('says so, and one with the agent does not', async () => {
    const nothing = toy({
      prepare: async () => ({ made: { says: 'Nothing to read', notes: [] } }),
    });
    expect(await runBot(deps(), nothing, job())).toMatchObject({
      outcome: 'posted',
      noAgent: true,
    });
    expect(await tryBot(deps(), nothing, job({ shadow: true }))).toMatchObject({
      outcome: 'tried',
      noAgent: true,
    });
    expect(
      await runBot(deps(), toy({ already: async () => ({}) }), job()),
    ).toMatchObject({ outcome: 'posted', noAgent: true });
    expect(steps).not.toContain('call');
    expect((await runBot(deps(), toy(), job())).noAgent).toBeUndefined();
  });
});
