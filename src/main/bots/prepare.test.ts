import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toItemDetails } from '../trackers/azure/details';
import type { BotItem } from '../../shared/botTracker';
import { PageSettingsUnread } from '../services/effectiveConfig';
import { GitClient } from '../services/GitClient';
import { isOwnWorktree } from '../services/gitFiles';
import { gitInTouched, TOUCHES } from '../test-helpers/gitWatch';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../test-helpers/gitRepo';
import { freshFolders, PR_DIFF_MAX, prepareRun } from './prepare';

const item = toItemDetails({
  fields: {
    'System.Title': 'Export fails for files over 2 GB',
    'System.WorkItemType': 'Issue',
    'System.State': 'To Do',
    'System.Description': 'It stops at midnight.',
  },
  url: 'https://ado.example/_workitems/edit/7',
  links: [],
  comments: [
    {
      author: 'Anna',
      createdDate: '2026-12-05T09:00:00Z',
      text: 'Seen twice.',
      html: false,
    },
  ],
});
const recent: BotItem[] = [
  {
    id: 412,
    rev: 3,
    project: 'Shellie',
    repo: null,
    type: 'Issue',
    title: 'Show progress | while an export runs',
    state: 'Done',
    tags: ['triaged', 'size-m'],
    createdDate: '2026-12-01T08:00:00Z',
    changedDate: '2026-12-02T08:00:00Z',
    changedBy: 'Bram',
    closedDate: null,
  },
];

let repo: string;
let brain: string;
let root: string;
const d = () => ({
  git: new GitClient(),
  baseBranch: async () => 'main',
});
const prep = (over: Partial<Parameters<typeof prepareRun>[1]> = {}) =>
  prepareRun(d(), {
    root,
    item,
    itemId: 7,
    brainDir: brain,
    repos: [{ name: 'fenix-export', path: repo }],
    recent,
    ...over,
  });
const read = (...p: string[]) => fs.readFileSync(path.join(...p), 'utf8');

beforeEach(() => {
  repo = makeRepo('fenix-export');
  commitFile(repo, 'upload.ts', 'one\ntwo\nthree\n');
  addOrigin(repo);
  brain = makeRepo('brain');
  fs.mkdirSync(path.join(brain, 'wiki', 'sub'), { recursive: true });
  fs.mkdirSync(path.join(brain, 'brain'), { recursive: true });
  fs.writeFileSync(path.join(brain, 'index.md'), '# Index\n');
  fs.writeFileSync(
    path.join(brain, 'wiki', 'exports.md'),
    '---\ntitle: How exports are uploaded\n---\n\nOne destination.\n',
  );
  fs.writeFileSync(
    path.join(brain, 'wiki', 'sub', 'plain.md'),
    '# A heading\n',
  );
  fs.writeFileSync(path.join(brain, 'wiki', 'picture.png'), 'png');
  fs.writeFileSync(path.join(brain, 'brain', 'state.json'), '{}');
  root = path.join(path.dirname(repo), 'userdata', 'bots', 'c1');
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanupTempRepos();
});

