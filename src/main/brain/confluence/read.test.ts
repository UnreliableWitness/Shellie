import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { localTarget } from '../check';
import { sha256, renderSource } from '../sourceFile';
import { ConfluenceClient, ConfluenceError } from './ConfluenceClient';
import {
  GATEWAY,
  SITE,
  fakeConfluence,
  json,
  type FakePage,
  type FakeSite,
} from './fakeConfluence';
import type { ConfluenceWiki } from '../../../shared/brain';
import { PagesLostError, readConfluence } from './read';

const WHOLE: ConfluenceWiki = {
  kind: 'confluence',
  siteUrl: SITE,
  spaceId: '1',
  spaceKey: 'HB',
  spaceName: 'Handbook',
  rootPageId: null,
  rootTitle: null,
};
const from = (id: string, title: string): ConfluenceWiki => ({
  ...WHOLE,
  rootPageId: id,
  rootTitle: title,
});
const urlOf = (id: string) => `${SITE}/wiki/spaces/HB/pages/${id}`;
const p = (
  id: string,
  title: string,
  parentId?: string,
  body = '',
): FakePage => ({
  id,
  title,
  parentId,
  body,
});
const image = (name: string) =>
  `<ac:image><ri:attachment ri:filename="${name}" /></ac:image>`;
const link = (title: string, space = '') =>
  `<p><ac:link><ri:page ${space && `ri:space-key="${space}" `}ri:content-title="${title}" /></ac:link></p>`;

