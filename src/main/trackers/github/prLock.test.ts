import { describe, expect, it } from 'vitest';
import { isPrFree, prState } from '../../../shared/botPr';
import { fakeGithub, type FakeAnswer } from '../../test-helpers/fakeGithub';
import { GitHubClient } from './GitHubClient';
import { githubMarks } from './marks';

const SHA = ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)];
const REF = (k = '') =>
  `refs/shellie/bots/reviewer/pr-web-7-${'c'.repeat(12)}${k}`;
const T0 = '2026-12-17T09:00:00Z';

/**
 * One GitHub repository `acme/web` with pull request 7 of three commits, kept as the calls write to it: refs, tag
 * objects and commit statuses. Every computer's tracker talks to the same one.
 */
function repo() {
  const refs = new Map<string, string>();
  const tags = new Map<string, { name: string; date: string }>();
  /** Per commit, newest first. */
  const statuses = new Map<
    string,
    {
      context: string;
      state: string;
      description: string;
      created_at: string;
    }[]
  >();
  const clock = { now: T0 };
  let made = 0;
  const route = (
    method: string,
    path: string,
    body: unknown,
  ): FakeAnswer | undefined => {
    const b = body as Record<string, unknown>;
    const p = path.split('?')[0];
    if (method === 'POST' && p === '/repos/acme/web/git/tags') {
      const sha = `tag${++made}`;
      const tagger = b.tagger as { name: string };
      tags.set(sha, { name: tagger.name, date: clock.now });
      return { status: 201, body: { sha } };
    }
    if (method === 'POST' && p === '/repos/acme/web/git/refs') {
      const ref = String(b.ref);
      if (refs.has(ref))
        return { status: 422, body: { message: 'Reference already exists' } };
      refs.set(ref, String(b.sha));
      return { status: 201, body: { ref, object: { sha: b.sha } } };
    }
    const matching = /^\/repos\/acme\/web\/git\/matching-refs\/(.+)$/.exec(p);
    if (method === 'GET' && matching)
      return {
        body: [...refs]
          .filter(([r]) => r.startsWith(`refs/${matching[1]}`))
          .map(([ref, sha]) => ({ ref, object: { sha, type: 'tag' } })),
      };
    const tag = /^\/repos\/acme\/web\/git\/tags\/(.+)$/.exec(p);
    if (method === 'GET' && tag) {
      const t = tags.get(tag[1]);
      return t ? { body: { tagger: t } } : { status: 404, body: {} };
    }
    const one = /^\/repos\/acme\/web\/git\/refs?\/(.+)$/.exec(p);
    if (one && (method === 'GET' || method === 'DELETE')) {
      const ref = `refs/${one[1]}`;
      const sha = refs.get(ref);
      if (!sha) return { status: 404, body: { message: 'Not Found' } };
      if (method === 'DELETE') {
        refs.delete(ref);
        return { status: 204 };
      }
      return { body: { ref, object: { sha } } };
    }
    const post = /^\/repos\/acme\/web\/statuses\/(\w+)$/.exec(p);
    if (method === 'POST' && post) {
      const list = statuses.get(post[1]) ?? [];
      list.unshift({
        context: String(b.context),
        state: String(b.state),
        description: String(b.description),
        created_at: clock.now,
      });
      statuses.set(post[1], list);
      return { status: 201, body: {} };
    }
    const combined = /^\/repos\/acme\/web\/commits\/(\w+)\/status$/.exec(p);
    if (method === 'GET' && combined) {
      // The newest of each context, as GitHub's combined status gives it.
      const seen = new Set<string>();
      return {
        body: {
          statuses: (statuses.get(combined[1]) ?? []).filter(
            (s) => !seen.has(s.context) && (seen.add(s.context), true),
          ),
        },
      };
    }
    return undefined;
  };
  const graphql = (): FakeAnswer => ({
    body: {
      data: {
        repository: {
          pullRequest: {
            createdAt: T0,
            baseRefOid: 'base',
            headRefOid: SHA[2],
            pushes: { totalCount: 0 },
            commits: {
              totalCount: 3,
              nodes: SHA.map((oid) => {
                const seen = new Set<string>();
                return {
                  commit: {
                    oid,
                    committedDate: T0,
                    status: {
                      contexts: (statuses.get(oid) ?? [])
                        .filter(
                          (s) =>
                            !seen.has(s.context) && (seen.add(s.context), true),
                        )
                        .map((s) => ({
                          context: s.context,
                          state: s.state.toUpperCase(),
                          description: s.description,
                          createdAt: s.created_at,
                        })),
                    },
                  },
                };
              }),
            },
          },
        },
      },
    },
  });
  /** A computer's tracker marks, over this repository. */
  const computer = (ask: () => FakeAnswer = graphql) => {
    const gh = fakeGithub({}, ask, route);
    const client = new GitHubClient(async () => 't', gh.fetch);
    return {
      marks: githubMarks(client, { owner: 'acme', repos: async () => ['web'] }),
      calls: gh.calls,
    };
  };
  return { refs, tags, statuses, clock, computer, graphql };
}