describe('preparing a run folder', () => {
  it('names the folder for the answer as it is on the disk', async () => {
    const link = path.join(path.dirname(root), 'link');
    fs.mkdirSync(root, { recursive: true });
    fs.symlinkSync(root, link, 'junction');
    expect((await freshFolders(link)).out).toBe(
      path.join(fs.realpathSync.native(root), 'out'),
    );
  });

  it('lays out the item, the brain, the repos and the items', async () => {
    const f = await prep();
    expect(f.work).toBe(path.join(root, 'work'));
    expect(f.out).toBe(path.join(root, 'out'));
    expect(read(f.work, 'item.md')).toContain(
      'Export fails for files over 2 GB',
    );
    expect(read(f.work, 'item.md')).toContain('Seen twice.');
    expect(read(f.work, 'brain', 'wiki', 'exports.md')).toContain(
      'One destination.',
    );
    expect(read(f.work, 'repos', 'fenix-export', 'upload.ts')).toBe(
      'one\ntwo\nthree\n',
    );
    expect(read(f.work, 'items.md')).toContain(
      '- #412 · Issue · Done · Show progress / while an export runs · triaged, size-m',
    );
    expect(f.notes).toEqual([]);
    expect(f.repos).toEqual(['fenix-export']);
  });
  it('copies only markdown from the brain', async () => {
    const f = await prep();
    expect(fs.existsSync(path.join(f.work, 'brain', 'index.md'))).toBe(true);
    expect(
      fs.existsSync(path.join(f.work, 'brain', 'wiki', 'picture.png')),
    ).toBe(false);
    expect(fs.existsSync(path.join(f.work, 'brain', 'brain'))).toBe(false);
  });
  describe('the brain beyond index and wiki', () => {
    const CORE = `module: core
version: 1
types:
  doc: { kind: page, description: A page., file: exports* }
relations:
  about: { from: any, to: any }
`;
    beforeEach(() => {
      fs.mkdirSync(path.join(brain, 'ontology'));
      fs.writeFileSync(path.join(brain, 'ontology', 'core.yaml'), CORE);
    });
    it('lays the modules and the pages closest to the item', async () => {
      const f = await prep();
      expect(read(f.work, 'brain', 'ontology', 'core.yaml')).toBe(CORE);
      expect(read(f.work, 'brain', 'related.md')).toContain(
        'brain/wiki/exports.md',
      );
      expect(f.brain).toEqual({
        sources: false,
        ontology: true,
        related: true,
        ways: false,
      });
    });
    it('leaves them out for a bot that may not read the brain', async () => {
      const f = await prep({ noBrain: true });
      expect(fs.readdirSync(path.join(f.work, 'brain'))).toEqual([]);
      expect(f.brain).toEqual({
        sources: false,
        ontology: false,
        related: false,
        ways: false,
      });
    });
    it('lays the ways that fit, which are pages while their list is not', async () => {
      fs.writeFileSync(
        path.join(brain, 'wiki', 'way-exports.md'),
        '---\ntitle: Try the export\nwhen: an export changes\nset: pinned\ntype: shellieWay\n---\n\n1. Run it once.\n',
      );
      fs.writeFileSync(
        path.join(brain, 'wiki', 'way-gone.md'),
        '---\ntitle: Gone\nwhen: an export changes\nset: removed\ntype: shellieWay\n---\n\nNever.\n',
      );
      const f = await prep();
      expect(f.hasPage('wiki/way-gone.md')).toBe(false);
      expect(read(f.work, 'brain', 'ways.md')).toContain('Run it once.');
      expect(f.brain.ways).toBe(true);
      expect(f.ways).toEqual([
        { page: 'wiki/way-exports.md', when: 'an export changes' },
      ]);
      expect(f.hasPage('wiki/way-exports.md')).toBe(true);
      expect(f.hasPage('ways.md')).toBe(false);
      expect(f.hasPage('Ways.md')).toBe(false);
      expect(f.pageText('ways.md')).toBeNull();
      expect((await prep({ noBrain: true })).ways).toEqual([]);
    });
    it('is not a page a report may name', async () => {
      const f = await prep();
      expect(fs.existsSync(path.join(f.work, 'brain', 'related.md'))).toBe(
        true,
      );
      expect(f.hasPage('related.md')).toBe(false);
      expect(f.hasPage('Related.md')).toBe(false);
      expect(f.pageText('related.md')).toBeNull();
      expect(f.hasPage('wiki/exports.md')).toBe(true);
    });
  });
  it('the repo is at origin, not at the local checkout', async () => {
    const other = path.join(path.dirname(repo), 'other');
    git(path.dirname(repo), 'clone', '-q', '-b', 'main', 'origin.git', 'other');
    git(other, 'config', 'user.email', 't@t');
    git(other, 'config', 'user.name', 't');
    commitFile(other, 'pushed.ts', 'from a colleague\n');
    git(other, 'push', '-q', 'origin', 'main');
    fs.writeFileSync(path.join(repo, 'local-only.ts'), 'not committed');
    const f = await prep();
    const wt = path.join(f.work, 'repos', 'fenix-export');
    expect(fs.existsSync(path.join(wt, 'pushed.ts'))).toBe(true);
    expect(fs.existsSync(path.join(wt, 'local-only.ts'))).toBe(false);
    // The colleague's own checkout was not moved.
    expect(git(repo, 'status', '--porcelain').trim()).toBe('?? local-only.ts');
    expect(fs.existsSync(path.join(repo, 'pushed.ts'))).toBe(false);
  });
  it('a second run reuses the worktree, sees new commits and starts clean', async () => {
    const first = await prep();
    const wt = path.join(first.work, 'repos', 'fenix-export');
    fs.writeFileSync(path.join(wt, 'left-behind.txt'), 'x');
    fs.writeFileSync(path.join(first.out, 'report.json'), '{}');
    fs.writeFileSync(path.join(first.work, 'stale.md'), 'x');
    commitFile(repo, 'second.ts', 'new\n');
    git(repo, 'push', '-q', 'origin', 'main');
    const f = await prep();
    expect(fs.existsSync(path.join(wt, 'second.ts'))).toBe(true);
    expect(fs.existsSync(path.join(wt, 'left-behind.txt'))).toBe(false);
    expect(fs.readdirSync(f.out)).toEqual([]);
    expect(fs.existsSync(path.join(f.work, 'stale.md'))).toBe(false);
  });
  it.each(Object.entries(TOUCHES))(
    'a kept worktree that a run changed git’s own files in is laid down again, before git runs there: %s',
    async (_name, touch) => {
      const first = await prep();
      const wt = path.join(first.work, 'repos', 'fenix-export');
      fs.writeFileSync(path.join(wt, 'left-behind.txt'), 'x');
      touch(wt);
      const seen = gitInTouched(() => [wt]);
      await prep();
      expect(seen).toEqual([]);
      expect(read(wt, 'upload.ts')).toBe('one\ntwo\nthree\n');
      expect(fs.existsSync(path.join(wt, 'left-behind.txt'))).toBe(false);
      expect(await isOwnWorktree(repo, wt)).toBe(true);
      // Nor when its repo left the project.
      touch(wt);
      await prep({ repos: [] });
      expect(seen).toEqual([]);
      expect(fs.existsSync(wt)).toBe(false);
    },
  );
  it('a repo that left the project forgets its worktree', async () => {
    const f = await prep();
    expect(git(repo, 'worktree', 'list').trim().split('\n')).toHaveLength(2);
    await prep({ repos: [] });
    expect(fs.readdirSync(path.join(f.work, 'repos'))).toEqual([]);
    expect(git(repo, 'worktree', 'list').trim().split('\n')).toHaveLength(1);
  });
  it('a repo without origin is read at its local base branch, with a note', async () => {
    const local = makeRepo('local');
    commitFile(local, 'a.ts', 'a\n');
    const f = await prep({ repos: [{ name: 'local', path: local }] });
    expect(read(f.work, 'repos', 'local', 'a.ts')).toBe('a\n');
    expect(f.notes).toEqual(['local could not be fetched; read as it was']);
  });
  it('a repo whose base branch is not known is left out with the reason, never read at another branch', async () => {
    const why = "Shellie could not read x's settings in the project. X.";
    const f = await prepareRun(
      { ...d(), baseBranch: () => Promise.reject(new PageSettingsUnread(why)) },
      {
        root,
        item,
        itemId: 7,
        brainDir: brain,
        repos: [{ name: 'fenix-export', path: repo }],
        recent,
      },
    );
    expect(f.repos).toEqual([]);
    expect(f.notes).toEqual([why]);
  });
  it('a repo that is gone is left out with a note', async () => {
    const f = await prep({
      repos: [
        { name: 'gone', path: path.join(path.dirname(repo), 'nowhere') },
        { name: 'fenix-export', path: repo },
      ],
    });
    expect(f.repos).toEqual(['fenix-export']);
    expect(f.notes).toEqual(['gone could not be read']);
    expect(fs.existsSync(path.join(f.work, 'repos', 'gone'))).toBe(false);
  });
  it('a repo no longer in the project leaves the folder', async () => {
    await prep();
    const f = await prep({ repos: [] });
    expect(fs.existsSync(path.join(f.work, 'repos', 'fenix-export'))).toBe(
      false,
    );
    expect(git(repo, 'worktree', 'list').trim().split('\n')).toHaveLength(1);
  });
  it('two repos with one name both get a folder', async () => {
    const twin = makeRepo('twin');
    const f = await prep({
      repos: [
        { name: 'api', path: repo },
        { name: 'api', path: twin },
      ],
    });
    expect(f.repos).toEqual(['api', 'api-2']);
  });
  it('repo names that differ only in case get their own folders', async () => {
    const twin = makeRepo('twin');
    const f = await prep({
      repos: [
        { name: 'API', path: repo },
        { name: 'api', path: twin },
      ],
    });
    expect(f.repos).toEqual(['API', 'api-2']);
  });
  it('a link committed in a repo is not followed: it is a plain file', async () => {
    fs.symlinkSync('/etc/hosts', path.join(repo, 'hosts-link'));
    git(repo, 'add', 'hosts-link');
    git(repo, 'commit', '-q', '-m', 'a link');
    git(repo, 'push', '-q', 'origin', 'main');
    const f = await prep();
    const at = path.join(f.work, 'repos', 'fenix-export', 'hosts-link');
    expect(fs.lstatSync(at).isSymbolicLink()).toBe(false);
    // The link's text; Windows stores it with a drive letter.
    expect(fs.readFileSync(at, 'utf8')).toMatch(/^(\w:)?\/etc\/hosts$/);
  });
  it('every git call that could hang has a time limit and the unattended settings', async () => {
    const real = new GitClient();
    const seen: { args: string[]; timeoutMs?: number }[] = [];
    await prepareRun(
      {
        git: {
          fetch: real.fetch.bind(real),
          run: (cwd, args, opts) => {
            seen.push({ args, timeoutMs: opts?.timeoutMs });
            return real.run(cwd, args, opts);
          },
        },
        baseBranch: async () => 'main',
      },
      {
        root,
        item,
        itemId: 7,
        brainDir: brain,
        repos: [{ name: 'fenix-export', path: repo }],
        recent,
      },
    );
    const slow = seen.filter((c) =>
      c.args.some((a) => ['checkout', 'clean', 'worktree'].includes(a)),
    );
    expect(slow.length).toBeGreaterThan(0);
    for (const c of slow) {
      expect(c.timeoutMs, c.args.join(' ')).toBeGreaterThan(0);
      if (!c.args.includes('prune'))
        expect(c.args.join(' ')).toContain('core.hooksPath=');
    }
  });
  it('stops between repos when told to', async () => {
    const stop = new AbortController();
    stop.abort();
    await expect(prep({ signal: stop.signal })).rejects.toThrow('stopped');
  });
  it('lays a merged pull request beside the item, with what it changed', async () => {
    const base = git(repo, 'rev-parse', 'HEAD').trim();
    commitFile(repo, 'upload.ts', 'one\ntwo\nthree\nfour ```` five\n');
    const head = git(repo, 'rev-parse', 'HEAD').trim();
    git(repo, 'push', '-q', 'origin', 'main');
    const pr = {
      id: 8,
      repo: 'fenix | export',
      repoId: 'r1',
      title: 'Upload in\nparts',
      description: 'Splits the upload.',
      merged: true,
      closedDate: '2026-12-06T07:00:00Z',
      base,
      head,
    };
    const f = await prep({
      prs: [
        pr,
        { ...pr, id: 9, base: 'f'.repeat(40) },
        { ...pr, id: 10, head: null },
      ],
    });
    const text = read(f.work, 'prs', '8.md');
    expect(text).toContain('# Pull request 8: Upload in parts');
    expect(text).toContain('Repository: fenix / export');
    expect(text).toContain('Splits the upload.');
    expect(text).toContain('+four ` ` ` ` five');
    expect(text).toContain('upload.ts | 1 +');
    expect(read(f.work, 'prs', '9.md')).toContain(
      'The change could not be read here.',
    );
    expect(f.prs).toEqual([8, 9, 10]);
    expect(f.prFiles).toEqual(['8.md', '9.md', '10.md']);
    expect(f.notes).toEqual([
      'What pull request 9 changed could not be read on this computer',
      'What pull request 10 changed could not be read on this computer',
    ]);
    // The next run of another item starts without them.
    const again = await prep();
    expect(again.prs).toEqual([]);
    expect(fs.existsSync(path.join(again.work, 'prs'))).toBe(false);
  });
  it('on GitHub names each pull request file with its repository: #8 of two repositories are two files', async () => {
    const pr = {
      id: 8,
      repo: 'web',
      repoId: 'web',
      title: 'Upload in parts',
      description: '',
      merged: true,
      closedDate: null,
      base: null,
      head: null,
    };
    const f = await prep({
      prs: [pr, { ...pr, repo: 'api', repoId: 'api', title: 'Retry' }],
      prsByRepo: true,
    });
    expect(f.prFiles).toEqual(['web-8.md', 'api-8.md']);
    expect(f.prs).toEqual([8, 8]);
    expect(read(f.work, 'prs', 'web-8.md')).toContain(
      '# Pull request web#8: Upload in parts',
    );
    expect(read(f.work, 'prs', 'api-8.md')).toContain(
      '# Pull request api#8: Retry',
    );
    expect(fs.existsSync(path.join(f.work, 'prs', '8.md'))).toBe(false);
  });
  it('cuts a long change and says so', async () => {
    const base = git(repo, 'rev-parse', 'HEAD').trim();
    commitFile(repo, 'big.txt', `${'x'.repeat(99)}\n`.repeat(1000));
    const head = git(repo, 'rev-parse', 'HEAD').trim();
    const f = await prep({
      prs: [
        {
          id: 8,
          repo: 'fenix-export',
          repoId: 'r1',
          title: 'Big',
          description: '',
          merged: true,
          closedDate: null,
          base,
          head,
        },
      ],
    });
    const text = read(f.work, 'prs', '8.md');
    expect(text.length).toBeLessThan(PR_DIFF_MAX + 500);
    expect(text).toContain('[cut here: the change is longer');
    expect(text).toContain('(none)');
  });
  it('gives a brain page as the agent got it', async () => {
    const f = await prep();
    expect(f.pageText('wiki/exports.md')).toContain('One destination.');
    expect(f.pageText('wiki/none.md')).toBeNull();
    expect(f.pageText('../item.md')).toBeNull();
  });
  it('answers what the check asks from the folder', async () => {
    const f = await prep();
    fs.symlinkSync(
      '/etc/hosts',
      path.join(f.work, 'repos', 'fenix-export', 'link.ts'),
    );
    expect(f.hasPage('wiki/exports.md')).toBe(true);
    expect(f.hasPage('wiki/none.md')).toBe(false);
    expect(f.hasPage('../item.md')).toBe(false);
    expect(f.hasPage('wiki')).toBe(false);
    expect(f.pageTitle('wiki/exports.md')).toBe('How exports are uploaded');
    expect(f.pageTitle('wiki/sub/plain.md')).toBe('A heading');
    expect(f.fileLines('fenix-export', 'upload.ts')).toBe(3);
    expect(f.fileLines('fenix-export', 'none.ts')).toBeNull();
    expect(f.fileLines('fenix-export', '../../item.md')).toBeNull();
    expect(f.fileLines('fenix-export', '/etc/hosts')).toBeNull();
    expect(f.fileLines('fenix-export', '.')).toBeNull();
    expect(f.fileLines('fenix-export', 'link.ts')).toBeNull();
    expect(f.fileLines('nope', 'upload.ts')).toBeNull();
    expect(f.hasItem(412)).toBe(true);
    expect(f.hasItem(999)).toBe(false);
  });
});