describe('readConfluence', () => {
  let tmp: string;
  let copyDir: string;
  let pictureCache: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-confluence-read-'));
    copyDir = path.join(tmp, 'sources', 'wiki');
    pictureCache = path.join(tmp, '.mirror', 'confluence');
  });
  afterEach(() => fs.rm(tmp, { recursive: true, force: true }));

  function make(over: Partial<FakeSite>, apiBase = SITE) {
    const fake = fakeConfluence(over);
    const client = new ConfluenceClient(
      { siteUrl: SITE, email: 'a@b.c', token: 't', apiBase },
      fake.fetch,
      async () => {},
    );
    const read = (choice = WHOLE, acceptLost = 0) =>
      readConfluence({ client, choice, copyDir, pictureCache, acceptLost });
    return { ...fake, client, read };
  }
  const paths = (r: { pages: { path: string[] }[] }) =>
    r.pages.map((x) => x.path.join('/')).sort();
  const textOf = (
    r: { pages: { sourceUrl: string; text: string }[] },
    id: string,
  ) => r.pages.find((x) => x.sourceUrl === urlOf(id))?.text;
  /** Puts pages in the copy as an earlier refresh left them. */
  const copied = async (ids: number[]) => {
    await fs.mkdir(copyDir, { recursive: true });
    for (const id of ids)
      await fs.writeFile(
        path.join(copyDir, `${id}.md`),
        renderSource(
          {
            title: `${id}`,
            source_url: urlOf(String(id)),
            ingested_at: '2026-12-22T08:00:00.000Z',
            content_type: 'wiki-page',
            sha256: sha256(''),
          },
          '',
        ),
      );
  };
  const range = (start: number, n: number) =>
    Array.from({ length: n }, (_, i) => start + i);

  const tree = {
    pages: [
      p('10', 'Handbook'),
      p('11', 'Architecture', '10'),
      p('12', 'API', '11', '<p>Text</p>'),
      { ...p('13', 'In a folder', '20'), parentType: 'folder' },
      p('14', 'Elsewhere'),
    ],
    folders: [
      { id: '20', title: 'Guides', parentId: '10', parentType: 'page' },
    ],
  };

  describe('what it reads', () => {
    it.each([SITE, GATEWAY])('the whole space (%s)', async (base) => {
      const r = await make(tree, base).read();
      expect(paths(r)).toEqual([
        'Elsewhere.md',
        'Handbook.md',
        'Handbook/Architecture.md',
        'Handbook/Architecture/API.md',
        'Handbook/Guides/In a folder.md',
      ]);
      expect(r.leftOut).toBe(0);
      expect(textOf(r, '12')).toBe('Text\n');
    });

    it('one page and everything under it', async () => {
      expect(paths(await make(tree).read(from('11', 'Architecture')))).toEqual([
        'Architecture.md',
        'Architecture/API.md',
      ]);
      expect(paths(await make(tree).read(from('10', 'Handbook')))).toContain(
        'Handbook/Guides/In a folder.md',
      );
    });

    it('gives an unreadable page as a link', async () => {
      const r = await make({
        pages: [p('10', 'Bad', undefined, '<p>x')],
      }).read();
      expect(textOf(r, '10')).toBe(
        `[Open this page in Confluence](${urlOf('10')})\n`,
      );
      expect(r.warnings).toEqual(['Bad could not be read and is only linked']);
    });
  });

  it('goes on when a page can be parsed but not converted', async () => {
    const deep = `${'<div>'.repeat(3000)}x${'</div>'.repeat(3000)}`;
    const r = await make({
      pages: [p('10', 'Deep', undefined, deep), p('11', 'Fine')],
    }).read();
    expect(r.pages).toHaveLength(2);
    expect(r.warnings).toEqual(['Deep could not be read and is only linked']);
  });

  it('lets the app do something between the pages it converts', async () => {
    let turn = 0;
    let going = true;
    const count = () => {
      turn++;
      if (going) setImmediate(count);
    };
    const readAt = new Set<number>();
    const pages = range(1, 200).map((i) => {
      const page = {
        id: `${i}`,
        title: `P${i}`,
        parentId: null,
        parentType: null,
        body: '<p>x</p>',
      };
      return Object.defineProperty(page, 'body', {
        get: () => {
          readAt.add(turn);
          return '<p>x</p>';
        },
      });
    });
    const { client } = make({});
    client.pages = async () => pages;
    setImmediate(count);
    await readConfluence({ client, choice: WHOLE, copyDir, pictureCache });
    going = false;
    expect(readAt.size).toBeGreaterThanOrEqual(200 / 8);
  });

  describe('file names', () => {
    const names = async (...titles: string[]) =>
      paths(
        await make({ pages: titles.map((t, i) => p(`${i + 1}`, t)) }).read(),
      );

    it('tells alike names apart', async () => {
      expect(
        await names('Release: 1/2?', 'Release_ 1_2_', 'API', 'api', 'Other'),
      ).toEqual([
        'API (3).md',
        'Other.md',
        'Release_ 1_2_ (1).md',
        'Release_ 1_2_ (2).md',
        'api (4).md',
      ]);
    });

    it('shortens a long title and keeps it whole as the title', async () => {
      const title = 'x'.repeat(255);
      const r = await make({ pages: [p('1', title)] }).read();
      expect(paths(r)).toEqual([`${'x'.repeat(80)} (1).md`]);
      expect(r.pages[0].title).toBe(title);
    });

    it('avoids names a computer or git keeps for itself', async () => {
      expect(await names('CON', '.git', '.attachments', 'Notes.md')).toEqual([
        'CON (1).md',
        'Notes.md (4).md',
        '_attachments.md',
        '_git.md',
      ]);
    });

    it('gives a page and its folder the same name', async () => {
      const r = await make({
        pages: [p('1', 'A?'), p('2', 'A_'), p('3', 'Child', '1')],
      }).read();
      expect(paths(r)).toContain('A_ (1).md');
      expect(paths(r)).toContain('A_ (1)/Child.md');
    });
  });

  it('points links at the copy, or at Confluence', async () => {
    const pages = [
      p('10', 'Top'),
      p('11', 'One', '10', link('Two words') + link('Outside', 'HB')),
      p('12', 'Two words', '10', link('One')),
      p('13', 'Outside', undefined, ''),
      p(
        '14',
        'Deep',
        '12',
        link('One') + link('Run it', 'OPS') + link('Never made'),
      ),
    ];
    const r = await make({ pages }).read(from('10', 'Top'));
    expect(textOf(r, '11')).toBe(
      `[Two words](<Two words.md>)\n\n[Outside](${urlOf('13')})\n`,
    );
    expect(textOf(r, '12')).toBe('[One](One.md)\n');
    expect(textOf(r, '14')).toBe(
      `[One](../One.md)\n\n[Run it](${SITE}/wiki/display/OPS/Run%20it)\n\n[Never made](${SITE}/wiki/display/HB/Never%20made)\n`,
    );
  });

  it('gives a page another name than an agent’s own, and links it by that', async () => {
    const { read } = make({
      pages: [
        p('10', 'CLAUDE'),
        p('11', 'Child', '10', link('CLAUDE')),
        p('12', 'agents', undefined, link('Child')),
      ],
    });
    const r = await read();
    expect(paths(r)).toEqual([
      'CLAUDE.page.md',
      'CLAUDE/Child.md',
      'agents.page.md',
    ]);
    const text = (i: number) => r.pages[i]!.text;
    expect(text(1)).toContain('](../CLAUDE.page.md)');
    expect(text(2)).toContain('](CLAUDE/Child.md)');
    expect(r.pages.map((x) => x.title)).toEqual(['CLAUDE', 'Child', 'agents']);
  });

  it('writes links that survive # and % in a name', async () => {
    const r = await make({
      pages: [
        p('10', 'A', undefined, link('C# 100%') + image('a#1.png')),
        p('11', 'C# 100%'),
      ],
      attachments: [
        { id: 'att1', pageId: '10', title: 'a#1.png', data: Buffer.from('x') },
      ],
    }).read();
    const text = textOf(r, '10')!;
    expect(text).toContain('](<C%23 100%25.md>)');
    expect(text).toContain('](.attachments/10-a%231.png)');
    expect(localTarget('A.md', 'C%23 100%25.md')).toBe('C# 100%.md');
    expect(paths(r)).toContain('C# 100%.md');
    expect([...r.wanted]).toEqual(['10-a#1.png']);
  });

  describe('restricted pages', () => {
    it('leaves one out with everything under it, and counts them', async () => {
      const r = await make({
        ...tree,
        restrictions: { '11': 'VIEW_RESTRICTED' },
      }).read();
      expect(paths(r)).toEqual([
        'Elsewhere.md',
        'Handbook.md',
        'Handbook/Guides/In a folder.md',
      ]);
      expect(r.leftOut).toBe(2);
    });

    it('does the same for a folder', async () => {
      const r = await make({
        ...tree,
        restrictions: { '20': 'VIEW_RESTRICTED' },
      }).read();
      expect(paths(r)).not.toContain('Handbook/Guides/In a folder.md');
      expect(r.leftOut).toBe(1);
    });

    it('copies a page that is only closed for editing', async () => {
      const r = await make({
        ...tree,
        restrictions: { '11': 'EDIT_RESTRICTED' },
      }).read();
      expect(r.pages).toHaveLength(5);
    });

    it.each(['10', '11'])(
      'refuses a chosen page at or under a restricted one (%s)',
      async (id) => {
        await expect(
          make({ ...tree, restrictions: { [id]: 'VIEW_RESTRICTED' } }).read(
            from('11', 'Architecture'),
          ),
        ).rejects.toThrow(/restricted/);
      },
    );

    it('treats a parent it cannot see, or cannot check, as restricted', async () => {
      const r = await make({
        pages: [
          p('10', 'Seen'),
          p('11', 'Orphan', '99'),
          p('12', 'Under it', '11'),
          { ...p('13', 'Embedded', '98'), parentType: 'embed' },
        ],
      }).read();
      expect(paths(r)).toEqual(['Seen.md']);
      expect(r.leftOut).toBe(3);
    });

    it('fails when a check fails', async () => {
      await expect(
        make({
          ...tree,
          before: (url) =>
            url.pathname.endsWith('/12/restriction-state')
              ? json({}, 500)
              : undefined,
        }).read(),
      ).rejects.toThrow(ConfluenceError);
    });

    it('does not let a left-out page show in a name', async () => {
      const r = await make({
        pages: [p('1', 'Plan?'), p('2', 'Plan_')],
        restrictions: { '2': 'VIEW_RESTRICTED' },
      }).read();
      expect(paths(r)).toEqual(['Plan_.md']);
    });
  });

  describe('pages that are gone', () => {
    const seen = (ids: number[]) => ids.map((id) => p(`${id}`, `P${id}`));

    it('accepts pages in the trash', async () => {
      await copied(range(100, 60));
      const pages = [
        ...seen(range(100, 20)),
        ...seen(range(120, 40)).map((x) => ({ ...x, status: 'trashed' })),
      ];
      expect((await make({ pages }).read()).pages).toHaveLength(20);
    });

    it('accepts pages moved out of the chosen part', async () => {
      await copied(range(10, 5));
      const moved = await make(tree).read(from('11', 'Architecture'));
      expect(moved.pages).toHaveLength(2);
    });

    it.each([
      [60, 13, true],
      [60, 10, false],
      [100, 15, false],
      [55, 11, false],
    ])('with %i copied and %i not found', async (all, lost, stops) => {
      await copied(range(100, all));
      const { read } = make({ pages: seen(range(100, all - lost)) });
      if (!stops) {
        expect((await read()).pages).toHaveLength(all - lost);
        return;
      }
      const e = await read().catch((x: unknown) => x);
      expect(e).toBeInstanceOf(PagesLostError);
      expect((e as PagesLostError).lost).toBe(lost);
      expect((await read(WHOLE, lost)).pages).toHaveLength(all - lost);
    });

    it('does not count the pages of another wiki', async () => {
      await fs.mkdir(copyDir, { recursive: true });
      await fs.writeFile(
        path.join(copyDir, 'a.md'),
        '---\nsource_url: https://dev.azure.com/x/_wiki/wikis/pages/5\n---\n\n',
      );
      const { read, requests } = make({ pages: seen([1]) });
      await read();
      expect(requests.some((r) => r.url.endsWith('/pages/5'))).toBe(false);
    });

    it('never takes an empty list as "all gone"', async () => {
      await copied([10]);
      await expect(make({}).read(WHOLE, 99)).rejects.toThrow(/no pages/);
      await fs.rm(copyDir, { recursive: true });
      expect((await make({}).read()).pages).toEqual([]);
    });

    it.each([60, 5])(
      'fails when the list leaves out a page that is still there (%i copied)',
      async (all) => {
        await copied(range(100, all));
        const { site, read } = make({ pages: seen(range(100, all)) });
        // the listing gives the first 3 and says there are no more
        site.before = (url) =>
          url.pathname.endsWith('/spaces/1/pages')
            ? json({
                results: site.pages.slice(0, 3).map((x) => ({
                  id: x.id,
                  title: x.title,
                  body: { storage: { value: '' } },
                })),
              })
            : undefined;
        await expect(read(WHOLE, 99)).rejects.toThrow(/part of the space/);
      },
    );

    it('accepts a page moved to another space', async () => {
      await copied([100, 101]);
      const pages = [...seen([100]), { ...p('101', 'P101'), spaceId: '2' }];
      expect((await make({ pages }).read()).pages).toHaveLength(1);
    });

    it('fails when the chosen page or space is gone', async () => {
      const gone = 'The chosen page is no longer in Confluence';
      await expect(make(tree).read(from('99', 'X'))).rejects.toThrow(gone);
      await expect(
        make({
          pages: [p('1', 'A'), { ...p('2', 'B'), status: 'trashed' }],
        }).read(from('2', 'B')),
      ).rejects.toThrow(gone);
      await expect(make({ spaces: [] }).read()).rejects.toThrow(
        /space can no longer be seen/,
      );
    });
  });

  describe('pictures', () => {
    const att = (id: string, pageId: string, title: string, version = 1) => ({
      id,
      pageId,
      title,
      version,
      data: Buffer.from(`${id} v${version}`) as Buffer | null,
    });
    const site = () => ({
      pages: [
        p('10', 'A', undefined, image('image.png')),
        p('11', 'B', '10', image('image.png') + image('map.svg')),
      ],
      attachments: [
        att('att1', '10', 'image.png'),
        att('att2', '11', 'image.png'),
        att('att3', '11', 'map.svg'),
      ],
    });
    const downloads = (requests: { url: string }[]) =>
      requests.filter((r) => r.url.endsWith('/download')).length;

    it('keeps the same name on two pages apart', async () => {
      const r = await make(site()).read();
      expect([...r.wanted].sort()).toEqual(['10-image.png', '11-image.png']);
      expect([...r.unviewable]).toEqual(['map.svg']);
      expect(textOf(r, '10')).toBe('![](.attachments/10-image.png)\n');
      expect(textOf(r, '11')).toBe(
        `![](../.attachments/11-image.png)\n\n![](${SITE}/wiki/download/attachments/11/map.svg)\n`,
      );
      expect(String(await r.picture('11-image.png'))).toBe('att2 v1');
      expect(await r.picture('nope.png')).toBeNull();
    });

    it('downloads only what is new and drops the old file', async () => {
      const first = make(site());
      await first.read();
      expect(downloads(first.requests)).toBe(2);
      const again = make(site());
      await again.read();
      expect(downloads(again.requests)).toBe(0);
      const s = site();
      s.attachments[0] = att('att1', '10', 'image.png', 2);
      const third = make(s);
      const r = await third.read();
      expect(downloads(third.requests)).toBe(1);
      expect(String(await r.picture('10-image.png'))).toBe('att1 v2');
      expect((await fs.readdir(pictureCache)).sort()).toEqual([
        'att1-v2',
        'att2-v1',
      ]);
    });

    it('goes on without a picture that fails or does not exist', async () => {
      const s = site();
      s.attachments[0].data = null;
      s.pages[0].body += image('never-attached.png');
      const r = await make(s).read();
      expect(r.pages).toHaveLength(2);
      expect(await r.picture('10-image.png')).toBeNull();
      expect(await r.picture('10-never-attached.png')).toBeNull();
      expect(r.wanted.has('10-image.png')).toBe(true);
      expect(r.wanted.has('10-never-attached.png')).toBe(true);
    });

    it('makes safe and different names of awkward ones', async () => {
      const awkward = [
        'a:b.png',
        'a_b.png',
        'A_B.png',
        `${'y'.repeat(240)}.png`,
      ];
      const r = await make({
        pages: [p('10', 'A', undefined, awkward.map(image).join(''))],
        attachments: awkward.map((t, i) => att(`att${i}`, '10', t)),
      }).read();
      const names = [...r.wanted];
      expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(4);
      for (const n of names) {
        expect(n).toMatch(/^10-[^:]{1,110}\.png$/);
        expect(await r.picture(n)).not.toBeNull();
      }
    });

    it('does not fetch the pictures of a left-out page', async () => {
      const { read, requests } = make({
        ...site(),
        restrictions: { '11': 'VIEW_RESTRICTED' },
      });
      expect([...(await read()).wanted]).toEqual(['10-image.png']);
      expect(requests.some((r) => r.url.includes('/11/attachments'))).toBe(
        false,
      );
    });

    it('writes only in its own folder', async () => {
      await make(site()).read();
      expect(await fs.readdir(tmp)).toEqual(['.mirror']);
      expect(await fs.readdir(path.join(tmp, '.mirror'))).toEqual([
        'confluence',
      ]);
    });
  });
});
