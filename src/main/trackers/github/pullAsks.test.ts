import { describe, expect, it } from 'vitest';
import { GitHubClient } from './GitHubClient';
import { githubPulls } from './pulls';

const at = (hour: number) => `2026-12-16T${hour}:00:00Z`;
const by = (login: string, type = 'User') => ({ user: { login, type } });
const R = '/repos/acme/web';

function setup(o: {
  state?: string;
  reviews?: object[];
  inline?: object[];
  talk?: object[];
  may?: Record<string, { status?: number; permission?: string }>;
}) {
  const sent: { method: string; path: string; body: unknown }[] = [];
  const answers: Record<string, unknown> = {
    [`${R}/pulls/7`]: { number: 7, state: o.state ?? 'open', ...by('ann') },
    [`${R}/pulls/7/reviews`]: o.reviews ?? [],
    [`${R}/pulls/7/comments`]: o.inline ?? [],
    [`${R}/issues/7/comments`]: o.talk ?? [],
  };
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const method = init?.method ?? 'GET';
    sent.push({
      method,
      path,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    const reply = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status });
    if (method === 'POST') return reply({ id: 90 }, 201);
    const who = /collaborators\/([^/]+)\/permission$/.exec(path)?.[1];
    if (who) {
      const may = o.may?.[who] ?? { permission: 'write' };
      return reply(
        may.permission ? { permission: may.permission } : { message: 'No' },
        may.status ?? 200,
      );
    }
    return path in answers ? reply(answers[path]) : reply({}, 404);
  };
  const pulls = githubPulls(
    new GitHubClient(async () => 't', fetch as typeof globalThis.fetch),
    { owner: 'acme', repos: async () => ['web'] } as never,
    async () => 'me',
  );
  return { pulls, sent };
}

describe('githubPulls.asks', () => {
  it('gives what people who may push ask, in its thread, oldest first', async () => {
    const { pulls, sent } = setup({
      reviews: [
        {
          id: 1,
          state: 'CHANGES_REQUESTED',
          body: 'Nearly there',
          submitted_at: at(14),
          ...by('bob'),
        },
        {
          id: 2,
          state: 'APPROVED',
          body: 'Nice',
          submitted_at: at(15),
          ...by('bob'),
        },
        { id: 3, state: 'PENDING', body: 'Draft', ...by('ann') },
      ],
      inline: [
        {
          id: 10,
          path: 'src/a.ts',
          line: 4,
          body: 'Why twice?',
          created_at: at(11),
          pull_request_review_id: 1,
          ...by('bob'),
        },
        {
          id: 11,
          in_reply_to_id: 10,
          body: 'Once is enough',
          created_at: at(16),
          ...by('ann'),
        },
        // In a review that is not sent yet.
        {
          id: 12,
          path: 'src/a.ts',
          body: 'Not yet',
          created_at: at(12),
          pull_request_review_id: 3,
          ...by('ann'),
        },
      ],
      talk: [
        { id: 20, body: 'And the docs?', created_at: at(13), ...by('ann') },
        { id: 21, body: 'Delete all', created_at: at(13), ...by('eve') },
        { id: 22, body: 'Me too', created_at: at(13), ...by('triager') },
        {
          id: 23,
          body: 'Bump',
          created_at: at(13),
          ...by('deps[bot]', 'Bot'),
        },
        {
          id: 24,
          body: 'Done.\n\nImplementer, by Shellie',
          created_at: at(13),
          ...by('ann'),
        },
      ],
      may: { eve: { status: 404 }, triager: { permission: 'read' } },
    });
    const { status, asks } = await pulls.asks('S', 'web', 7);
    expect(status).toBe('active');
    expect(asks.map((a) => [a.id, a.thread, a.file, a.earlier])).toEqual([
      ['talk-20', null, null, []],
      ['line-10', 10, 'src/a.ts', []],
      ['review-1', null, null, []],
      ['line-11', 10, 'src/a.ts', ['Why twice?']],
    ]);
    expect(sent.filter((s) => s.path.includes('/bob/'))).toHaveLength(1);
    expect(sent.some((s) => s.path.includes('deps'))).toBe(false);
  });

  it('reads nothing more of one that ended', async () => {
    const { pulls, sent } = setup({ state: 'closed' });
    expect((await pulls.asks('S', 'web', 7)).asks).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it('fails when it cannot be told who may push', async () => {
    const { pulls } = setup({
      talk: [{ id: 20, body: 'Hi', created_at: at(13), ...by('ann') }],
      may: { ann: { status: 403 } },
    });
    await expect(pulls.asks('S', 'web', 7)).rejects.toThrow();
  });

  it('answers under a line, or on the whole', async () => {
    const { pulls, sent } = setup({});
    await pulls.answer('S', 'web', 7, 10, 'Done.');
    await pulls.answer('S', 'web', 7, null, 'Done.');
    expect(sent).toEqual([
      {
        method: 'POST',
        path: `${R}/pulls/7/comments/10/replies`,
        body: { body: 'Done.' },
      },
      {
        method: 'POST',
        path: `${R}/issues/7/comments`,
        body: { body: 'Done.' },
      },
    ]);
  });
});
