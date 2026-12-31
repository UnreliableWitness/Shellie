import { execFileSync } from 'node:child_process';
import { promises as fs, type Dirent } from 'node:fs';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { SHELLIE_ONLY_PATHS, templateFiles } from '../brain/templates';
import {
  GitAbortedError,
  GitTimeoutError,
  runGitHere,
  setGitRun,
  type GitJob,
} from '../services/gitRun';
import {
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../test-helpers/gitRepo';
import { loopbackGitHost } from '../test-helpers/gitHost';
import type { FolderRules } from './folderRules';
import { gitFolderOf } from './gitFolder';
import { gitTool } from './gitTool';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const posix = (p: string) => p.split(path.sep).join('/');
const rulesOf = (repo: string): FolderRules => ({
  base: repo,
  read: [repo],
  write: [repo],
  neverWrite: ['.git'],
  closed: [{ folder: repo, write: ['sources/**'] }],
});
/** What the tool says, and whether it was an error. */
async function ask(
  rules: FolderRules,
  args: unknown,
  signal?: AbortSignal,
): Promise<{ text: string; isError: boolean }> {
  const said = await gitTool(rules).call({ args }, signal);
  if (!('text' in said)) throw new Error('No text');
  return { text: said.text, isError: said.isError === true };
}
/** The answer to a call that has to work. */
async function gives(rules: FolderRules, ...args: string[]): Promise<string> {
  const { text, isError } = await ask(rules, args);
  expect(isError, `${args.join(' ')}: ${text}`).toBe(false);
  return text;
}
/** The answer to a call that has to be refused before git is started. */
async function refuses(rules: FolderRules, args: string[]): Promise<string> {
  const run = vi.fn(runGitHere);
  setGitRun(run);
  try {
    const { text, isError } = await ask(rules, args);
    expect(isError, args.join(' ')).toBe(true);
    expect(run, args.join(' ')).not.toHaveBeenCalled();
    return text;
  } finally {
    setGitRun(runGitHere);
  }
}
const put = (repo: string, name: string, text: string) => {
  mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
  commitFile(repo, name, text);
};

let repo: string;
let rules: FolderRules;
/** The commit before the changes. */
let first: string;
beforeAll(() => {
  repo = makeRepo('brain');
  rules = rulesOf(repo);
  put(repo, 'wiki/a.md', 'one\n');
  put(repo, 'wiki/way-x.md', 'way\n');
  put(repo, 'sources/s.md', 'source\n');
  first = git(repo, 'rev-parse', 'HEAD').trim();
  put(repo, 'wiki/a.md', 'one\ntwo\n');
  put(repo, 'wiki/shellie-service-x.md', 'service\n');
  put(repo, 'sources/s.md', 'source\nmore\n');
  put(repo, 'sources/azure/z.json', '{}\n');
});
afterAll(cleanupTempRepos);
afterEach(() => {
  setGitRun(runGitHere);
  vi.unstubAllEnvs();
});

describe('git_read', () => {
  it('gives what changed between two commits', async () => {
    const all = await gives(rules, 'diff', '--stat', first, 'HEAD');
    expect(all).toContain('wiki/a.md');
    expect(all).toContain('sources/azure/z.json');
    const some = await gives(
      rules,
      'diff',
      '--stat',
      first,
      'HEAD',
      '--',
      'sources/',
      'wiki/',
      ':(exclude)sources/azure/',
      ':(exclude)wiki/shellie-service-*',
    );
    expect(some).toContain('wiki/a.md');
    expect(some).toContain('sources/s.md');
    expect(some).not.toMatch(/azure|service/);
    const one = await gives(rules, 'diff', `${first}..HEAD`, '--', 'wiki/a.md');
    expect(one).toContain('+two');
    expect(one).not.toContain('more');
  });

  it.each([
    ['as the folder itself', () => '.'],
    ['by a way round', () => './sources/../wiki/a.md'],
    ['absolute', () => path.join(repo, 'wiki', 'a.md')],
    ['with the separator of this system', () => path.join('wiki', 'a.md')],
  ])('takes a path %s', async (_, asked) => {
    const said = await gives(rules, 'diff', first, 'HEAD', '--', asked());
    expect(said).toContain('+two');
  });

  it('gives the log, one commit, and its id', async () => {
    const head = git(repo, 'rev-parse', 'HEAD').trim();
    expect((await gives(rules, 'rev-parse', 'HEAD')).trim()).toBe(head);
    expect(
      (await gives(rules, 'log', '--max-count=1', '--format=%H %s')).trim(),
    ).toBe(`${head} add sources/azure/z.json`);
    expect(await gives(rules, 'log', '-2', '--oneline')).toMatch(/^\w+ add/);
    const shown = await gives(rules, 'show', '--name-only', 'HEAD~1');
    expect(shown).toContain('sources/s.md');
    expect(shown).not.toContain('azure');
  });

  it.each([['-n', '1'], ['-n1'], ['-1'], ['--max-count=1']])(
    'gives one commit for %s %s',
    async (...args) => {
      const words = args.filter((a) => a !== undefined);
      expect(await gives(rules, 'log', '--format=%s', ...words)).toBe(
        'add sources/azure/z.json\n',
      );
    },
  );

  it('gives dates in a short form, and the first parents', async () => {
    expect(
      await gives(rules, 'log', '--first-parent', '--date=short', '-1'),
    ).toMatch(/^Date: +\d{4}-\d\d-\d\d$/m);
  });

  describe('a file as it was', () => {
    it('gives its text', async () => {
      expect(await gives(rules, 'show', `${first}:wiki/a.md`)).toBe('one\n');
      expect(await gives(rules, 'show', 'HEAD:./wiki/a.md')).toBe('one\ntwo\n');
      expect(await gives(rules, 'show', `HEAD~1:${repo}/wiki/a.md`)).toBe(
        'one\ntwo\n',
      );
    });
    it('gives one with an odd name', async () => {
      const r = makeRepo('odd');
      put(r, 'wiki/[a] b.md', 'odd\n');
      put(r, 'empty.md', '');
      writeFileSync(path.join(r, 'p.png'), Buffer.from([1, 0, 2]));
      git(r, 'add', 'p.png');
      git(r, 'commit', '-q', '-m', 'picture');
      expect(await gives(rulesOf(r), 'show', 'HEAD:wiki/[a] b.md')).toBe(
        'odd\n',
      );
      expect(await gives(rulesOf(r), 'show', 'HEAD:empty.md')).toBe(
        'The file is empty.',
      );
      expect(await ask(rulesOf(r), ['show', 'HEAD:p.png'])).toEqual({
        text: 'That file is not text.',
        isError: true,
      });
    });
    it('gives one whose name looks like more than a name', async () => {
      const r = makeRepo('names');
      put(r, 'x', 'plain\n');
      put(r, 'x}', 'brace\n');
      put(r, 'x^{blob}', 'kind\n');
      put(r, 'x~1', 'before\n');
      for (const [name, text] of [
        ['x}', 'brace\n'],
        ['x^{blob}', 'kind\n'],
        ['x~1', 'before\n'],
      ] as const)
        expect(await gives(rulesOf(r), 'show', `HEAD:${name}`)).toBe(text);
    });
    it('says what is not there', async () => {
      // It would list the names in it.
      expect(await ask(rules, ['show', 'HEAD:wiki'])).toEqual({
        text: 'Give the path of a file.',
        isError: true,
      });
      expect((await ask(rules, ['show', 'HEAD:wiki/none.md'])).text).toBe(
        'There is no such file at that commit.',
      );
      const none = 'a'.repeat(40);
      expect((await ask(rules, ['show', `${none}:wiki/a.md`])).text).toBe(
        `There is no such commit here: ${none}.`,
      );
    });
    it.each([
      ['HEAD:'],
      ['HEAD:.'],
      ['HEAD:../outside'],
      ['HEAD:wiki/../../outside'],
      ['HEAD:/etc/hosts'],
      ['HEAD:a\0b'],
      ['HEAD::a'],
      [':wiki/a.md'],
      [':0:wiki/a.md'],
      ['main:wiki/a.md'],
      ['HEAD^{tree}:wiki/a.md'],
      ['HEAD~1..HEAD:wiki/a.md'],
      ['--stat', 'HEAD:wiki/a.md'],
      ['HEAD:wiki/a.md', 'HEAD'],
      ['HEAD:wiki/a.md', 'HEAD:wiki/a.md'],
      ['HEAD:wiki/a.md', '--', 'wiki/'],
    ])('refuses %j %j %j', async (...args) => {
      await refuses(rules, ['show', ...args.filter((a) => a !== undefined)]);
    });
    it('is for show alone', async () => {
      for (const args of [
        ['log', 'HEAD:wiki/a.md'],
        ['diff', 'HEAD~1:wiki/a.md', 'HEAD:wiki/a.md'],
        ['rev-parse', 'HEAD:wiki/a.md'],
      ])
        await refuses(rules, args);
    });
  });

  it('does not let the settings shape the answer', async () => {
    const r = makeRepo('shape');
    put(r, 'a.md', 'one\n');
    put(r, '.mailmap', 'Mapped <tests@shellie.local>\n');
    writeFileSync(path.join(r, 'a.md'), 'two\n');
    writeFileSync(path.join(r, 'b.md'), 'b\n');
    git(r, 'add', '.');
    git(r, 'commit', '-q', '-m', 'both');
    git(r, 'notes', 'add', '-m', 'A NOTE');
    const all = [
      ['log', '-p', '--stat'],
      ['show', 'HEAD'],
      ['diff', 'HEAD~1', 'HEAD'],
    ];
    const before: string[] = [];
    for (const args of all) before.push(await gives(rulesOf(r), ...args));
    expect(before[0]).toContain('Author: Shellie tests');
    expect(before[0]).not.toContain('A NOTE');
    writeFileSync(path.join(r, 'order'), 'b.md\n');
    for (const [key, value] of [
      ['diff.orderFile', posix(path.join(r, 'order'))],
      ['diff.noPrefix', 'true'],
      ['diff.mnemonicPrefix', 'true'],
      ['diff.srcPrefix', 'x/'],
      ['diff.dstPrefix', 'y/'],
      ['diff.context', '0'],
      ['diff.statNameWidth', '4'],
      ['diff.statGraphWidth', '1'],
      ['diff.algorithm', 'patience'],
      ['log.date', 'unix'],
      ['log.decorate', 'full'],
      ['log.abbrevCommit', 'true'],
      ['log.showRoot', 'false'],
      ['core.abbrev', '20'],
      ['i18n.logOutputEncoding', 'latin1'],
    ] as const)
      git(r, 'config', key, value);
    for (const [i, args] of all.entries())
      expect(await gives(rulesOf(r), ...args)).toBe(before[i]);
  });

  it('says so when there is nothing to tell', async () => {
    expect(await gives(rules, 'diff', 'HEAD', 'HEAD')).toBe(
      'Git has nothing to tell: no commit or change fits this.',
    );
  });

  it('knows a file that is gone by now', async () => {
    const r = makeRepo('gone');
    put(r, 'wiki/old/b.md', 'old\n');
    git(r, 'rm', '-q', '-r', 'wiki');
    git(r, 'commit', '-q', '-m', 'remove');
    expect(
      await gives(rulesOf(r), 'show', 'HEAD', '--', 'wiki/old/b.md'),
    ).toContain('-old');
  });

  it('gives names and words with other letters as they are', async () => {
    const r = makeRepo('letters');
    put(r, 'wiki/café.md', 'thé\n');
    const said = await gives(
      rulesOf(r),
      'show',
      '--patch',
      '--stat',
      'HEAD',
      '--',
      'wiki/café.md',
    );
    expect(said).toContain(' wiki/café.md | 1 +');
    expect(said).toContain('add wiki/café.md');
    expect(said).toContain('+thé');
  });

  it('keeps to the path that was asked when a file had another name', async () => {
    const r = makeRepo('renamed');
    put(r, 'sources/old.md', 'the same\n');
    git(r, 'mv', 'sources/old.md', 'new.md');
    git(r, 'commit', '-q', '-m', 'rename');
    git(r, 'config', 'log.follow', 'true');
    git(r, 'config', 'diff.renames', 'copies');
    for (const args of [
      ['log', '-p', '--format=%s', '--', 'new.md'],
      ['diff', 'HEAD~1', 'HEAD', '--', 'new.md'],
    ])
      expect(await gives(rulesOf(r), ...args)).not.toContain('old.md');
  });

  it('works through the git host too', async () => {
    setGitRun(loopbackGitHost().run);
    expect(await gives(rules, 'rev-parse', 'HEAD')).toMatch(/^[\da-f]{40}\n$/);
  });
});

/** The words of a command as a shell would give them. */
const wordsOf = (command: string): string[] =>
  [...command.matchAll(/(?:'[^']*'|[^\s'])+/g)].map((m) =>
    m[0].replaceAll("'", ''),
  );

