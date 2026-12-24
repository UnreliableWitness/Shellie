import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PageLinksFileSchema,
  type PageLinksFile,
} from '../../../shared/pageLinks';
import {
  linkBatches,
  linkCandidates,
  linkEstimate,
  linkOffer,
  readLinkPages,
} from './candidates';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'link-candidates-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const write = async (rel: string, text: string) => {
  const abs = path.join(dir, ...rel.split('/'));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, text);
};
const record = (over: Partial<PageLinksFile> = {}): PageLinksFile => ({
  ...PageLinksFileSchema.parse({}),
  ...over,
});

const repoPage = (name: string, role = 'work') =>
  `---\ntype: shellieRepository\ntitle: ${name}\nsummary: The ${name} service.\naddress: https://github.com/acme/${name}\nrole: ${role}\n---\n# ${name}\n`;
const page = (
  title: string,
  body = 'Some text about the orders service.',
  extra = '',
) =>
  `---\ntitle: ${title}\nsummary: About ${title}.${extra ? `\n${extra}` : ''}\n---\n# ${title}\n\n${body}\n`;

describe('which pages a pass asks about', () => {
  beforeEach(async () => {
    await write('wiki/shellie-repo-api.md', repoPage('api'));
    await write('wiki/shellie-repo-web.md', repoPage('web', 'reference'));
    await write(
      'wiki/shellie-project.md',
      '---\ntype: shellieProject\nname: Acme\n---\n# Acme\n',
    );
    await write('wiki/digests/2026-12-01-task.md', page('A digest'));
    await write('wiki/glossary.md', page('Glossary'));
    await write(
      'wiki/way-ask-the-api.md',
      page('Ask the API', 'x', 'type: shellieWay'),
    );
    await write('wiki/way-of-working.md', page('Way of working'));
    await write(
      'wiki/linked.md',
      page('Linked', 'x', 'livesInRepository: [wiki/shellie-repo-api.md]'),
    );
    await write(
      'wiki/linked-string.md',
      page('Linked string', 'x', 'livesInRepository: wiki/shellie-repo-web.md'),
    );
    await write('wiki/answered.md', page('Answered'));
    await write('wiki/removed-all.md', page('Removed all'));
    await write('wiki/removed-one.md', page('Removed one'));
    await write('wiki/no-front.md', '# No front matter\n\nText.\n');
    await write('wiki/broken.md', '---\ntitle: [oops\n---\n# Broken\n');
    await write('wiki/orders.md', page('Orders', 'O'.repeat(9000)));
    await write('wiki/component-cart.md', page('Cart', 'The cart.'));
  });

  it('leaves out repository pages, the project page, digests, the glossary, ways of working, linked, answered, removed and unwritable pages', async () => {
    const got = await linkCandidates(
      dir,
      record({
        answered: ['wiki/answered.md'],
        removed: {
          'wiki/removed-all.md': [
            'wiki/shellie-repo-api.md',
            'wiki/shellie-repo-web.md',
          ],
          'wiki/removed-one.md': ['wiki/shellie-repo-api.md'],
        },
      }),
    );
    expect(got).toEqual([
      { page: 'wiki/component-cart.md', title: 'Cart', chars: 18 },
      { page: 'wiki/orders.md', title: 'Orders', chars: 6000 },
      { page: 'wiki/removed-one.md', title: 'Removed one', chars: 51 },
      { page: 'wiki/way-of-working.md', title: 'Way of working', chars: 54 },
    ]);
  });

  it('reads the repository pages as the agent is given them: path, title, summary line and role', async () => {
    const read = await readLinkPages(dir);
    expect(read.repositories).toEqual([
      {
        page: 'wiki/shellie-repo-api.md',
        name: 'api',
        line: 'The api service.',
        role: 'work',
      },
      {
        page: 'wiki/shellie-repo-web.md',
        name: 'web',
        line: 'The web service.',
        role: 'reference',
      },
    ]);
    // The text below the front matter, as the agent reads it.
    expect(read.pages.get('wiki/component-cart.md')?.body).toBe(
      '# Cart\n\nThe cart.\n',
    );
  });
});