const claim = (person: string, token: string, staleBefore = T0) => ({
  botId: 'reviewer',
  version: 3,
  head: SHA[2],
  token,
  person,
  staleBefore,
});

describe('githubPrLock', () => {
  it('gives a claim to one of two computers at once', async () => {
    const r = repo();
    const ann = r.computer();
    const bob = r.computer();
    const [a, b] = await Promise.all([
      ann.marks.prClaim('S', 'web', 7, claim('Ann', 'aaaaaa')),
      bob.marks.prClaim('S', 'web', 7, claim('Bob', 'bbbbbb')),
    ]);
    // Both saw it free and both made the same ref: GitHub gave it to one.
    const posts = [...ann.calls, ...bob.calls].filter(
      (c) => c.method === 'POST' && c.path === '/repos/acme/web/git/refs',
    );
    expect(posts).toHaveLength(2);
    expect([a, b].filter((x) => x !== null)).toHaveLength(1);
    const won = (a ?? b)!;
    expect(won).toBe(`${REF()}@${r.refs.get(REF())}`);
    // The tag says whose computer and when.
    expect(r.tags.get(r.refs.get(REF())!)).toEqual({
      name: a ? 'Ann' : 'Bob',
      date: T0,
    });

    // Everyone reads the claim on version 3, by its person, as fresh.
    const marks = await ann.marks.prMarks('S', 'web', 7, 'reviewer');
    expect(marks).toEqual([
      {
        botId: 'reviewer',
        version: 3,
        state: 'checking',
        person: a ? 'Ann' : 'Bob',
        at: T0,
        claim: won,
      },
    ]);
    expect(
      isPrFree(prState(marks, { botId: 'reviewer', version: 3 }, T0)),
    ).toBe(false);
    // A third computer later finds it held and makes nothing.
    const cy = r.computer();
    expect(await cy.marks.prClaim('S', 'web', 7, claim('Cy', 'cccccc'))).toBe(
      null,
    );
    expect(
      cy.calls.some((c) => c.method === 'POST' && c.path !== '/graphql'),
    ).toBe(false);
  });

  it('takes a stale claim over, and the old holder cannot release the new one', async () => {
    const r = repo();
    const ann = r.computer();
    const old = await ann.marks.prClaim('S', 'web', 7, claim('Ann', 'aaaaaa'));
    expect(old).not.toBe(null);

    // Half an hour later Ann's claim is stale: Bob and Cy take it over at once with the next round's ref.
    r.clock.now = '2026-12-17T09:40:00Z';
    const staleBefore = '2026-12-17T09:10:00Z';
    const bob = r.computer();
    const cy = r.computer();
    const [b, c] = await Promise.all([
      bob.marks.prClaim('S', 'web', 7, claim('Bob', 'bbbbbb', staleBefore)),
      cy.marks.prClaim('S', 'web', 7, claim('Cy', 'cccccc', staleBefore)),
    ]);
    expect([b, c].filter((x) => x !== null)).toHaveLength(1);
    const now = (b ?? c)!;
    expect(now).toBe(`${REF('-2')}@${r.refs.get(REF('-2'))}`);
    // The stale ref is gone.
    expect([...r.refs.keys()]).toEqual([REF('-2')]);

    // Ann's run ends late: her release leaves the new holder's ref alone.
    await ann.marks.prRelease('S', 'web', 7, old!);
    expect([...r.refs.keys()]).toEqual([REF('-2')]);
    expect(
      ann.calls.filter((x) => x.method === 'DELETE').map((x) => x.path),
    ).toEqual([]);

    // The holder's own release deletes it.
    await bob.marks.prRelease('S', 'web', 7, now);
    expect([...r.refs.keys()]).toEqual([]);
  });

  it('does not delete a ref made again at another tag', async () => {
    const r = repo();
    const ann = r.computer();
    const mine = await ann.marks.prClaim('S', 'web', 7, claim('Ann', 'aaaaaa'));
    r.refs.set(REF(), 'tag-of-someone-else');
    await ann.marks.prRelease('S', 'web', 7, mine!);
    expect(r.refs.get(REF())).toBe('tag-of-someone-else');
    expect(ann.calls.some((c) => c.method === 'DELETE')).toBe(false);
  });

  it('marks the reviewed commit, not the newest', async () => {
    const r = repo();
    const ann = r.computer();
    await ann.marks.prMark('S', 'web', 7, {
      botId: 'reviewer',
      version: 2,
      head: SHA[1],
      state: 'checked',
      person: 'Ann',
    });
    expect(r.statuses.get(SHA[1])).toEqual([
      {
        context: 'shellie-bot/reviewer',
        state: 'success',
        description: 'checked · Ann’s computer',
        created_at: T0,
      },
    ]);
    expect(r.statuses.has(SHA[2])).toBe(false);
    expect(await ann.marks.prMarks('S', 'web', 7, 'reviewer')).toEqual([
      {
        botId: 'reviewer',
        version: 2,
        state: 'checked',
        person: 'Ann',
        at: T0,
        claim: null,
      },
    ]);
    // Version 3 is still free.
    expect(
      isPrFree(
        prState(
          await ann.marks.prMarks('S', 'web', 7, 'reviewer'),
          { botId: 'reviewer', version: 3 },
          T0,
        ),
      ),
    ).toBe(true);
  });

  it('counts failed runs on, and gives them back with a newer status', async () => {
    const r = repo();
    const ann = r.computer();
    const failed = {
      botId: 'reviewer',
      version: 3,
      head: SHA[2],
      state: 'failed' as const,
      person: 'Ann',
    };
    await ann.marks.prMark('S', 'web', 7, failed);
    await ann.marks.prMark('S', 'web', 7, failed);
    await ann.marks.prMark('S', 'web', 7, failed);
    expect(r.statuses.get(SHA[2])!.map((s) => s.description)).toEqual([
      'failed 3 · Ann’s computer',
      'failed 2 · Ann’s computer',
      'failed 1 · Ann’s computer',
    ]);
    const w = { botId: 'reviewer', version: 3 };
    const read = async () =>
      prState(await ann.marks.prMarks('S', 'web', 7, 'reviewer'), w, T0);
    expect(await read()).toMatchObject({ failures: 3, done: false });
    // Left alone: no claim is made.
    expect(await ann.marks.prClaim('S', 'web', 7, claim('Ann', 'aaaaaa'))).toBe(
      null,
    );

    await ann.marks.prForgive('S', 'web', 7, 'reviewer', 3);
    expect(r.statuses.get(SHA[2])![0]).toMatchObject({
      state: 'error',
      description: 'given back',
    });
    expect(await read()).toMatchObject({ failures: 0, done: false });
    // A failure after it counts from one again.
    await ann.marks.prMark('S', 'web', 7, failed);
    expect(r.statuses.get(SHA[2])![0].description).toBe(
      'failed 1 · Ann’s computer',
    );
  });

  it('never puts a failure over a checked mark', async () => {
    const r = repo();
    const ann = r.computer();
    const m = { botId: 'reviewer', version: 3, head: SHA[2], person: 'Ann' };
    await ann.marks.prMark('S', 'web', 7, { ...m, state: 'checked' });
    await ann.marks.prMark('S', 'web', 7, { ...m, state: 'failed' });
    expect(r.statuses.get(SHA[2])).toHaveLength(1);
    // Forgiving a checked version leaves it checked.
    await ann.marks.prForgive('S', 'web', 7, 'reviewer', 3);
    expect(r.statuses.get(SHA[2])).toHaveLength(1);
  });

  it('gives only bot marks, one bot or all', async () => {
    const r = repo();
    r.statuses.set(SHA[2], [
      {
        context: 'ci/build',
        state: 'success',
        description: 'ok',
        created_at: T0,
      },
      {
        context: 'shellie-bot/other',
        state: 'success',
        description: 'checked · Bob’s computer',
        created_at: T0,
      },
    ]);
    const ann = r.computer();
    await ann.marks.prMark('S', 'web', 7, {
      botId: 'reviewer',
      version: 3,
      head: SHA[2],
      state: 'checked',
      person: 'Ann',
    });
    await ann.marks.prClaim('S', 'web', 7, {
      ...claim('Ann', 'aaaaaa'),
      botId: 'third',
    });
    expect(
      (await ann.marks.prMarks('S', 'web', 7, 'reviewer')).map((m) => m.botId),
    ).toEqual(['reviewer']);
    expect(
      (await ann.marks.prMarks('S', 'web', 7, null)).map(
        (m) => `${m.botId} ${m.state} ${m.person}`,
      ),
    ).toEqual([
      'reviewer checked Ann',
      'other checked Bob',
      'third checking Ann',
    ]);
  });

  it('lets go of its claim when the read-back fails', async () => {
    const r = repo();
    // The first read answers; the read-back after the claim does not.
    let asked = 0;
    const { marks } = r.computer(() =>
      ++asked === 1 ? r.graphql() : { status: 502 },
    );
    await expect(
      marks.prClaim('S', 'web', 7, claim('Ann', 'aaaaaa')),
    ).rejects.toThrow();
    expect([...r.refs.keys()]).toEqual([]);
  });
});