describe('the skills of the brain', () => {
  const skills = templateFiles('Test').filter((f) => f.path.endsWith('.md'));
  const commands = [
    ...new Set(
      skills.flatMap((f) =>
        [...f.content.matchAll(/`git ([^`]+)`/g)].map((m) => m[1]!),
      ),
    ),
  ];

  it('are read for their git commands', () => {
    expect(commands).toEqual(
      expect.arrayContaining([
        'log --max-parents=0 --format=%H',
        'rev-parse HEAD',
        "log --format='%h %s' <lastSyncCommit>..HEAD -- wiki/",
      ]),
    );
    // Written any other way it would not be found above, and nobody would know that it is refused.
    for (const f of skills)
      expect(
        f.content.match(/(?<!`)\bgit (diff|log|show|status|rev-parse|-)\b.*/),
        f.path,
      ).toBeNull();
  });
  it.each(commands)('git %s', async (command) => {
    const words = wordsOf(command).map((w) =>
      w
        .replace(/<(lastSyncCommit|commit)>/, first)
        .replace(/<(path|pages)>/, 'wiki/a.md'),
    );
    expect(words.join(' ')).not.toMatch(/[<>]/);
    await gives(
      {
        ...rules,
        closed: [{ folder: repo, write: [...SHELLIE_ONLY_PATHS] }],
      },
      ...words,
    );
  });
});

