import { describe, expect, it } from 'vitest';
import type { RepositoryRole } from '../../../shared/projectPages';
import { TrackerError, TrackerRateLimited } from '../TrackerError';
import { readBrain } from './brainPages';

const ORIGIN = JSON.stringify({
  format: 1,
  organizationUrl: 'https://github.com/acme',
  project: 'Webshop',
  name: 'Webshop brain',
  keeper: { installId: 'i', name: 'Ann' },
  sharedAt: '2027-01-01T09:00:00.000Z',
  repository: 'api',
  projectId: 'p-1',
});
const page = (address: string, role: RepositoryRole) =>
  `---\ntitle: k\nsummary: s\ntype: shellieRepository\naddress: ${address}\nrole: ${role}\ndefaultBranch: main\nneeds: []\nsources: []\n---\n\nB\n`;

/** A repository with these files; an error in place of a text is what GitHub answers for it. */
function github(
  files: Record<string, string | Error>,
  o: { tree?: Error; truncated?: boolean } = {},
) {
  const asked: string[] = [];
  let open = 0;
  let most = 0;
  const notFound = () => new TrackerError('not-found', 'Not Found', 404);
  return {
    asked,
    most: () => most,
    rest: (async (_method: string, at: string) => {
      asked.push(at);
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 1));
      open--;
      if (at === '/repos/acme/webshop-brain/git/trees/HEAD:wiki') {
        if (o.tree) throw o.tree;
        const names = Object.keys(files).filter((f) => f.startsWith('wiki/'));
        if (!names.length) throw notFound();
        return {
          truncated: o.truncated ?? false,
          tree: names.map((n) => ({ path: n.slice(5), type: 'blob' })),
        };
      }
      const file = files[decodeURIComponent(at.split('/contents/')[1] ?? '')];
      if (file instanceof Error) throw file;
      if (file === undefined) throw notFound();
      return { content: Buffer.from(file).toString('base64') };
    }) as never,
  };
}
const read = (g: ReturnType<typeof github>) =>
  readBrain(g, 'acme', 'webshop-brain');

describe('readBrain', () => {
  it('gives the project, its link and its repositories with what each is for', async () => {
    const g = github({
      'brain/origin.json': ORIGIN,
      'wiki/index.md': '# Index',
      'wiki/shellie-project.md': 'the project',
      'wiki/shellie-repo-acme-api.md': page('git@github.com:acme/Api', 'work'),
      'wiki/shellie-repo-acme-web.md': page(
        'https://github.com/acme/web',
        'work',
      ),
      'wiki/shellie-repo-acme-docs.md': page(
        'https://github.com/acme/docs',
        'reference',
      ),
      'wiki/shellie-repo-acme-odd.md': 'no form at all',
    });
    expect(await read(g)).toEqual({
      repository: 'webshop-brain',
      name: 'Webshop brain',
      project: 'Webshop',
      projectId: 'p-1',
      joinLink: expect.stringContaining('webshop-brain'),
      repositories: [
        { identity: 'github.com/acme/api', name: 'Api', role: 'work' },
        {
          identity: 'github.com/acme/docs',
          name: 'docs',
          role: 'reference',
        },
        { identity: 'github.com/acme/web', name: 'web', role: 'work' },
      ],
    });
    // The other pages of the brain are not fetched, and never more than three at once.
    expect(g.asked.filter((a) => a.includes('/contents/'))).toHaveLength(5);
    expect(g.most()).toBeLessThanOrEqual(3);
  });

  it('is a brain without repositories when it has no pages', async () => {
    const r = await read(github({ 'brain/origin.json': ORIGIN }));
    expect(r?.repositories).toEqual([]);
  });

  it('is none without an origin.json it can read', async () => {
    expect(await read(github({}))).toBeNull();
    expect(await read(github({ 'brain/origin.json': '{no' }))).toBeNull();
  });

  it.each([
    [new TrackerError('http', 'GitHub answered 500.', 500)],
    [new TrackerRateLimited('The request limit is reached.', 403)],
  ])('throws what keeps it from being read: %s', async (e) => {
    const pages = {
      'wiki/shellie-repo-acme-api.md': page(
        'https://github.com/acme/api',
        'work',
      ),
    };
    await expect(read(github({ 'brain/origin.json': e }))).rejects.toBe(e);
    await expect(
      read(github({ 'brain/origin.json': ORIGIN }, { tree: e })),
    ).rejects.toBe(e);
    await expect(
      read(
        github({
          'brain/origin.json': ORIGIN,
          ...pages,
          'wiki/shellie-repo-acme-web.md': e,
        }),
      ),
    ).rejects.toBe(e);
    await expect(
      read(
        github({ 'brain/origin.json': ORIGIN, ...pages }, { truncated: true }),
      ),
    ).rejects.toThrow('GitHub did not give all pages of this brain.');
  });
});
