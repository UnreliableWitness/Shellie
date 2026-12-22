import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { RepoSchema, type Repo } from '../../shared/types';
import { readShelliePages, type ShelliePages } from '../brain/project/pages';
import { KnownRemotes, PagesShare, pageSettingsOf } from './pageSettings';

describe('PagesShare', () => {
  const none: ShelliePages = { project: null, repositories: new Map() };

  it('one read for the asks of one moment, per folder; a new one after clear or a while', async () => {
    let now = 0;
    const read = vi.fn(async (_dir: string) => none);
    const s = new PagesShare(read, () => now);
    await Promise.all([s.read('/a'), s.read('/a'), s.read('/b')]);
    await s.read('/a');
    expect(read.mock.calls).toEqual([['/a'], ['/b']]);
    // The brain changed: the next ask reads it as it is now.
    s.clear();
    await s.read('/a');
    expect(read).toHaveBeenCalledTimes(3);
    now += 1000;
    await s.read('/a');
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('does not keep a read that failed', async () => {
    const read = vi
      .fn<(dir: string) => Promise<ShelliePages>>()
      .mockRejectedValueOnce(new Error('busy'))
      .mockResolvedValue(none);
    const s = new PagesShare(read, () => 0);
    await expect(s.read('/a')).rejects.toThrow('busy');
    expect(await s.read('/a')).toBe(none);
  });
});

describe('pageSettingsOf: settings, none or unreadable', () => {
  const ADDRESS = 'https://github.com/acme/api';
  const API = 'wiki/shellie-repo-acme-api.md';
  const WEB = 'wiki/shellie-repo-acme-web.md';
  const page = (address: string, fields = '') =>
    `---\ntype: shellieRepository\naddress: ${address}\nrole: work\ndefaultBranch: main\n${fields}---\n\n# x\n`;
  const SET = 'setupCommands:\n  - make\n';
  const repo = (over: Partial<Repo> = {}) =>
    RepoSchema.parse({
      id: 'r1',
      name: 'api',
      path: '/api',
      baseBranch: 'main',
      connectionId: 'c1',
      configFound: false,
      ...over,
    }) as Repo;
  /** The asks of one app over a brain that holds `pages`; `remote` as git answers it. */
  const world = (
    pages: Record<string, string>,
    remote: () => Promise<string | null> = async () => ADDRESS,
    more: Partial<ShelliePages> = {},
  ) => {
    const now = { pages, more, remote };
    const git = vi.fn(() => now.remote());
    const known = new KnownRemotes();
    const seen: (string[] | null)[] = [];
    const of = pageSettingsOf({
      brainDirOf: (c) => (c === 'c1' ? '/brain' : null),
      seen: async (_repo, copy) => void seen.push(copy),
      remoteUrl: git,
      timeoutMs: 20,
      known,
      againMs: 1,
      pages: async () => ({
        project: null,
        repositories: new Map(Object.entries(now.pages)),
        ...now.more,
      }),
    });
    return { of, git, now, seen };
  };
  const failing = () => Promise.reject(new Error('git died'));
  const SENTENCE = "Shellie could not read api's settings in the project.";

  it('none without any git when no page has settings, whatever the remote does', async () => {
    const w = world(
      { [API]: page(ADDRESS), [WEB]: page('https://github.com/acme/web') },
      failing,
    );
    expect(await w.of(repo())).toBeNull();
    // Broken, but it plainly has no settings.
    w.now.pages = { [API]: page(ADDRESS).replace('role: work', 'role: boss') };
    expect(await w.of(repo())).toBeNull();
    expect(await w.of(repo({ connectionId: null }))).toBeNull();
    expect(w.git).not.toHaveBeenCalled();
  });

  it('settings of its own page; none when only other repositories have some', async () => {
    const w = world({ [API]: page(ADDRESS, SET) });
    expect(await w.of(repo())).toEqual({ setupCommands: ['make'] });
    w.now.pages = {
      [API]: page(ADDRESS),
      [WEB]: page('https://github.com/acme/web', SET),
    };
    expect(await w.of(repo())).toBeNull();
  });

  /** This computer saw the repository with settings on its page. */
  const marked = (over: Partial<Repo> = {}) =>
    repo({ pageSettingsSeen: { copy: [] }, ...over });

  it('a remote that cannot be read, or not in time, is unreadable for a repository that had settings, else none', async () => {
    const w = world({ [API]: page(ADDRESS, SET) }, failing);
    expect(await w.of(repo())).toBeNull();
    expect(await w.of(marked())).toEqual({
      unreadable: `${SENTENCE} Its remote could not be read.`,
    });
    w.now.remote = () => new Promise(() => {});
    expect(await w.of(repo())).toBeNull();
    expect(await w.of(marked())).toEqual({
      unreadable: `${SENTENCE} Its remote could not be read in time.`,
    });
  });

  it('a remote that was read before, or that a person confirmed, stands in', async () => {
    const w = world({ [API]: page(ADDRESS, SET) });
    await w.of(repo());
    w.now.remote = failing;
    expect(await w.of(repo())).toEqual({ setupCommands: ['make'] });
    // Known to be another repository: the page with settings is not its.
    const other = world(
      { [API]: page(ADDRESS, SET) },
      async () => 'https://github.com/acme/web',
    );
    expect(await other.of(repo({ name: 'web' }))).toBeNull();
    other.now.remote = failing;
    expect(await other.of(repo({ name: 'web' }))).toBeNull();
    const fork = world({ [API]: page(ADDRESS, SET) }, failing);
    expect(
      await fork.of(repo({ acceptedRemote: 'github.com/me/api' })),
    ).toEqual({
      setupCommands: ['make'],
    });
  });

  it('a folder without a remote has no page', async () => {
    const w = world({ [API]: page(ADDRESS, SET) }, async () => null);
    expect(await w.of(repo())).toBeNull();
  });

  it('a page that does not fit its form is unreadable with the problem, for its own repository only', async () => {
    const w = world({ [API]: page(ADDRESS, 'setupCommands: make\n') });
    expect(await w.of(repo())).toEqual({
      unreadable: `${SENTENCE} Setup commands must be a list.`,
    });
    w.now.remote = async () => 'https://github.com/acme/web';
    expect(await w.of(repo({ id: 'r2', name: 'web' }))).toBeNull();
  });

  it('front matter that is not YAML, an emptied page and a page that cannot be opened are unreadable', async () => {
    const w = world({ [API]: page(ADDRESS, 'setupCommands: [make\n') });
    expect(await w.of(repo())).toMatchObject({
      unreadable: expect.stringContaining(
        `${SENTENCE} The top of the page is broken`,
      ),
    });
    w.now.pages = { [API]: '' };
    expect(await w.of(repo())).toMatchObject({
      unreadable: expect.stringContaining(SENTENCE),
    });
    w.now.pages = {};
    w.now.more = { unread: [API] };
    expect(await w.of(repo())).toEqual({
      unreadable: `${SENTENCE} Its page could not be opened.`,
    });
  });

  it('a page under another name that held its settings before is still its when it breaks', async () => {
    const OLD = 'wiki/shellie-repo-old.md';
    const w = world({}, undefined, { unread: [OLD] });
    expect(await w.of(marked())).toHaveProperty('unreadable');
    expect(await w.of(repo())).toBeNull();
    expect(w.seen).toEqual([]);
  });

  it('remembers the settings and their copy list, and forgets them only when the pages and the remote read well', async () => {
    const w = world({ [API]: page(ADDRESS, 'copyFiles: [.env]\n') });
    await w.of(repo());
    expect(w.seen).toEqual([['.env']]);
    // Without a copy list on the page it is empty.
    w.now.pages = { [API]: page(ADDRESS, SET) };
    await w.of(marked());
    expect(w.seen.at(-1)).toEqual([]);
    const n = w.seen.length;
    w.now.remote = failing;
    await w.of(marked({ id: 'r9' }));
    w.now.pages = { [API]: page(ADDRESS, 'setupCommands: make\n') };
    await w.of(marked());
    w.now.more = { folderUnread: true };
    await w.of(marked());
    expect(w.seen).toHaveLength(n);
    // The settings left the page.
    w.now.more = {};
    w.now.pages = { [API]: page(ADDRESS) };
    expect(await w.of(marked())).toBeNull();
    expect(w.seen.at(-1)).toBeNull();
  });

  it('a page that had settings and is gone is read once more after a moment before it counts as none', async () => {
    const w = world({});
    const back = page(ADDRESS, SET);
    // git replaces the file in a sync: gone on the first read, back on the next.
    const read = vi
      .fn<() => Promise<ShelliePages>>()
      .mockResolvedValueOnce({ project: null, repositories: new Map() })
      .mockResolvedValue({
        project: null,
        repositories: new Map([[API, back]]),
      });
    const of = pageSettingsOf({
      brainDirOf: () => '/brain',
      seen: async (_repo, copy) => void w.seen.push(copy),
      remoteUrl: async () => ADDRESS,
      againMs: 1,
      pages: read,
    });
    expect(await of(marked())).toEqual({ setupCommands: ['make'] });
    expect(read).toHaveBeenCalledTimes(2);
    expect(w.seen).toEqual([[]]);
    // Gone for good: none on the second read, and only then forgotten.
    read.mockReset();
    read.mockResolvedValue({ project: null, repositories: new Map() });
    expect(await of(marked())).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    expect(w.seen.at(-1)).toBeNull();
    // A repository that never had settings is not read twice.
    read.mockClear();
    expect(await of(repo())).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('pages that cannot be listed are unreadable for a repository that had settings, else none', async () => {
    const w = world({}, undefined, { folderUnread: true });
    expect(await w.of(repo())).toBeNull();
    expect(await w.of(marked())).toEqual({
      unreadable: `${SENTENCE} The brain's pages could not be opened.`,
    });
  });

  it('several repositories asked together read the pages once', async () => {
    const read = vi.fn(async (_dir: string) => ({
      project: null,
      repositories: new Map([[API, page(ADDRESS, SET)]]),
    }));
    const of = pageSettingsOf({
      brainDirOf: () => '/brain',
      remoteUrl: async () => ADDRESS,
      pages: new PagesShare(read).read,
    });
    await Promise.all(['a', 'b', 'c'].map((id) => of(repo({ id }))));
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('readShelliePages tells a page it cannot open, and a brain that is gone, from no pages', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-pages-'));
    expect(await readShelliePages(dir)).toEqual({
      project: null,
      repositories: new Map(),
    });
    // A folder under a page's name cannot be read as a file, on every system.
    mkdirSync(path.join(dir, API), { recursive: true });
    expect((await readShelliePages(dir)).unread).toEqual([API]);
    rmSync(dir, { recursive: true });
    expect((await readShelliePages(dir)).folderUnread).toBe(true);
    // A file where the wiki folder should be.
    mkdirSync(dir);
    writeFileSync(path.join(dir, 'wiki'), '');
    expect((await readShelliePages(dir)).folderUnread).toBe(true);
  });
});