describe('git_read refuses', () => {
  const HASH = 'a'.repeat(40);
  it.each([
    [[]],
    [['']],
    [['push']],
    [['commit', '-m', 'x']],
    [['config', '--list']],
    [['grep', 'x']],
    [['status']],
    [['DIFF', 'HEAD~1', 'HEAD']],
    [['-c', 'a.b=c', 'log']],
    [['--git-dir=x', 'log']],
    [['--work-tree=x', 'log']],
    [['--exec-path=x', 'log']],
    [['-C', '..', 'log']],
    [['--no-pager', 'log']],
  ])('another command: %j', async (args) => {
    expect(await refuses(rules, args)).toContain(
      'The first word has to be one of: diff, log, show, rev-parse.',
    );
  });

  it.each([
    '--output=x',
    '--output',
    '-o',
    '-ox',
    '--outp=x',
    '--no-index',
    '--no-ind',
    '--ext-diff',
    '--textconv',
    '-O',
    '-Ox',
    '--cached',
    '--staged',
    '--follow',
    '--show-signature',
    '--submodule=diff',
    '--binary',
    '--all',
    '--stdin',
    '--stat=x',
    '--STAT',
    '--stat ',
    '--patch=x',
    '-U',
    '-Ux',
    '-U3x',
    '--unified',
    '--unified=3 --output=x',
    '--end-of-options',
    '-',
    '---',
    '-p\n--output=x',
  ])('the option %j', async (option) => {
    for (const start of [
      ['diff', 'HEAD~1', 'HEAD'],
      ['log', 'HEAD'],
      ['show', 'HEAD'],
      ['rev-parse', 'HEAD'],
    ]) {
      const [command, ...rest] = start as [string, ...string[]];
      for (const args of [
        [command, option, ...rest],
        [command, ...rest, option],
        [command, ...rest, option, 'x'],
      ])
        expect(await refuses(rules, args)).toMatch(
          /does not take|without a value|in this form/,
        );
    }
  });

  it.each([
    '%G?',
    '%GK',
    '%h %GS',
    '%(trailers)',
    '%(describe)',
    '%x00',
    '%C(red)',
    '%aN',
    '%w(1)',
    '%',
    '%h%',
    // Without a % it is the name of a format, and the repository can give those a meaning.
    'mine',
    'raw',
    '',
    'format:mine',
    `%h${'x'.repeat(1000)}`,
  ])('the format %j', async (format) => {
    for (const name of ['--format', '--pretty'])
      await refuses(rules, ['log', `${name}=${format}`]);
    await refuses(rules, ['show', `--format=${format}`, 'HEAD']);
  });

  it.each([
    'main',
    'origin/main',
    'head',
    ':wiki/a.md',
    ':/one',
    'HEAD^{/one}',
    'HEAD^{tree}',
    'HEAD@{1}',
    '@{-1}',
    '@',
    '^HEAD',
    'HEAD^@',
    'HEAD^!',
    'HEAD^-',
    'HEAD~99999999999',
    '..HEAD',
    'HEAD..',
    'HEAD...HEAD',
    'HEAD..HEAD..HEAD',
    'abc',
    'stash',
    'FETCH_HEAD',
    'wiki/a.md',
    '../outside',
    'HEAD\n',
    'HEAD HEAD',
    '',
  ])('the commit %j', async (rev) => {
    for (const args of [
      ['diff', rev, 'HEAD'],
      ['diff', 'HEAD', rev],
      ['log', rev],
      ['show', rev],
      ['rev-parse', rev],
    ])
      expect(await refuses(rules, args)).toMatch(/commit/);
  });

  it.each([
    // Against the files as they are now: git would run what the settings name for them.
    ['diff', 'HEAD'],
    ['diff'],
    ['diff', '--', 'wiki/'],
    ['diff', 'HEAD', 'HEAD', 'HEAD'],
    ['diff', 'HEAD..HEAD', 'HEAD'],
    ['log', 'HEAD', 'HEAD'],
    ['show', 'HEAD', 'HEAD'],
    ['show', 'HEAD~1..HEAD'],
    ['rev-parse'],
    ['rev-parse', 'HEAD', 'HEAD'],
    ['rev-parse', 'HEAD~1..HEAD'],
    ['rev-parse', 'HEAD', '--', 'wiki/'],
  ])('%s %s %s %s', async (...args) => {
    await refuses(
      rules,
      args.filter((a) => a !== undefined),
    );
  });

  it.each([
    '../outside',
    '..',
    'wiki/../../outside',
    path.join(os.tmpdir(), 'other'),
    path.parse(os.tmpdir()).root,
    '',
    'a\0b',
    ':(exclude)../x',
    ':(exclude)/x',
    ':(exclude)',
    ':(exclude)a\\..\\b',
    ':(exclude)a\nb',
    ':(top)wiki',
    ':(exclude,top)wiki',
    ':(attr:x)wiki',
    ':(icase)WIKI',
    ':!wiki',
    ':^wiki',
    ':/',
    ':',
    'wiki/*.md',
  ])('the path %j', async (asked) => {
    for (const args of [
      ['diff', first, 'HEAD', '--', asked],
      ['log', '--', 'wiki/', asked],
      ['show', 'HEAD', '--', asked],
    ])
      await refuses(rules, args);
  });

  it('what is after -- as an option', async () => {
    // It is a path there, and one that no commit has.
    expect(
      await gives(rules, 'diff', first, 'HEAD', '--', '--output=x'),
    ).toMatch(/nothing to tell/);
    expect(existsSync(path.join(repo, 'x'))).toBe(false);
  });

  it('a link that leads out', async () => {
    const out = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'git-out-')));
    const link = path.join(repo, 'wiki', 'link');
    symlinkSync(out, link, 'junction');
    try {
      expect(await refuses(rules, ['log', '--', 'wiki/link/x'])).toBe(
        'That is outside the folders of this work.',
      );
    } finally {
      rmSync(link, { recursive: true, force: true });
      rmSync(out, { recursive: true, force: true });
    }
  });

  it('what is not a list of words, and too much of it', async () => {
    for (const args of ['log', { 0: 'log' }, [1], undefined])
      expect((await ask(rules, args)).text).toMatch(/arguments do not fit/);
    const many = ['log', '--', ...Array<string>(600).fill('wiki/a.md')];
    await refuses(rules, many);
    await refuses(rules, ['log', '--', 'a'.repeat(5000)]);
    const long = Array<string>(20).fill('a'.repeat(3000));
    await refuses(rules, ['log', '--', ...long]);
  });

  it('a commit that is not there, and what is no commit', async () => {
    const tree = git(repo, 'rev-parse', 'HEAD^{tree}').trim();
    const blob = git(repo, 'rev-parse', 'HEAD:wiki/a.md').trim();
    for (const rev of [HASH, 'HEAD~900', tree, blob, blob.slice(0, 12)])
      for (const args of [
        ['show', rev],
        ['log', rev],
        ['diff', rev, 'HEAD'],
        ['rev-parse', rev],
      ])
        expect(await ask(rules, args), args.join(' ')).toEqual({
          text: `There is no such commit here: ${rev}.`,
          isError: true,
        });
    expect((await ask(rules, ['log', `HEAD~1..${HASH}`])).text).toBe(
      `There is no such commit here: ${HASH}.`,
    );
  });

  it('a repository without commits, and says so', async () => {
    const empty = path.join(path.dirname(makeRepo('x')), 'empty');
    mkdirSync(empty);
    git(empty, 'init', '-q');
    for (const args of [
      ['log'],
      ['show'],
      ['diff', 'HEAD~1', 'HEAD'],
      ['rev-parse', 'HEAD'],
      ['show', 'HEAD:a.md'],
    ])
      expect((await ask(rulesOf(empty), args)).text).toBe(
        'There are no commits yet, or the current branch cannot be read.',
      );
  });

  it('with words that say what to ask instead', async () => {
    const says = async (...args: string[]) => refuses(rules, args);
    expect(await says('log', '--since=yesterday')).toBe(
      'git log takes --since in this form: --since=2025-01-31.',
    );
    expect(await says('log', '--since')).toContain('--since=2025-01-31');
    expect(await says('log', '--stat=80')).toBe(
      'git log takes --stat without a value.',
    );
    const format = await says('log', '--format=%h %GS');
    expect(format).toContain('--format=%h %ad %s');
    expect(format).toMatch(/%H.*%an.*%cd.*%b/);
    expect(await says('log', '-n')).toBe(
      'git log takes -n in this form: -n 5.',
    );
    const all = await says('log', '--graph');
    expect(all).toContain('git log does not take "--graph" here.');
    for (const word of ['-U5', '-n 5', '-5', '--since=2025-01-31', '--stat,'])
      expect(all).toContain(word);
    expect(await says('diff', '--reverse', 'HEAD~1', 'HEAD')).not.toContain(
      '-n 5',
    );
    expect(await says('show', 'HEAD~1..HEAD')).toBe(
      'git show takes one commit here, and not a range such as a..b.',
    );
    expect(await says('log', 'main')).toContain('"main" is not a commit');
    expect(await says('log', '--', 'wiki/*.md')).toContain('"wiki/*.md"');
    expect(await says('log', 'x'.repeat(900))).not.toContain('x'.repeat(100));
  });
});

