import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closedForCodex, closedInCodex } from './codexPerson';
import { git } from '../test-helpers/gitRepo';
import { judge } from './folderRules';

let root: string;
let home: string;
let company: string;
let work: string;
const q = (...names: string[]) => JSON.stringify(path.join(root, ...names));
beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-person-')),
  );
  home = path.join(root, 'codex');
  work = path.join(root, 'data', 'work');
  company = path.join(root, 'company', 'requirements.toml');
  for (const d of [home, work, path.dirname(company)])
    fs.mkdirSync(d, { recursive: true });
  vi.stubEnv('HOME', root);
  vi.stubEnv('USERPROFILE', root);
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});
const person = (text: string) =>
  fs.writeFileSync(path.join(home, 'config.toml'), text);

/** Of these paths in the work, those that are closed. */
const closedOf = async (files: string[], folders = [work]) => {
  const closed = await closedInCodex(folders, home, { company });
  const rules = { base: work, read: folders, write: folders, closed };
  const shut: string[] = [];
  for (const f of files) {
    const read = await judge(rules, 'read', f);
    const write = await judge(rules, 'write', f);
    // A deny is for both.
    if (!read.ok) expect(write.ok, f).toBe(false);
    if (!read.ok) shut.push(f);
  }
  return shut;
};

describe('what a person closed in Codex', () => {
  it('is nothing without files, and without a profile that is chosen', async () => {
    expect(await closedInCodex([work], home, { company })).toEqual([]);
    person(`model = "gpt-5.4"\n[permissions.other.filesystem]\n"/" = "deny"\n`);
    expect(await closedInCodex([work], home, { company })).toEqual([]);
  });

  it('is what the chosen profile and those it builds on deny', async () => {
    person(`default_permissions = "mine"
[permissions.base]
extends = ":workspace"
[permissions.base.filesystem]
glob_scan_max_depth = 3
${q('data', 'work', 'a')} = "deny"
${q('data', 'work', 'opened')} = "deny"
"~/data/work/home.txt" = "none"
[permissions.base.filesystem.":workspace_roots"]
"**/*.env" = "deny"
"secret.txt" = "deny"
"src" = "write"
[permissions.mine]
extends = "base"
[permissions.mine.filesystem]
${q('data', '**', '*.pem')} = "deny"
${q('data', 'work', 'opened')} = "read"
[permissions.mine.filesystem.${q('data', 'work', 'sub')}]
"k[12].txt" = "deny"
"all/**" = "deny"
[permissions.other.filesystem]
${q('data', 'work', 'free')} = "deny"
`);
    const shut = [
      'a',
      'a/deep/x',
      'home.txt',
      '.env',
      'deep/x.env',
      'X.ENV',
      'secret.txt',
      'x.pem',
      'deep/er/x.pem',
      'sub/k1.txt',
      'sub/all/x',
    ];
    const open = ['b', 'opened/x', 'deep/secret.txt', 'src/x', 'free'];
    expect(await closedOf([...shut, ...open])).toEqual(shut);
  });

  it('closes in each folder of the run, and in the folders the profile adds', async () => {
    const other = path.join(root, 'other');
    const added = path.join(root, 'added');
    person(`default_permissions = "m"
[permissions.m.workspace_roots]
"~/added" = true
"~/off" = false
[permissions.m.filesystem.":project_roots"]
"k" = "deny"
"~/other/h" = "deny"
"**.env" = "deny"
`);
    const shut = [
      path.join(work, 'k'),
      path.join(other, 'k'),
      path.join(other, 'h'),
      path.join(work, 'd', 'x.env'),
    ];
    const open = [path.join(work, 'd', 'k'), path.join(other, 'x')];
    expect(await closedOf([...shut, ...open], [work, other])).toEqual(shut);
    const closed = await closedInCodex([work], home, { company });
    expect(closed.map((c) => c.folder)).toContain(added);
    expect(closed.map((c) => c.folder)).not.toContain(path.join(root, 'off'));
  });

  it('goes by the real path of a closed path that is a link', async () => {
    fs.mkdirSync(path.join(work, 'real'));
    fs.symlinkSync(path.join(work, 'real'), path.join(root, 'l'), 'junction');
    person(
      `default_permissions = "m"\n[permissions.m.filesystem]\n${q('l')} = "deny"\n`,
    );
    expect(await closedOf(['real/x', 'x'])).toEqual(['real/x']);
  });

  it('leaves the folder of the run open when a narrower rule opens it', async () => {
    const config = (rules: string, more = '') =>
      person(
        `default_permissions = "m"\n[permissions.m]\n${more}\n[permissions.m.filesystem]\n"~/data" = "deny"\n${rules}`,
      );
    config('');
    expect(await closedOf(['x'])).toEqual(['x']);
    config('"~/data/work" = "read"');
    expect(await closedOf(['x'])).toEqual([]);
    config('":workspace_roots" = "write"');
    expect(await closedOf(['x'])).toEqual([]);
    config('', 'extends = ":workspace"');
    expect(await closedOf(['x'])).toEqual([]);
    // All of the disk but the folders of the work.
    config('":root" = "deny"\n":workspace_roots" = "write"');
    expect(await closedOf(['x'])).toEqual([]);
    config('":root" = "deny"');
    expect(await closedOf(['x'])).toEqual(['x']);
    config('', 'extends = ":read-only"');
    expect(await closedOf(['x'])).toEqual(['x']);
    // Another folder of the run is not opened by it.
    config('"~/data/work" = "read"');
    const other = path.join(root, 'data', 'other');
    expect(await closedOf([path.join(other, 'x')], [work, other])).toHaveLength(
      1,
    );
    // What is just as narrow is closed.
    config('"~/data/work" = "deny"\n":workspace_roots" = "write"');
    expect(await closedOf(['x'])).toEqual(['x']);
  });

  it('stops at a profile that builds on itself', async () => {
    person(
      `default_permissions = "a"\n[permissions.a]\nextends = "b"\n[permissions.b]\nextends = "a"\n[permissions.b.filesystem]\n"~/data/work/k" = "deny"\n`,
    );
    expect(await closedOf(['k', 'x'])).toEqual(['k']);
  });
});