describe('batches and the estimate', () => {
  const p = (n: number, chars: number) =>
    Array.from({ length: n }, (_, i) => ({
      page: `wiki/p${i}.md`,
      title: `P${i}`,
      chars,
    }));

  it('cuts batches at 24,000 characters or 12 pages, whichever comes first', () => {
    expect(
      linkBatches(p(30, 100), { maxChars: 24_000, maxPages: 12 }).map(
        (b) => b.length,
      ),
    ).toEqual([12, 12, 6]);
    expect(
      linkBatches(p(10, 6000), { maxChars: 24_000, maxPages: 12 }).map(
        (b) => b.length,
      ),
    ).toEqual([4, 4, 2]);
    expect(linkBatches([], { maxChars: 24_000, maxPages: 12 })).toEqual([]);
  });

  it('works the tokens out from the pages’ real length: 8,000 a batch, characters ÷ 2.5, 400 a page', () => {
    const pages = p(38, 542);
    const batches = linkBatches(pages, { maxChars: 24_000, maxPages: 12 });
    expect(batches).toHaveLength(4);
    // The measured run: 38 pages, 4 batches, 20.6k characters, 57.9k tokens.
    expect(linkEstimate(pages, batches).tokens).toBe(
      Math.round(4 * 8000 + (38 * 542) / 2.5 + 38 * 400),
    );
  });
});

describe('when the pass is offered', () => {
  const read = (repos: string[], pages: number) => ({
    repositories: repos.map((r) => ({
      page: r,
      name: r,
      line: '',
      role: null,
    })),
    candidates: Array.from({ length: pages }, (_, i) => ({
      page: `wiki/p${i}.md`,
      title: `P${i}`,
      chars: 100,
    })),
  });
  const pass = (repositories: string[]) => ({
    id: 'p1',
    at: '2026-12-22T10:00:00.000Z',
    repositories,
    pages: [],
    linked: [],
    ended: 'done' as const,
    undone: false,
    computer: null,
  });
  const euros = () => 0.01;

  it('the first time: one repository page and one page to ask about', () => {
    expect(linkOffer(read(['r1'], 1), record(), euros)).toMatchObject({
      pages: 1,
      repositories: 1,
      euros: 0.01,
    });
    expect(linkOffer(read([], 5), record(), euros)).toBeNull();
    expect(linkOffer(read(['r1'], 0), record(), euros)).toBeNull();
  });

  it('after a pass: when a repository page was added since, or 10 pages wait', () => {
    const after = record({ passes: [pass(['r1'])] });
    expect(linkOffer(read(['r1'], 9), after, euros)).toBeNull();
    expect(linkOffer(read(['r1'], 10), after, euros)).toMatchObject({
      pages: 10,
    });
    expect(linkOffer(read(['r1', 'r2'], 1), after, euros)).toMatchObject({
      pages: 1,
      repositories: 2,
    });
  });

  it('after a pass that stopped or failed: its pages left are offered again, however few', () => {
    const stopped = {
      ...pass(['r1']),
      pages: ['wiki/p0.md'],
      ended: 'stopped' as const,
    };
    expect(
      linkOffer(read(['r1'], 1), record({ passes: [stopped] }), euros),
    ).toMatchObject({ pages: 1 });
    expect(
      linkOffer(
        read(['r1'], 1),
        record({ passes: [{ ...stopped, ended: 'failed' }] }),
        euros,
      ),
    ).toMatchObject({ pages: 1 });
    // Pages that were never part of it wait for the usual rule.
    expect(
      linkOffer(
        read(['r1'], 1),
        record({ passes: [{ ...stopped, pages: ['wiki/other.md'] }] }),
        euros,
      ),
    ).toBeNull();
  });

  it('after Undo: the pages it took back are offered again, however few', () => {
    const undone = {
      ...pass(['r1']),
      pages: ['wiki/p0.md', 'wiki/p1.md'],
      undone: true,
    };
    expect(
      linkOffer(read(['r1'], 2), record({ passes: [undone] }), euros),
    ).toMatchObject({ pages: 2 });
    // Not one that was not taken back.
    expect(
      linkOffer(
        read(['r1'], 2),
        record({ passes: [{ ...undone, undone: false }] }),
        euros,
      ),
    ).toBeNull();
  });

  it('gives null euros without a price', () => {
    expect(linkOffer(read(['r1'], 1), record(), () => null)?.euros).toBeNull();
  });
});