describe('git_read and what is closed for reading', () => {
  /** A repository with a closed page in several commits, moved once, and one that is open. */
  const withClosed = () => {
    const dir = makeRepo();
    for (const d of ['wiki', 'secret', 'Secret-Kept'])
      mkdirSync(path.join(dir, d));
    commitFile(dir, 'wiki/open.md', 'OPEN-1\n', 'One');
    commitFile(dir, 'secret/Ünïcode a.md', 'CLOSED-1\n', 'Two');
    commitFile(dir, 'secret/b.md', 'CLOSED-2\n', 'Three');
    commitFile(dir, 'Secret-Kept/c.md', 'CLOSED-3\n', 'Four');
    git(dir, 'mv', 'secret/b.md', 'wiki/moved.md');
    git(dir, 'commit', '-qm', 'Five');
    commitFile(dir, 'wiki/open.md', 'OPEN-2\n', 'Six');
    mkdirSync(path.join(dir, 'secret'), { recursive: true });
    commitFile(dir, 'secret/b.md', 'CLOSED-4\n', 'Seven');
    return dir;
  };
  const NAMES = ['secret', 'secret-kept'];
  const ways: [string, (dir: string) => Partial<FolderRules>][] = [
    [
      'patterns',
      (dir) => ({
        closed: [{ folder: dir, read: NAMES.map((n) => `${n}/**`) }],
      }),
    ],
    [
      'an agent’s own words',
      () => ({
        isClosed: (_use, file) =>
          NAMES.includes(file.toLowerCase().split('/')[0]!),
      }),
    ],
  ];
  it.each(ways)('leaves out what is closed by %s', async (_, own) => {
    const dir = withClosed();
    const all = { ...rulesOf(dir), ...own(dir) };
    const root = git(dir, 'rev-list', '--max-parents=0', 'HEAD').trim();
    for (const args of [
      ['diff', root, 'HEAD'],
      ['diff', '--stat', root, 'HEAD'],
      ['diff', '--name-only', `${root}..HEAD`],
      ['log', '-p'],
      ['log', '--name-status', '--reverse'],
      ['log', '-p', '-n', '1'],
      ['log', '--stat', '-3', '--', '.'],
      ['show'],
      ['show', '--stat', 'HEAD~1'],
      ['show', 'HEAD~3'],
    ]) {
      const said = await gives(all, ...args);
      expect(said, args.join(' ')).not.toMatch(/CLOSED-[134]|secret/i);
    }
    const whole = await gives(all, 'log', '-p');
    expect(whole).toContain('OPEN-2');
    expect(whole).toContain('Some files are closed to you and are left out.');
    expect(await gives(all, 'diff', '--stat', root, 'HEAD')).toContain(
      'wiki/moved.md',
    );
    // It shows no file.
    expect(await gives(all, 'log', '--format=%s')).toContain('Seven');
    for (const file of ['secret/b.md', 'Secret-Kept/c.md'])
      expect(await refuses(all, ['show', `HEAD:${file}`])).toBe(
        'This file may not be read.',
      );
    expect(await gives(all, 'show', 'HEAD:wiki/open.md')).toBe('OPEN-2\n');
  });

  it('leaves out a closed file whose accent git has as a sign of its own', async () => {
    const dir = makeRepo();
    put(dir, 'kept/open.md', 'OPEN\n');
    const name = 'kept/e\u0301.md';
    writeFileSync(path.join(dir, name), 'CLOSED\n');
    git(dir, '-c', 'core.precomposeUnicode=false', 'add', '-A');
    git(dir, 'commit', '-qm', 'Two');
    git(dir, 'config', 'core.precomposeUnicode', 'true');
    const closed = [{ folder: dir, read: ['kept/\u00e9.md'] }];
    const root = git(dir, 'rev-list', '--max-parents=0', 'HEAD').trim();
    for (const args of [['diff', root, 'HEAD'], ['log', '-p'], ['show']]) {
      const said = await gives({ ...rulesOf(dir), closed }, ...args);
      expect(said, args[0]).not.toContain('CLOSED');
      expect(said, args[0]).toContain('Some files are closed to you');
    }
  });

  it('shows nothing when a closed file has a name that git cannot leave out', async () => {
    const dir = makeRepo();
    const make = (input: Buffer, ...args: string[]) =>
      execFileSync('git', args, { cwd: dir, input }).toString().trim();
    const file = (name: string, text: string) =>
      Buffer.concat([
        Buffer.from(
          `100644 blob ${make(Buffer.from(text), 'hash-object', '-w', '--stdin')}\t`,
        ),
        // One byte for each letter, so this name is not valid text.
        Buffer.from(`${name}\0`, 'latin1'),
      ]);
    const tree = (...entries: Buffer[]) =>
      make(Buffer.concat(entries), 'mktree', '-z');
    const kept = tree(
      file('h\u00ff.md', 'CLOSED\n'),
      file('open.md', 'OPEN\n'),
    );
    const all = tree(Buffer.from(`040000 tree ${kept}\tkept\0`));
    const root = git(dir, 'rev-parse', 'HEAD').trim();
    git(
      dir,
      'update-ref',
      'HEAD',
      git(dir, 'commit-tree', all, '-p', root, '-m', 'Two').trim(),
    );
    const own = {
      ...rulesOf(dir),
      closed: [{ folder: dir, read: ['kept/h*.md'] }],
    };
    for (const args of [['diff', root, 'HEAD'], ['log', '-p'], ['show']])
      expect(await ask(own, args), args[0]).toEqual({
        text: 'A closed file here has a name that git cannot leave out. Ask for other files or folders.',
        isError: true,
      });
    expect(await gives(own, 'show', '--', 'kept/open.md')).toContain('OPEN');
  });

  it('says nothing of files left out when there are none', async () => {
    const closed = [{ folder: repo, read: ['not/there/**'] }];
    const args = ['diff', '--stat', first, 'HEAD'];
    expect(await gives({ ...rules, closed }, ...args)).toBe(
      await gives(rules, ...args),
    );
  });

  it('gives none when the run may not read the whole folder', async () => {
    const part = { ...rules, read: [path.join(repo, 'wiki')], write: [] };
    for (const args of [
      ['log'],
      ['rev-parse', 'HEAD'],
      ['diff', first, 'HEAD', '--', 'wiki/a.md'],
    ])
      expect(await refuses(part, args)).toBe(
        'That is outside the folders of this work.',
      );
  });

  it('refuses a path in another folder of the run', async () => {
    const other = makeRepo('other');
    const both = { ...rules, read: [repo, other] };
    expect(await refuses(both, ['log', '--', path.join(other, 'x')])).toBe(
      'That is not in the folder whose history this is.',
    );
  });
});