describe('what the company closed in Codex', () => {
  it('holds whatever the person set, and nothing opens it', async () => {
    fs.writeFileSync(
      company,
      `[permissions.filesystem]\ndeny_read = [${q('data', 'work', 'a')}, "~/data/**/*.key", "rel"]\n`,
    );
    person(
      `default_permissions = "m"\n[permissions.m.filesystem]\n"~/data/work/a" = "read"\n`,
    );
    expect(await closedOf(['a/x', 'd/x.key', 'b'])).toEqual(['a/x', 'd/x.key']);
    expect(
      (await closedInCodex([work], home, { company })).map((c) => c.folder),
    ).toContain(path.dirname(company));
  });

  it('can have the profile that is used', async () => {
    fs.writeFileSync(
      company,
      `default_permissions = "theirs"\n[permissions.theirs.filesystem]\n"~/data/work/a" = "deny"\n`,
    );
    expect(await closedOf(['a', 'b'])).toEqual(['a']);
  });
});

describe('what the folders of a run close in Codex', () => {
  const project = (dir: string, text: string) => {
    fs.mkdirSync(path.join(dir, '.codex'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.codex', 'config.toml'), text);
  };
  const profile = (...rules: string[]) =>
    `[permissions.m.filesystem]\n${rules.join('\n')}\n`;

  it('holds there, over the settings of the person, and opens nothing', async () => {
    person(`default_permissions = "m"\n${profile('"~/data/work/a" = "deny"')}`);
    const other = path.join(root, 'data', 'other');
    project(
      work,
      profile(
        '"~/data/work/a" = "write"',
        '":workspace_roots" = { "k" = "deny" }',
      ),
    );
    const files = ['a', 'k', 'b', path.join(other, 'k')];
    expect(await closedOf(files, [work, other])).toEqual(['a', 'k']);
  });

  it('can be a profile of its own, and does not open what a wide rule closes', async () => {
    person(`default_permissions = "m"\n${profile('"~/data" = "deny"')}`);
    project(
      work,
      `default_permissions = "p"\n[permissions.p.filesystem]\n"~/data/work" = "write"\n`,
    );
    expect(await closedOf(['x'])).toEqual(['x']);
    person('');
    project(
      work,
      `default_permissions = "p"\n[permissions.p.filesystem]\n"~/data/work/k" = "deny"\n`,
    );
    expect(await closedOf(['k', 'x'])).toEqual(['k']);
  });

  it('is read up to the top of the repository', async () => {
    git(work, 'init', '-q', '-b', 'main');
    const sub = path.join(work, 'sub');
    fs.mkdirSync(sub);
    project(
      work,
      `default_permissions = "m"\n${profile('":workspace_roots" = { "k" = "deny" }')}`,
    );
    expect(
      await closedOf(
        ['k', 'sub/k', 'sub/x'].map((f) => path.join(work, f)),
        [sub],
      ),
    ).toContain(path.join(sub, 'k'));
  });

  it('is named when it cannot be read', async () => {
    project(work, 'x = "');
    await expect(closedInCodex([work], home, { company })).rejects.toThrow(
      path.join(work, '.codex', 'config.toml'),
    );
  });
});

describe('a profile that is in no file', () => {
  it('is an error that names the file it is chosen in, unless Codex brings it', async () => {
    const config = path.join(home, 'config.toml');
    for (const text of [
      'default_permissions = "gone"\n',
      'default_permissions = "m"\n[permissions.m]\nextends = "gone"\n',
    ]) {
      person(text);
      await expect(closedInCodex([work], home, { company })).rejects.toThrow(
        config,
      );
    }
    person('default_permissions = ":workspace"\n');
    expect(await closedInCodex([work], home, { company })).toEqual([]);
    person('');
    fs.writeFileSync(company, 'default_permissions = "gone"\n');
    await expect(closedInCodex([work], home, { company })).rejects.toThrow(
      company,
    );
  });
});

it('keeps closed what one name of the folders of the work closes and the other opens', async () => {
  person(`default_permissions = "m"
[permissions.base.filesystem.":project_roots"]
"s" = "deny"
[permissions.m]
extends = "base"
[permissions.m.filesystem.":workspace_roots"]
"s" = "write"
`);
  expect(await closedOf(['s', 'x'])).toEqual(['s']);
});

it('adds the company’s profile when the person’s is not allowed', async () => {
  const theirs = (allowed: string) =>
    fs.writeFileSync(
      company,
      `default_permissions = "c"\n[allowed_permission_profiles]\n${allowed}\n[permissions.c.filesystem]\n"~/data/work/c" = "deny"\n`,
    );
  person(
    `default_permissions = "m"\n[permissions.m.filesystem]\n"~/data/work/m" = "deny"\n`,
  );
  theirs('c = true');
  expect(await closedOf(['c', 'm', 'x'])).toEqual(['c', 'm']);
  theirs('c = true\nm = false');
  expect(await closedOf(['c', 'm', 'x'])).toEqual(['c', 'm']);
  theirs('c = true\nm = true');
  expect(await closedOf(['c', 'm', 'x'])).toEqual(['m']);
});

it('reads a pattern with many marks at once', async () => {
  const many = Array(30).fill('a**b').join('/');
  person(
    `default_permissions = "m"\n[permissions.m.filesystem]\n"~/data/work/${many}" = "deny"\n`,
  );
  const began = performance.now();
  expect(await closedOf([many.replaceAll('**', 'x'), 'c'])).toEqual([
    many.replaceAll('**', 'x'),
  ]);
  expect(performance.now() - began).toBeLessThan(1000);
});

it('leaves a folder that Shellie made open when one above it is closed', async () => {
  person(`default_permissions = "m"
[permissions.m.filesystem]
"~/data" = "deny"
"~/data/**/*.pem" = "deny"
"~/data/work/k" = "deny"
`);
  const shut = async (isMade: boolean) => {
    const closed = await closedInCodex([work], home, { company, isMade });
    const rules = { base: work, read: [work], write: [], closed };
    const out: string[] = [];
    for (const f of ['x', 'd/a.pem', 'k'])
      if (!(await judge(rules, 'read', f)).ok) out.push(f);
    return out;
  };
  expect(await shut(true)).toEqual(['d/a.pem', 'k']);
  expect(await shut(false)).toEqual(['x', 'd/a.pem', 'k']);
});

describe('a file with rules that cannot be read', () => {
  it.each([
    ['is not TOML', 'password = "hunter2\n'],
    ['has something else for the rules', 'permissions = "hunter2"\n'],
    [
      'has a path that is none',
      'default_permissions = "m"\n[permissions.m.filesystem]\n"hunter2/x" = "deny"\n',
    ],
  ])('is named, and nothing of what it holds: %s', async (_, text) => {
    person(text);
    const e = await closedInCodex([work], home, { company }).catch((x) => x);
    expect(e.reason).toContain(path.join(home, 'config.toml'));
    expect(JSON.stringify(e) + e.stack + String(e.cause)).not.toContain(
      'hunter2',
    );
  });
  it('is also one that is no file', async () => {
    fs.mkdirSync(company);
    await expect(closedInCodex([work], home, { company })).rejects.toThrow(
      company,
    );
  });
  it('is not one that begins with a mark of its encoding', async () => {
    person(
      `\uFEFFdefault_permissions = "m"\n[permissions.m.filesystem]\n"~/data/work/k" = "deny"\n`,
    );
    expect(await closedOf(['k'])).toEqual(['k']);
  });
});

it('holds to what each folder closes for Claude Code too', async () => {
  const other = path.join(root, 'other');
  for (const [dir, rule] of [
    [work, 'Read(./hr/**)'],
    [other, 'Edit(x.md)'],
  ] as const) {
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.claude', 'settings.json'),
      JSON.stringify({ permissions: { deny: [rule] } }),
    );
  }
  const closed = await closedForCodex([work, other], home, { company });
  const rules = { base: work, read: [work], write: [work, other], closed };
  const may = async (use: 'read' | 'write', f: string) =>
    (await judge(rules, use, f)).ok;
  expect(await may('read', 'hr/a')).toBe(false);
  expect(await may('read', path.join(other, 'hr', 'a'))).toBe(true);
  expect(await may('read', path.join(other, 'x.md'))).toBe(true);
  expect(await may('write', path.join(other, 'x.md'))).toBe(false);
});
