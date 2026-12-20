import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitClient, GitError } from '../../services/GitClient';
import { fakeGithub, type FakeAnswer } from '../../test-helpers/fakeGithub';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { TrackerNoWikiPages } from '../TrackerError';
import { GitHubClient } from './GitHubClient';
import { githubWiki, pageFileOf, pagePathOf } from './wiki';

afterEach(cleanupTempRepos);

type Run = GitClient['run'];
type Call = { args: string[]; env: Record<string, string> };

describe('page paths', () => {
  it.each([
    ['Home.md', '/Home'],
    ['My-Page.md', '/My Page'],
    ['Folder-A/My-Page.md', '/Folder-A/My Page'],
    ['Één-Überblick.md', '/Één Überblick'],
    ['v1.2-notes.md', '/v1.2 notes'],
  ])('maps %s to %s and back', (file, page) => {
    expect(pagePathOf(file)).toBe(page);
    expect(pageFileOf(page)).toBe(file);
  });
  it('reads .markdown files too', () => {
    expect(pagePathOf('Old-Page.markdown')).toBe('/Old Page');
  });
});

describe('githubWiki', () => {
  /** A colleague's clone of the wiki, and the bare repository that stands in for `web.wiki.git`. */
  let colleague: string;
  let bare: string;
  let dir: string;
  let clone: string;
  let time: number;
  let calls: Call[];
  let before: (args: string[]) => void;
  let hasWiki: boolean;

  const real = new GitClient();
  const run: Run = (cwd, args, opts) => {
    calls.push({ args, env: opts?.env ?? {} });
    before(args);
    return real.run(cwd, args, opts);
  };
  const make = (over: { run?: Run; remoteUrl?: string; now?: boolean } = {}) =>
    githubWiki(
      new GitHubClient(
        async () => 'secret-token',
        fakeGithub({}, undefined, (_m, p) =>
          p === '/repos/acme/web'
            ? { body: { has_wiki: hasWiki } }
            : p === '/repos/acme/api'
              ? { body: { has_wiki: false } }
              : undefined,
        ).fetch,
      ),
      { owner: 'acme', repos: async () => ['web', 'api', 'gone'] },
      async () => 'dries',
      {
        git: { run: over.run ?? run },
        dir,
        token: async () => 'secret-token',
        remoteUrl: () => over.remoteUrl ?? bare,
        now: () => time,
      },
    );
  const push = (name: string, text: string) => {
    commitFile(colleague, name, text);
    git(colleague, 'push', '-q', 'origin', 'main');
  };
  const later = () => {
    time += 60_000;
  };
  const save = (
    wiki: ReturnType<typeof make>,
    page: string,
    text: string,
    etag: string | null,
  ) =>
    wiki.saveWikiPage('web', 'web', page, text, { etag, comment: 'By a bot' });
  const onRemote = (file: string) => git(bare, 'show', `main:${file}`);

  beforeEach(() => {
    colleague = makeRepo('wiki');
    mkdirSync(path.join(colleague, 'Guides'));
    commitFile(colleague, 'Home.md', 'Welcome\n');
    commitFile(colleague, 'My-Page.md', 'one\r\ntwo\n');
    commitFile(colleague, 'Guides/Set-up.markdown', 'Set up\n');
    commitFile(colleague, 'picture.png', 'x');
    bare = addOrigin(colleague);
    git(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    dir = path.join(path.dirname(colleague), 'github-wikis');
    clone = path.join(dir, 'acme', 'web');
    time = 1_000_000;
    calls = [];
    before = () => undefined;
    hasWiki = true;
  });

  it('gives the repositories whose wiki is on, without one that is gone', async () => {
    expect(await make().wikis('web')).toEqual([
      {
        id: 'web',
        name: 'web wiki',
        type: 'codeWiki',
        repositoryId: 'web',
        version: 'master',
        mappedPath: '/',
        gitUrl: bare,
      },
    ]);
  });

  it('gives one repository’s wiki with one request, as the list has it', async () => {
    const about: Record<string, FakeAnswer> = {
      on: { body: { has_wiki: true, permissions: { push: true } } },
      off: { body: { has_wiki: false } },
      archived: { body: { has_wiki: true, archived: true } },
      'read-only': { body: { has_wiki: true, permissions: { push: false } } },
      failing: { status: 500, body: { message: 'Oops' } },
    };
    const gh = fakeGithub({}, undefined, (_m, p) => {
      const repo = /^\/repos\/acme\/([\w-]+)$/.exec(p)?.[1];
      return repo ? about[repo] : undefined;
    });
    const repos = [...Object.keys(about), 'gone'];
    const wiki = githubWiki(
      new GitHubClient(async () => 'secret-token', gh.fetch),
      { owner: 'acme', repos: async () => repos },
      async () => 'dries',
      { git: { run }, dir, token: async () => 'secret-token' },
    );
    const all = await wiki.wikis('acme');
    expect(all.map((w) => [w.id, w.unusable])).toEqual([
      ['on', undefined],
      ['archived', 'This repository is archived, so its wiki cannot change.'],
      [
        'read-only',
        "Your GitHub sign-in may not change this repository's wiki.",
      ],
      ['failing', expect.any(String)],
    ]);
    for (const repo of repos) {
      gh.calls.length = 0;
      expect(await wiki.wiki!('acme', repo)).toEqual(
        all.find((w) => w.id === repo) ?? null,
      );
      expect(gh.calls.map((c) => c.path)).toEqual([`/repos/acme/${repo}`]);
    }
  });

  it('a refused sign-in fails the read of one wiki too', async () => {
    const gh = fakeGithub({ 'GET /repos/acme/web': { status: 401 } });
    const wiki = githubWiki(
      new GitHubClient(async () => 'secret-token', gh.fetch),
      { owner: 'acme', repos: async () => ['web'] },
      async () => 'dries',
      { git: { run }, dir, token: async () => 'secret-token' },
    );
    await expect(wiki.wiki!('acme', 'web')).rejects.toThrow(
      'GitHub rejected the token',
    );
  });

  it('lists the pages and reads them as they are', async () => {
    const wiki = make();
    expect(await wiki.wikiPages('web', 'web')).toEqual([
      {
        path: '/Guides/Set up',
        gitItemPath: '/Guides/Set-up.markdown',
        isParent: false,
      },
      { path: '/Home', gitItemPath: '/Home.md', isParent: false },
      { path: '/My Page', gitItemPath: '/My-Page.md', isParent: false },
      { path: '/README', gitItemPath: '/README.md', isParent: false },
    ]);
    const page = await wiki.wikiPage('web', 'web', '/My Page');
    expect(page).toEqual({
      path: '/My Page',
      content: 'one\r\ntwo\n',
      etag: git(colleague, 'rev-parse', 'HEAD:My-Page.md').trim(),
      url: 'https://github.com/acme/web/wiki/My-Page',
    });
    // A hyphen and a space are the same page on GitHub.
    expect(await wiki.wikiPage('web', 'web', '/My-Page')).toEqual(page);
    expect(await wiki.wikiPage('web', 'web', '/Nope')).toBeNull();
  });

  it('keeps the token out of the arguments and the clone', async () => {
    await make().wikiPages('web', 'web');
    const cloned = calls.find((c) => c.args.includes('clone'))!;
    expect(Object.values(cloned.env).join('\n')).toContain(
      Buffer.from('x-access-token:secret-token').toString('base64'),
    );
    expect(JSON.stringify(calls.map((c) => c.args))).not.toContain('secret');
    expect(
      readFileSync(path.join(clone, '.git', 'config'), 'utf8'),
    ).not.toMatch(/secret|extraheader/i);
  });

  it('fetches once for a run of reads, and again later', async () => {
    const wiki = make();
    await wiki.wikiPages('web', 'web');
    await wiki.wikiPage('web', 'web', '/Home');
    expect(calls.filter((c) => c.args.includes('fetch'))).toHaveLength(0);
    push('Home.md', 'Hello\n');
    later();
    expect((await wiki.wikiPage('web', 'web', '/Home'))?.content).toBe(
      'Hello\n',
    );
  });

  it('reads every page of a run with one git process, from one fetch', async () => {
    const texts: Record<string, string> = { '/Één Überblick': 'Één — ✓\n' };
    for (let i = 0; i < 8; i++) texts[`/Page ${i}`] = `Page ${i}\n`.repeat(i);
    for (const [page, text] of Object.entries(texts))
      commitFile(colleague, pageFileOf(page), text);
    git(colleague, 'push', '-q', 'origin', 'main');
    const wiki = make();
    const catFiles = () => calls.filter((c) => c.args.includes('cat-file'));
    const pages = await wiki.wikiPages('web', 'web');
    // As a run reads them: a few at once, each waiting its turn on the clone.
    const read = await Promise.all(
      pages.map((p) => wiki.wikiPage('web', 'web', p.path)),
    );
    expect(catFiles()).toHaveLength(1);
    for (const [page, text] of Object.entries(texts)) {
      const got = read.find((r) => r?.path === page);
      expect(got?.content).toBe(text);
      expect(got?.etag).toBe(
        git(colleague, 'rev-parse', `HEAD:${pageFileOf(page)}`).trim(),
      );
    }
    expect(read.find((r) => r?.path === '/My Page')?.content).toBe(
      'one\r\ntwo\n',
    );

    push('Home.md', 'Hello\n');
    time += 10_000;
    expect((await wiki.wikiPage('web', 'web', '/Home'))?.content).toBe(
      'Hello\n',
    );
    expect(catFiles()).toHaveLength(2);
  });

  it('makes the clone again when a page’s text is gone from it', async () => {
    const wiki = make();
    await wiki.wikiPages('web', 'web');
    push('New.md', 'New\n');
    later();
    await wiki.wikiPages('web', 'web');
    // A small fetch leaves its objects loose.
    const blob = git(colleague, 'rev-parse', 'HEAD:New.md').trim();
    rmSync(
      path.join(clone, '.git', 'objects', blob.slice(0, 2), blob.slice(2)),
    );
    expect((await wiki.wikiPage('web', 'web', '/New'))?.content).toBe('New\n');
    expect(calls.filter((c) => c.args.includes('clone'))).toHaveLength(2);
  });

  it('a fresh read fetches, however short ago the last one was', async () => {
    const wiki = make();
    await wiki.wikiPages('web', 'web');
    push('Home.md', 'Hello\n');
    expect((await wiki.wikiPage('web', 'web', '/Home'))?.content).toBe(
      'Welcome\n',
    );
    const fresh = await wiki.wikiPage('web', 'web', '/Home', { fresh: true });
    expect(fresh?.content).toBe('Hello\n');
  });

  it('saves a page as a commit by the person', async () => {
    const wiki = make();
    const page = await wiki.wikiPage('web', 'web', '/My Page');
    expect(await save(wiki, '/My Page', 'changed é\n', page!.etag)).toEqual({
      saved: true,
      url: 'https://github.com/acme/web/wiki/My-Page',
    });
    expect(onRemote('My-Page.md')).toBe('changed é\n');
    expect(git(bare, 'log', '-1', '--format=%an <%ae> %s', 'main').trim()).toBe(
      'dries <bot@shellie.invalid> By a bot',
    );
    // Nothing else moved with it.
    expect(
      git(bare, 'diff', '--name-only', 'main~1', 'main').trim().split('\n'),
    ).toEqual(['My-Page.md']);
    expect((await wiki.wikiPage('web', 'web', '/My Page'))?.content).toBe(
      'changed é\n',
    );
  });

  it('saves into the file a page has, and makes new ones', async () => {
    const wiki = make();
    const page = await wiki.wikiPage('web', 'web', '/Guides/Set up');
    await save(wiki, '/Guides/Set up', 'new\n', page!.etag);
    expect(onRemote('Guides/Set-up.markdown')).toBe('new\n');
    expect(await save(wiki, '/Één Überblick', 'hi\n', null)).toEqual({
      saved: true,
      url: `https://github.com/acme/web/wiki/${encodeURIComponent('Één-Überblick')}`,
    });
    expect(onRemote('Één-Überblick.md')).toBe('hi\n');
    expect((await wiki.wikiPage('web', 'web', '/Één Überblick'))?.content).toBe(
      'hi\n',
    );
  });

  it('saves nothing over a page that changed, is there already or is gone', async () => {
    const wiki = make();
    const page = await wiki.wikiPage('web', 'web', '/Home');
    push('Home.md', 'By a colleague\n');
    expect(await save(wiki, '/Home', 'Mine\n', page!.etag)).toEqual({
      saved: false,
    });
    expect(await save(wiki, '/home', 'Mine\n', null)).toEqual({ saved: false });
    expect(await save(wiki, '/Gone', 'Mine\n', page!.etag)).toEqual({
      saved: false,
    });
    expect(onRemote('Home.md')).toBe('By a colleague\n');
  });

  it('is a conflict when another computer pushes first', async () => {
    const wiki = make();
    const page = await wiki.wikiPage('web', 'web', '/Home');
    before = (args) => {
      if (!args.includes('push')) return;
      before = () => undefined;
      push('Home.md', 'First\n');
    };
    expect(await save(wiki, '/Home', 'Second\n', page!.etag)).toEqual({
      saved: false,
    });
    expect(onRemote('Home.md')).toBe('First\n');
    const now = await wiki.wikiPage('web', 'web', '/Home');
    expect(now?.content).toBe('First\n');
    expect(await save(wiki, '/Home', 'Second\n', now!.etag)).toMatchObject({
      saved: true,
    });
  });

  it('does not bring back what a colleague just removed from the history', async () => {
    const wiki = make();
    const page = await wiki.wikiPage('web', 'web', '/Home');
    before = (args) => {
      if (!args.includes('push')) return;
      before = () => undefined;
      git(colleague, 'push', '-q', '--force', 'origin', 'HEAD~1:main');
    };
    expect(await save(wiki, '/Home', 'Mine\n', page!.etag)).toEqual({
      saved: false,
    });
    expect(git(bare, 'rev-parse', 'main')).toBe(
      git(colleague, 'rev-parse', 'HEAD~1'),
    );
  });

  it.each([
    '',
    '/',
    '/../x',
    '/..',
    '/./x',
    '/.git/x',
    '/.GIT/x',
    '/git~1/x',
    '//x',
    '/a//b',
    '/a/',
    '/a\\b',
    '/a\0' + '0 0000000000000000000000000000000000000000\tHome.md',
    // A page used as a folder: git would drop Home.md for it.
    '/Home.md/Setup',
  ])('refuses a page that cannot be one file of its own: %j', async (page) => {
    const head = git(bare, 'rev-parse', 'main');
    await expect(save(make(), page, 'x\n', null)).rejects.toMatchObject({
      name: 'TrackerError',
      kind: 'http',
      message: expect.stringContaining('cannot have a page'),
    });
    expect(git(bare, 'rev-parse', 'main')).toBe(head);
  });

  it('reads a page that is not UTF-8 but never writes it', async () => {
    writeFileSync(
      path.join(colleague, 'Old.md'),
      Buffer.from('caf\u00e9\n', 'latin1'),
    );
    git(colleague, 'add', 'Old.md');
    git(colleague, 'commit', '-q', '-m', 'old');
    git(colleague, 'push', '-q', 'origin', 'main');
    const wiki = make();
    const page = await wiki.wikiPage('web', 'web', '/Old');
    expect(page?.content).toMatch(/^caf/);
    const head = git(bare, 'rev-parse', 'main');
    await expect(
      save(wiki, '/Old', `${page!.content}more\n`, page!.etag),
    ).rejects.toMatchObject({
      kind: 'http',
      message: expect.stringContaining('not UTF-8'),
    });
    expect(git(bare, 'rev-parse', 'main')).toBe(head);
  });

  it('takes saves at once in turn', async () => {
    const wiki = make();
    const page = await wiki.wikiPage('web', 'web', '/Home');
    // Two trackers (a project saved again) share the clone, and so the queue.
    const other = make();
    const got = await Promise.all([
      save(wiki, '/Home', 'A\n', page!.etag),
      save(other, '/Home', 'B\n', page!.etag),
      save(other, '/New', 'C\n', null),
    ]);
    expect(got.map((g) => g.saved)).toEqual([true, false, true]);
    expect(onRemote('Home.md')).toBe('A\n');
    expect(onRemote('New.md')).toBe('C\n');
  });

  it('says a page without changes is saved, with no commit', async () => {
    const wiki = make();
    const page = await wiki.wikiPage('web', 'web', '/Home');
    const head = git(bare, 'rev-parse', 'main');
    expect(await save(wiki, '/Home', 'Welcome\n', page!.etag)).toMatchObject({
      saved: true,
    });
    expect(git(bare, 'rev-parse', 'main')).toBe(head);
  });

  it('tells a wiki without pages from one that is switched off', async () => {
    const wiki = make({ remoteUrl: path.join(path.dirname(bare), 'none.git') });
    const empty = await wiki.wikiPages('web', 'web').catch((e: unknown) => e);
    expect(empty).toBeInstanceOf(TrackerNoWikiPages);
    expect(empty).toMatchObject({
      kind: 'http',
      message: "This repository's wiki has no pages yet.",
    });
    hasWiki = false;
    await expect(wiki.wikiPages('web', 'web')).rejects.toThrow(
      "This repository's wiki is switched off.",
    );
  });

  it('says a wiki with pages in other formats only has no Markdown pages', async () => {
    const other = makeRepo('adoc');
    git(other, 'mv', 'README.md', 'Home.asciidoc');
    git(other, 'commit', '-q', '-m', 'AsciiDoc');
    const origin = addOrigin(other);
    // Without it the bare repository's HEAD is this computer's `init.defaultBranch`.
    git(origin, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    const e = await make({ remoteUrl: origin })
      .wikiPages('web', 'web')
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(TrackerNoWikiPages);
    expect(e).toMatchObject({
      message: "This repository's wiki has no Markdown pages.",
    });
  });

  it('reads a wiki also where git gives a clone’s remote another name', async () => {
    const config = path.join(path.dirname(bare), 'gitconfig');
    writeFileSync(config, '[clone]\n\tdefaultRemoteName = upstream\n');
    vi.stubEnv('GIT_CONFIG_GLOBAL', config);
    try {
      expect(await make().wikiPages('web', 'web')).toHaveLength(4);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('says a remote without a commit has no pages, and reads the first one later', async () => {
    const root = path.dirname(bare);
    git(root, 'init', '-q', '--bare', '-b', 'main', 'fresh.git');
    const fresh = path.join(root, 'fresh.git');
    const wiki = make({ remoteUrl: fresh });
    await expect(wiki.wikiPages('web', 'web')).rejects.toThrow('no pages yet');
    git(colleague, 'push', '-q', fresh, 'main');
    expect(await wiki.wikiPages('web', 'web')).toHaveLength(4);
  });

  it.each([
    [
      'remote: Repository not found.\nfatal: repository x not found',
      'http',
      'no pages yet',
    ],
    [
      "fatal: unable to access 'https://github.com/a/b/': Could not resolve host: github.com",
      'unreachable',
      'Could not reach GitHub',
    ],
    [
      "fatal: Authentication failed for 'https://github.com/a/b/'",
      'unauthorized',
      'rejected the token',
    ],
    [
      "fatal: unable to access 'https://github.com/a/b/': The requested URL returned error: 429",
      'http',
      'request limit is reached',
    ],
    [
      "remote: The 'acme' organization has enabled or enforced SAML SSO.\nfatal: unable to access 'https://github.com/a/b/': The requested URL returned error: 403",
      'unauthorized',
      'Authorise this token',
    ],
    [
      "fatal: unable to access 'https://github.com/a/b/': The requested URL returned error: 403",
      'http',
      'could not be read',
    ],
    ['fatal: no space left on device', 'http', 'no space left'],
  ])('says what git said: %s', async (stderr, kind, message) => {
    const wiki = make({
      run: async (_cwd, args) => {
        throw new GitError(args, stderr, 128);
      },
    });
    const e = await wiki.wikiPages('web', 'web').catch((x: unknown) => x);
    expect(e).toMatchObject({
      kind,
      message: expect.stringContaining(message),
    });
  });

  it.each([
    [
      'no write access',
      "remote: Permission to acme/web.wiki.git denied to dries.\nfatal: unable to access 'https://github.com/acme/web.wiki.git/': The requested URL returned error: 403",
      'could not be written. GitHub said: Permission to acme/web.wiki.git denied to dries.',
    ],
    [
      'an archived repository',
      "remote: This repository was archived so it is read-only.\nfatal: unable to access 'https://github.com/acme/web.wiki.git/': The requested URL returned error: 403",
      'could not be written. GitHub said: This repository was archived',
    ],
    [
      'no reason',
      "fatal: unable to access 'https://github.com/acme/web.wiki.git/': The requested URL returned error: 403",
      'could not be written. GitHub refused it.',
    ],
  ])(
    'does not blame the sign-in for a refused push: %s',
    async (_what, stderr, message) => {
      const wiki = make({
        run: (cwd, args, opts) =>
          args.includes('push')
            ? Promise.reject(new GitError(args, stderr, 128))
            : run(cwd, args, opts),
      });
      const page = await wiki.wikiPage('web', 'web', '/Home');
      await expect(
        save(wiki, '/Home', 'x\n', page!.etag),
      ).rejects.toMatchObject({
        kind: 'http',
        status: 403,
        message: expect.stringContaining(message),
      });
      // The commit that never left is not read back as a page.
      expect((await wiki.wikiPage('web', 'web', '/Home'))?.content).toBe(
        'Welcome\n',
      );
    },
  );

  it('keeps the clone when the network is down', async () => {
    const wiki = make();
    await wiki.wikiPages('web', 'web');
    later();
    const down = make({
      run: async (_cwd, args) => {
        throw new GitError(args, 'fatal: Could not resolve host: x', 128);
      },
    });
    await expect(down.wikiPages('web', 'web')).rejects.toMatchObject({
      kind: 'unreachable',
    });
    expect(existsSync(path.join(clone, '.git', 'HEAD'))).toBe(true);
  });

  it.each([
    ['no HEAD', () => rmSync(path.join(clone, '.git', 'HEAD'))],
    [
      'no objects',
      () =>
        rmSync(path.join(clone, '.git', 'objects'), {
          recursive: true,
          force: true,
        }),
    ],
    [
      'no .git',
      () => rmSync(path.join(clone, '.git'), { recursive: true, force: true }),
    ],
  ])('recovers from a broken clone: %s', async (_what, broken) => {
    const wiki = make();
    const page = await wiki.wikiPage('web', 'web', '/Home');
    broken();
    later();
    expect(await wiki.wikiPages('web', 'web')).toHaveLength(4);
    expect(await save(wiki, '/Home', 'Saved\n', page!.etag)).toMatchObject({
      saved: true,
    });
    expect(git(bare, 'diff', '--name-only', 'main~1', 'main').trim()).toBe(
      'Home.md',
    );
  });

  it('never touches a repository around a broken clone', async () => {
    // The data folder inside a person's own repository (a home folder kept in git).
    const around = path.dirname(dir);
    const wiki = make();
    await wiki.wikiPages('web', 'web');
    // It has an origin with a default branch too, so git that strays there would succeed.
    git(around, 'init', '-q', '-b', 'main');
    git(around, 'remote', 'add', 'origin', bare);
    git(around, 'fetch', '-q', 'origin');
    git(around, 'remote', 'set-head', 'origin', 'main');
    git(around, 'reset', '-q', 'origin/main');
    writeFileSync(path.join(around, 'mine.txt'), 'committed');
    git(around, 'add', 'mine.txt');
    writeFileSync(path.join(around, 'mine.txt'), 'not committed');
    rmSync(path.join(clone, '.git', 'HEAD'));
    later();
    expect(await wiki.wikiPages('web', 'web')).toHaveLength(4);
    // Read from a new clone, not from the repository around it.
    expect(existsSync(path.join(clone, '.git', 'HEAD'))).toBe(true);
    expect(readFileSync(path.join(around, 'mine.txt'), 'utf8')).toBe(
      'not committed',
    );
  });

  it('makes the clone again when a page’s text is missing from it', async () => {
    const wiki = make();
    await wiki.wikiPages('web', 'web');
    let failed = false;
    before = (args) => {
      if (failed || !args.includes('cat-file')) return;
      // The batch read fails, and so does the page's own read after it.
      if (args.includes('blob')) failed = true;
      throw new GitError(args, 'fatal: git cat-file: bad file', 128);
    };
    expect((await wiki.wikiPage('web', 'web', '/Home'))?.content).toBe(
      'Welcome\n',
    );
    expect(calls.filter((c) => c.args.includes('clone'))).toHaveLength(2);
  });

  it('reads the pages one by one when the wiki is too big for one git answer', async () => {
    push('Other.md', 'Other\n');
    const wiki = make();
    await wiki.wikiPages('web', 'web');
    before = (args) => {
      if (args.includes('--batch'))
        throw new Error('stdout maxBuffer length exceeded');
    };
    expect((await wiki.wikiPage('web', 'web', '/Home'))?.content).toBe(
      'Welcome\n',
    );
    expect((await wiki.wikiPage('web', 'web', '/Other'))?.content).toBe(
      'Other\n',
    );
    expect((await wiki.wikiPage('web', 'web', '/Home'))?.content).toBe(
      'Welcome\n',
    );
    expect(calls.filter((c) => c.args.includes('clone'))).toHaveLength(1);
    expect(calls.filter((c) => c.args.includes('--batch'))).toHaveLength(1);
    expect(calls.filter((c) => c.args.includes('blob'))).toHaveLength(2);
  });

  it('lists, reads and saves beside a page name Windows cannot hold, and that page', async () => {
    // Made from objects, so this test runs on Windows too.
    const blob = git(colleague, 'rev-parse', 'HEAD:Home.md').trim();
    const ntfs = ['-c', 'core.protectNTFS=false'];
    const odd = 'What-is-this?.md';
    git(
      colleague,
      ...ntfs,
      'update-index',
      '--add',
      '--cacheinfo',
      `100644,${blob},${odd}`,
    );
    const tree = git(colleague, ...ntfs, 'write-tree').trim();
    const commit = git(
      colleague,
      'commit-tree',
      tree,
      '-p',
      'HEAD',
      '-m',
      'odd',
    ).trim();
    git(colleague, 'push', '-q', 'origin', `${commit}:refs/heads/main`);

    const wiki = make();
    expect((await wiki.wikiPages('web', 'web')).map((p) => p.path)).toContain(
      '/What is this?',
    );
    const page = await wiki.wikiPage('web', 'web', '/What is this?');
    expect(page).toMatchObject({
      content: 'Welcome\n',
      url: 'https://github.com/acme/web/wiki/What-is-this%3F',
    });
    const home = await wiki.wikiPage('web', 'web', '/Home');
    expect(await save(wiki, '/Home', 'Hello\n', home!.etag)).toMatchObject({
      saved: true,
    });
    expect(onRemote(odd)).toBe('Welcome\n');
    expect(
      await save(wiki, '/What is this?', 'A wiki\n', page!.etag),
    ).toMatchObject({ saved: true });
    expect(onRemote(odd)).toBe('A wiki\n');
    expect(onRemote('Home.md')).toBe('Hello\n');
    // No page is ever a file on this computer, and a save leaves no index behind.
    expect(readdirSync(clone)).toEqual(['.git']);
    expect(
      readdirSync(path.join(clone, '.git')).filter((n) => n.includes('index')),
    ).toEqual([]);
  });

  it('keeps line endings, also where git is set to convert them', async () => {
    const config = path.join(path.dirname(bare), 'gitconfig');
    writeFileSync(config, '[core]\n\tautocrlf = true\n\tsafecrlf = false\n');
    vi.stubEnv('GIT_CONFIG_GLOBAL', config);
    try {
      const wiki = make();
      const before = git(bare, 'rev-parse', 'main:My-Page.md');
      const home = await wiki.wikiPage('web', 'web', '/Home');
      await save(wiki, '/Home', 'Hello\n', home!.etag);
      expect(git(bare, 'rev-parse', 'main:My-Page.md')).toBe(before);
      const page = await wiki.wikiPage('web', 'web', '/My Page');
      expect(page?.content).toBe('one\r\ntwo\n');
      await save(wiki, '/My Page', 'one\r\nthree\r\n', page!.etag);
      expect(onRemote('My-Page.md')).toBe('one\r\nthree\r\n');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('follows a wiki whose history was replaced', async () => {
    const wiki = make();
    await wiki.wikiPages('web', 'web');
    git(colleague, 'reset', '-q', '--hard', 'HEAD~4');
    commitFile(colleague, 'Home.md', 'Again\n');
    git(colleague, 'push', '-q', '--force', 'origin', 'main');
    later();
    expect((await wiki.wikiPages('web', 'web')).map((p) => p.path)).toEqual([
      '/Home',
      '/README',
    ]);
  });

  it('never makes a path out of a name that is no repository’s', async () => {
    for (const id of ['..', '../x', 'a/b', ''])
      await expect(make().wikiPages('web', id)).rejects.toMatchObject({
        kind: 'not-found',
      });
    expect(calls).toEqual([]);
  });
});