describe('git_read stays in its own repository', () => {
  const NONE = 'This folder has no git history.';
  const BELOW =
    'This folder is inside a git repository and is not its top folder, so its history cannot be read here.';
  const ELSEWHERE =
    'The git files of this folder lead to another place, so its history cannot be read here.';
  const SUBMODULE =
    'This folder is a submodule of another repository, so its history cannot be read here.';
  const BORROWS =
    'This repository borrows its history from another one, so it cannot be read here.';
  it('does not look in the folder above', async () => {
    const below = path.join(repo, 'wiki');
    expect((await ask(rulesOf(below), ['log'])).text).toBe(BELOW);
  });

  it('does not take a folder that only looks like a repository', async () => {
    const bare = makeRepo('bare');
    renameSync(path.join(bare, '.git'), path.join(bare, 'git'));
    for (const name of readdirSync(path.join(bare, 'git')))
      renameSync(path.join(bare, 'git', name), path.join(bare, name));
    expect((await ask(rulesOf(bare), ['log'])).text).toBe(NONE);
    mkdirSync(path.join(bare, '.git'));
    expect((await ask(rulesOf(bare), ['log'])).text).toBe(NONE);
  });

  it('does not follow a .git that leads to another', async () => {
    const file = makeRepo('file');
    rmSync(path.join(file, '.git'), { recursive: true, maxRetries: 10 });
    writeFileSync(
      path.join(file, '.git'),
      `gitdir: ${posix(path.join(repo, '.git'))}\n`,
    );
    expect((await ask(rulesOf(file), ['log'])).text).toBe(ELSEWHERE);
    rmSync(path.join(file, '.git'));
    symlinkSync(path.join(repo, '.git'), path.join(file, '.git'), 'junction');
    expect((await ask(rulesOf(file), ['log'])).text).toBe(ELSEWHERE);
  });

  describe('inside its own .git', () => {
    let mine: string;
    let theirs: string;
    /** A commit that only the other repository has. */
    let secret: string;
    const inGit = (...names: string[]) => path.join(mine, '.git', ...names);
    beforeEach(() => {
      mine = makeRepo('mine');
      theirs = makeRepo('theirs');
      commitFile(theirs, 's.md', 'SECRET\n', 'SECRET');
      secret = git(theirs, 'rev-parse', 'HEAD').trim();
    });
    const refused = async (why: string, folder = mine) => {
      for (const args of [
        ['show', secret],
        ['log', '-p'],
        ['rev-parse', 'HEAD'],
      ])
        expect(await ask(rulesOf(folder), args)).toEqual({
          text: why,
          isError: true,
        });
    };

    it('refuses a commondir', async () => {
      writeFileSync(inGit('commondir'), `${posix(theirs)}/.git\n`);
      await refused(ELSEWHERE);
    });
    it('refuses objects of another repository', async () => {
      mkdirSync(inGit('objects', 'info'), { recursive: true });
      writeFileSync(
        inGit('objects', 'info', 'alternates'),
        `${posix(theirs)}/.git/objects\n`,
      );
      await refused(BORROWS);
    });
    it.each([['objects'], ['refs'], ['objects', 'pack']])(
      'refuses a link: %s %s',
      async (...names) => {
        const at = names.filter((n) => n !== undefined);
        rmSync(inGit(...at), { recursive: true, force: true, maxRetries: 10 });
        const to = path.join(theirs, '.git', ...at);
        mkdirSync(to, { recursive: true });
        symlinkSync(to, inGit(...at), 'junction');
        await refused(ELSEWHERE);
      },
    );
    // A link to a file needs rights on Windows.
    it.runIf(process.platform !== 'win32')(
      'refuses a link: HEAD, and one object',
      async () => {
        const object = [
          'objects',
          secret.slice(0, 2),
          secret.slice(2),
        ] as const;
        mkdirSync(inGit('objects', object[1]), { recursive: true });
        symlinkSync(path.join(theirs, '.git', ...object), inGit(...object));
        await refused(ELSEWHERE);
        rmSync(inGit(...object));
        rmSync(inGit('HEAD'));
        symlinkSync(path.join(theirs, '.git', 'HEAD'), inGit('HEAD'));
        await refused(ELSEWHERE);
      },
    );

    it('gives nothing of another repository by its branches', async () => {
      rmSync(inGit('refs', 'heads'), { recursive: true, maxRetries: 10 });
      symlinkSync(
        path.join(theirs, '.git', 'refs', 'heads'),
        inGit('refs', 'heads'),
        'junction',
      );
      for (const args of [['log', '-p'], ['show', secret], ['show']]) {
        const { text, isError } = await ask(rulesOf(mine), args);
        expect(isError, text).toBe(true);
        expect(text).not.toContain('SECRET');
      }
    });

    // OneDrive keeps folders in the cloud, and on Windows a listing calls those links.
    it.each([
      ['takes a folder that only a listing calls a link', false],
      ['refuses a link that a listing and the disk call one', true],
    ])('%s', async (_, isLink) => {
      const said = await gitFolderOf(mine, {
        lstat: async (file) => {
          const st = await fs.lstat(file);
          return path.basename(file) === 'pack' && isLink
            ? Object.assign(st, { isSymbolicLink: () => true })
            : st;
        },
        readdir: async (folder) =>
          (await fs.readdir(folder, { withFileTypes: true })).map((e) =>
            e.name === 'pack'
              ? (Object.assign(e, {
                  isSymbolicLink: () => true,
                  isDirectory: () => false,
                }) as Dirent)
              : e,
          ),
      });
      expect(said).toEqual(isLink ? { why: ELSEWHERE } : { gitDir: inGit() });
    });
    it('looks below a folder that a listing calls a link', async () => {
      const deep = inGit('objects', 'pack', 'deep');
      symlinkSync(theirs, deep, 'junction');
      const said = await gitFolderOf(mine, {
        lstat: (file) => fs.lstat(file),
        readdir: async (folder) =>
          (await fs.readdir(folder, { withFileTypes: true })).map((e) =>
            e.name === 'pack'
              ? (Object.assign(e, {
                  isSymbolicLink: () => true,
                  isDirectory: () => false,
                }) as Dirent)
              : e,
          ),
      });
      expect(said).toEqual({ why: ELSEWHERE });
    });

    describe('a linked worktree', () => {
      let linked: string;
      let own: string;
      beforeEach(() => {
        linked = path.join(path.dirname(mine), 'linked');
        git(mine, 'worktree', 'add', '-q', '-b', 'linked', linked);
        commitFile(linked, 'w.md', 'w\n', 'in the worktree');
        own = inGit('worktrees', 'linked');
      });
      it('reads its history', async () => {
        const said = await gives(rulesOf(linked), 'log', '--format=%s');
        expect(said).toMatch(/^in the worktree\nadd README\.md\n?$/);
        expect(await gives(rulesOf(mine), 'log', '--format=%s')).not.toContain(
          'in the worktree',
        );
      });
      it('reads it when the two name each other from where they are', async () => {
        const file = path.join(linked, '.git');
        // Windows does not write over a hidden file, and git hides this one.
        rmSync(file);
        writeFileSync(file, 'gitdir: ../mine/.git/worktrees/linked\n');
        writeFileSync(path.join(own, 'gitdir'), '../../../../linked/.git\n');
        expect(await gives(rulesOf(linked), 'log')).toContain(
          'in the worktree',
        );
      });
      it('refuses one that is not named back', async () => {
        const other = path.join(path.dirname(mine), 'planted');
        mkdirSync(other);
        copyFileSync(path.join(linked, '.git'), path.join(other, '.git'));
        await refused(ELSEWHERE, other);
      });
      it('refuses one whose shared folder is another', async () => {
        writeFileSync(path.join(own, 'commondir'), `${posix(theirs)}/.git\n`);
        await refused(ELSEWHERE, linked);
        rmSync(path.join(own, 'commondir'));
        await refused(ELSEWHERE, linked);
      });
      // Git follows a link before it goes up from it, so such a path leads elsewhere than its text says.
      it.each(['commondir', 'gitdir', '.git'])(
        'refuses a way up behind a name in: %s',
        async (name) => {
          mkdirSync(path.join(theirs, 'a', 'b'), { recursive: true });
          symlinkSync(
            path.join(theirs, 'a', 'b'),
            path.join(own, 'x'),
            'junction',
          );
          symlinkSync(
            path.join(theirs, 'a', 'b'),
            path.join(linked, 'x'),
            'junction',
          );
          const file = path.join(name === '.git' ? linked : own, name);
          const [from, to] = {
            commondir: [own, '../../..'],
            gitdir: [own, '../../../../../linked/.git'],
            '.git': [linked, '../../mine/.git/worktrees/linked'],
          }[name]!;
          const before = name === '.git' ? 'gitdir: ' : '';
          for (const line of [`x/${to}`, `${posix(from!)}/x/${to}`]) {
            // As above.
            rmSync(file, { force: true });
            writeFileSync(file, `${before}${line}\n`);
            await refused(ELSEWHERE, linked);
          }
        },
      );
      it('holds the shared folder to the same', async () => {
        writeFileSync(
          inGit('objects', 'info', 'alternates'),
          `${posix(theirs)}/.git/objects\n`,
        );
        await refused(BORROWS, linked);
        rmSync(inGit('objects', 'info', 'alternates'));
        writeFileSync(inGit('commondir'), `${posix(theirs)}/.git\n`);
        await refused(ELSEWHERE, linked);
      });
    });

    it('says what a submodule is', async () => {
      git(
        mine,
        '-c',
        'protocol.file.allow=always',
        'submodule',
        '--quiet',
        'add',
        posix(theirs),
        'sub',
      );
      const sub = path.join(mine, 'sub');
      expect(readFileSync(path.join(sub, '.git'), 'utf8')).toContain('modules');
      await refused(SUBMODULE, sub);
    });
  });

  it('takes none of git’s variables from Shellie', async () => {
    const other = makeRepo('env');
    commitFile(other, 'x', 'x', 'of the other');
    vi.stubEnv('GIT_DIR', path.join(other, '.git'));
    vi.stubEnv('GIT_WORK_TREE', other);
    vi.stubEnv('GIT_COMMON_DIR', path.join(other, '.git'));
    vi.stubEnv('GIT_CONFIG_COUNT', '1');
    vi.stubEnv('GIT_CONFIG_KEY_0', 'format.pretty');
    vi.stubEnv('GIT_CONFIG_VALUE_0', 'OTHER');
    vi.stubEnv('GIT_LITERAL_PATHSPECS', '1');
    const jobs: GitJob[] = [];
    setGitRun((job, hooks) => {
      jobs.push(job);
      return runGitHere(job, hooks);
    });
    const said = await gives(rules, 'log', '--', ':(exclude)wiki/');
    expect(said).toContain('add sources/s.md');
    expect(said).not.toMatch(/of the other|OTHER|add wiki/);
    const names = Object.keys(jobs[0]!.env).filter((k) => /^GIT_/i.test(k));
    expect(names.sort()).toEqual([
      'GIT_ALLOW_PROTOCOL',
      'GIT_CONFIG_GLOBAL',
      'GIT_CONFIG_NOSYSTEM',
      'GIT_DIR',
      'GIT_NO_LAZY_FETCH',
      'GIT_OPTIONAL_LOCKS',
      'GIT_TERMINAL_PROMPT',
      'GIT_WORK_TREE',
    ]);
  });

  it('fetches nothing that is missing', async () => {
    const r = makeRepo('part');
    put(r, 'wiki/a.md', 'a\n');
    const blob = git(r, 'rev-parse', 'HEAD:wiki/a.md').trim();
    const full = `${r}-full`;
    git(path.dirname(r), 'clone', '-q', '--bare', r, full);
    git(r, 'config', 'remote.origin.url', full);
    git(r, 'config', 'remote.origin.promisor', 'true');
    git(r, 'config', 'extensions.partialClone', 'origin');
    git(r, 'config', 'core.repositoryFormatVersion', '1');
    git(r, 'config', 'protocol.allow', 'always');
    const object = path.join(
      r,
      '.git/objects',
      blob.slice(0, 2),
      blob.slice(2),
    );
    rmSync(object, { force: true });
    expect((await ask(rulesOf(r), ['show', 'HEAD'])).isError).toBe(true);
    expect(existsSync(object)).toBe(false);
    expect(readdirSync(path.join(r, '.git/objects/pack'))).toEqual([]);
  });
});

describe('git_read starts no program that a repository names', () => {
  let r: string;
  let marks: string;
  let before: string;
  /** A command that leaves a file with this name behind. */
  const mark = (name: string) =>
    `"${posix(process.execPath)}" "${posix(path.join(marks, 'mark.cjs'))}" ${name}`;
  const left = () =>
    readdirSync(marks).filter((name) => name.startsWith('ran-'));

  beforeEach(() => {
    r = makeRepo('traps');
    marks = path.join(path.dirname(r), 'marks');
    mkdirSync(marks);
    writeFileSync(
      path.join(marks, 'mark.cjs'),
      `require('node:fs').writeFileSync(require('node:path').join(__dirname, 'ran-' + process.argv[2]), '')`,
    );
    put(r, 'wiki/a.md', 'one\n');
    put(r, '.gitattributes', '*.md diff=trap filter=trap\n');
    before = git(r, 'rev-parse', 'HEAD').trim();
    put(r, 'wiki/a.md', 'one\ntwo\n');
    // A commit that says it is signed, so that showing the signature starts the program for it.
    const raw = git(r, 'cat-file', 'commit', 'HEAD');
    const signed = raw.replace(
      '\n\n',
      '\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n',
    );
    const file = path.join(marks, 'commit');
    writeFileSync(file, signed);
    const id = git(r, 'hash-object', '-t', 'commit', '-w', file).trim();
    git(r, 'update-ref', 'HEAD', id);

    const script = path.join(marks, 'program');
    writeFileSync(script, `#!/bin/sh\n${mark('program')}\n`, { mode: 0o755 });
    const hooks = path.join(marks, 'hooks');
    mkdirSync(hooks);
    for (const name of ['post-index-change', 'reference-transaction'])
      writeFileSync(
        path.join(hooks, name),
        `#!/bin/sh\n${mark(`hook-${name}`)}\n`,
        { mode: 0o755 },
      );
    for (const [key, value] of [
      ['diff.trap.command', mark('command')],
      ['diff.trap.textconv', mark('textconv')],
      ['diff.external', mark('external')],
      ['filter.trap.clean', mark('clean')],
      ['filter.trap.smudge', mark('smudge')],
      ['filter.trap.process', mark('process')],
      ['core.fsmonitor', mark('fsmonitor')],
      ['core.hooksPath', posix(hooks)],
      ['core.pager', mark('pager')],
      ['pager.log', mark('pager-log')],
      ['pager.diff', mark('pager-diff')],
      ['gpg.program', posix(script)],
      ['log.showSignature', 'true'],
      ['format.pretty', 'format:%G?'],
      ['pretty.mine', 'format:%G?'],
      ['alias.log', `!${mark('alias')}`],
      ['log.follow', 'true'],
      ['color.ui', 'always'],
    ] as const)
      git(r, 'config', key, value);
    // As new as the index: git cannot tell without a look whether it changed.
    writeFileSync(path.join(r, 'wiki/a.md'), 'one\ntwo\nthree\n');
  });

  it('for all that it takes', async () => {
    const said: string[] = [];
    for (const args of [
      ['diff', before, 'HEAD'],
      ['diff', '--stat', before, 'HEAD'],
      ['diff', '--patch', '--stat', `${before}..HEAD`, '--', 'wiki/a.md'],
      ['log'],
      ['log', '-p'],
      ['log', '--oneline', '-p', '--', 'wiki/a.md'],
      ['log', '--format=%h %s', '--name-only'],
      ['show', 'HEAD'],
      ['show', '--stat', '--format=%H', 'HEAD', '--', 'wiki/'],
      ['rev-parse', 'HEAD'],
      ['show', 'HEAD:wiki/a.md'],
    ])
      said.push(await gives(rulesOf(r), ...args));
    expect(left()).toEqual([]);
    expect(said[0]).toContain('+two');
    // From the commits and not from the folder.
    expect(said.join('')).not.toContain('three');
    expect(said.join('')).not.toContain('\u001b');
  });

  it('while each of these traps works', () => {
    const tries = (name: string, ...args: string[]) => {
      try {
        git(r, ...args);
      } catch {
        // A program that says nothing back can end git with an error.
      }
      expect(left(), args.join(' ')).toContain(`ran-${name}`);
    };
    tries('fsmonitor', 'status');
    tries('process', 'diff', 'HEAD');
    git(r, 'config', '--unset', 'filter.trap.process');
    tries('clean', 'diff', 'HEAD');
    // Also between two commits: a program for differences is given files, and those are filtered first.
    tries('smudge', 'diff', before, 'HEAD');
    tries('command', 'diff', before, 'HEAD');
    tries('textconv', 'show', 'HEAD');
    tries('program', 'log', '--show-signature');
    writeFileSync(path.join(r, '.gitattributes'), '');
    tries('external', 'diff', before, 'HEAD');
  });

  it('also not for a repository in the repository', async () => {
    const inner = path.join(r, 'inner');
    git(r, 'init', '-q', 'inner');
    for (const [key, value] of [
      ['user.name', 'x'],
      ['user.email', 'x@example.com'],
    ] as const)
      git(inner, 'config', key, value);
    commitFile(inner, 'b.txt', 'INNER-ONE\n');
    // These would run for `git add` itself.
    git(r, 'config', '--unset', 'core.fsmonitor');
    git(r, 'config', '--remove-section', 'filter.trap');
    git(r, 'add', 'inner');
    git(r, 'commit', '-q', '-m', 'inner one');
    commitFile(inner, 'b.txt', 'INNER-TWO\n', 'inner words');
    git(inner, 'config', 'diff.external', mark('inner'));
    git(r, 'add', 'inner');
    git(r, 'commit', '-q', '-m', 'inner two');
    git(r, 'config', 'diff.submodule', 'diff');
    for (const name of left()) rmSync(path.join(marks, name));
    for (const args of [
      ['diff', 'HEAD~1', 'HEAD', '--', 'inner'],
      ['log', '-p', '--', 'inner'],
      ['show', 'HEAD'],
    ]) {
      const said = await gives(rulesOf(r), ...args);
      expect(said).toContain('Subproject commit');
      expect(said).not.toMatch(/INNER|inner words/);
    }
    expect(left()).toEqual([]);
  });

  it('and changes nothing in the repository', async () => {
    const look = () =>
      readdirSync(path.join(r, '.git'), { recursive: true }).map(String).sort();
    const was = look();
    await gives(rulesOf(r), 'diff', before, 'HEAD');
    await gives(rulesOf(r), 'log', '-p');
    expect(look()).toEqual(was);
  });
});

describe('git_read has limits', () => {
  it('cuts a very long answer', async () => {
    const r = makeRepo('long');
    put(r, 'wiki/long.md', 'é line\n'.repeat(400_000));
    for (const run of [runGitHere, loopbackGitHost().run]) {
      setGitRun(run);
      const said = await gives(rulesOf(r), 'show', 'HEAD');
      expect(said.length).toBeLessThan(200_200);
      expect(said).toContain('é line');
      expect(said).toMatch(
        /\n\nCut after 200000 characters\. Ask for fewer files, or use --stat first\.$/,
      );
      expect(await gives(rulesOf(r), 'show', '-p', '--stat', 'HEAD')).toMatch(
        /\n\nCut after 200000 characters\. Ask for one folder, or use --shortstat or --diff-filter=D\.$/,
      );
      expect(await gives(rulesOf(r), 'show', 'HEAD:wiki/long.md')).toMatch(
        /\n\nCut after 200000 characters: the file is longer\.$/,
      );
    }
  });

  it('gives git 30 seconds, and says so when they are over', async () => {
    let given: number | undefined;
    setGitRun(async (job) => {
      given = job.timeoutMs;
      throw new GitTimeoutError('git log timed out');
    });
    expect(await ask(rules, ['log'])).toEqual({
      text: 'Stopped after 30 seconds. Ask for fewer files or commits.',
      isError: true,
    });
    expect(given).toBe(30_000);
  });

  it('ends git when the run is stopped', async () => {
    const stop = new AbortController();
    setGitRun(
      (_, hooks) =>
        new Promise((_resolve, reject) => {
          hooks!.signal!.addEventListener('abort', () =>
            reject(new GitAbortedError('git log was stopped')),
          );
          stop.abort();
        }),
    );
    const STOPPED = { text: 'Stopped before it was done.', isError: true };
    expect(await ask(rules, ['log'], stop.signal)).toEqual(STOPPED);
    const run = vi.fn(runGitHere);
    setGitRun(run);
    expect(await ask(rules, ['log'], stop.signal)).toEqual(STOPPED);
    expect(run).not.toHaveBeenCalled();
  });

  it('says so when there is no git, and names no path when git fails', async () => {
    setGitRun(async () => {
      throw Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' });
    });
    expect((await ask(rules, ['log'])).text).toMatch(/^Git isn't installed/);
    setGitRun(async () => {
      throw Object.assign(new Error('x'), {
        code: 128,
        stderr: `fatal: ${repo} is broken`,
      });
    });
    expect((await ask(rules, ['log'])).text).toBe('Git could not do that.');
  });

  it('tells the model what it takes', () => {
    const { name, description } = gitTool(rules);
    expect(name).toBe('git_read');
    expect(description).toContain('--name-only');
    expect(description).toContain(
      '["diff", "--stat", "3f2a9c1", "HEAD", "--", "wiki/", ":(exclude)sources/azure/"]',
    );
  });
});
