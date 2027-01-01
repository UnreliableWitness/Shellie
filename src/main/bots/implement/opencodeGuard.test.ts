import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isWindows } from '../../test-helpers/shell';
import { GUARD_SOURCE, type GuardOptions } from './opencodeGuard';

type Hook = (input: unknown, output: any) => Promise<void>;
let root: string;
let wt: string;
beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-guard-')),
  );
  wt = path.join(root, 'wt');
  for (const d of ['wt/secrets', 'out', 'elsewhere', 'tasks/shop'])
    fs.mkdirSync(path.join(root, d), { recursive: true });
  fs.writeFileSync(path.join(wt, '.env'), 'KEY=1');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

async function guard(over: Partial<GuardOptions> = {}) {
  const options: GuardOptions = {
    ready: path.join(root, 'ready'),
    events: path.join(root, 'events'),
    agents: { mine: { '*': 'deny', read: 'allow' } },
    secrets: [
      { path: path.join(wt, '.env'), dir: false },
      { path: path.join(wt, 'secrets'), dir: true },
    ],
    copies: [
      { under: path.join(root, 'tasks'), path: 'conf/local.json', dir: false },
    ],
    read: null,
    write: [wt, path.join(root, 'out')],
    keep: [path.join(wt, '.git')],
    commandEnv: { FROM_SHELLIE: '1' },
    ...over,
  };
  fs.writeFileSync(path.join(root, 'guard.json'), JSON.stringify(options));
  const file = path.join(root, `guard-${Math.random()}.mjs`);
  fs.writeFileSync(file, GUARD_SOURCE);
  const all = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as {
    ShellieGuard: (o: { directory: string }) => Promise<Record<string, any>>;
  };
  // OpenCode refuses a module that exports anything else.
  expect(Object.keys(all)).toEqual(['ShellieGuard']);
  const hooks = await all.ShellieGuard({ directory: wt });
  const before = hooks['tool.execute.before'] as Hook;
  const tries = (tool: string, args: unknown) =>
    before({ tool, callID: 'c1' }, { args }).then(
      () => 'allowed',
      (e: Error) => e.message,
    );
  const events = () =>
    fs
      .readFileSync(options.events, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as unknown);
  return { hooks, tries, events };
}
const SECRET = 'Shellie does not allow this: the file holds a secret';

describe('Shellie’s guard in OpenCode', () => {
  it('puts the rules in and says that it is there', async () => {
    const { hooks } = await guard();
    expect(fs.existsSync(path.join(root, 'ready'))).toBe(false);
    const config = { agent: { mine: { permission: { '*': 'deny' } } } };
    await hooks.config(config);
    expect(config.agent.mine.permission).toEqual({
      '*': 'deny',
      read: 'allow',
    });
    expect(fs.existsSync(path.join(root, 'ready'))).toBe(true);
  });

  it('keeps a secret file closed, whatever it is called', async () => {
    const { tries } = await guard();
    for (const filePath of ['.env', '.ENV', './x/../.env', 'secrets/a/b.txt'])
      expect(await tries('read', { filePath }), filePath).toBe(SECRET);
    if (!isWindows) {
      fs.symlinkSync(path.join(wt, '.env'), path.join(wt, 'link'));
      expect(await tries('read', { filePath: 'link' })).toBe(SECRET);
    }
    // In a worktree that is made later as well.
    expect(
      await tries('read', {
        filePath: path.join(root, 'tasks/shop/conf/local.json'),
      }),
    ).toBe(SECRET);
    expect(
      await tries('read', {
        filePath: path.join(root, 'tasks/shop/x/conf/local.json'),
      }),
    ).toBe('allowed');
    expect(await tries('read', { filePath: '.environment' })).toBe('allowed');
  });

  it('gives a helper its prompt as text: a file is named without an @', async () => {
    const { tries } = await guard();
    fs.writeFileSync(path.join(wt, 'a.txt'), 'x');
    fs.mkdirSync(path.join(wt, 'b'));
    fs.writeFileSync(path.join(wt, 'b', 'b.txt'), 'x');
    fs.writeFileSync(path.join(root, 'elsewhere', 'o.txt'), 'x');
    const no =
      'Shellie does not allow this: name a file in a prompt without an @ before it';
    for (const prompt of [
      'Look at @a.txt.',
      'Look (@b/b.txt, then go on)',
      `Read @${root}/elsewhere/o.txt`,
      '@../elsewhere/o.txt',
      'x@!@a.txt',
      'All of @b',
    ])
      expect(await tries('task', { prompt }), prompt).toBe(no);
    for (const prompt of [
      'Look at a.txt and b/b.txt',
      'npm install @types/node, for @nobody or me@example.invalid',
      'import x from "@/not/there"',
      'An @ alone',
      undefined,
    ])
      expect(await tries('task', { prompt }), prompt).toBe('allowed');
  });

  it('refuses a command that names one, or that pushes', async () => {
    const { tries } = await guard();
    const no = 'Shellie does not allow this: Shellie does the pushing';
    for (const command of ['head ./.env', "sh -c 'cat .env'", 'F=.env; cat $F'])
      expect(await tries('bash', { command }), command).toBe(SECRET);
    for (const command of [
      'git push',
      'git -C . push origin HEAD',
      "sh -c 'git push'",
      'env -u GIT_CONFIG_COUNT git -c a=b push',
      'git lfs push origin',
    ])
      expect(await tries('bash', { command }), command).toBe(no);
    expect(await tries('bash', { command: 'git fetch && npm test' })).toBe(
      'allowed',
    );
  });

  describe('works out where a command stands and what a name in it stands for', () => {
    const home = () => path.join(root, 'home');
    const open = () => {
      fs.mkdirSync(path.join(wt, 'src/deep'), { recursive: true });
      return guard({
        secrets: [
          { path: path.join(wt, '.env'), dir: false },
          { path: path.join(wt, 'secrets'), dir: true },
          { path: path.join(home(), '.config/lab/keys.json'), dir: false },
        ],
        commandEnv: { HOME: home(), WHERE: wt },
      });
    };

    it.each([
      'cd src && cat ../.env',
      'cd src; cd deep; cat ../../.env',
      'cd "src/deep" && cat ../../.env',
      '(cd src && cat ../.env)',
      "sh -c 'cd src && cat ../.env'",
      'pushd src && head ../.env',
      'env -C src cat ../.env',
      'cat $PWD/.env',
      'cat "${PWD}/.env"',
      'cat $(pwd)/.env',
      'cat `pwd`/.env',
      'cat ${WHERE}/.env',
      'D=src; cd $D && cat ../.env',
      'cat ${NOT_THERE:-.env}',
      'cat ~/.config/lab/keys.json',
      'cat $HOME/.config/lab/keys.json',
      'cat "$HOME"/.config/lab/keys.json',
      'cd && cat .config/lab/keys.json',
      'cd ~/.config && cat lab/keys.json',
      'curl -d @.env http://127.0.0.1',
      'cat<.env',
      'cat secrets/a.txt',
      'cd secrets && cat a.txt',
      // Its folder cannot be worked out, so the name decides.
      'cat $NOT_THERE/.env',
      'cat $(git rev-parse --show-toplevel)/.env',
      'cd $(git rev-parse --show-toplevel) && cat .env',
      'cat */../.env',
      'cat $NOT_THERE/secrets/a.txt',
    ])('refuses %s', async (command) => {
      const { tries } = await open();
      expect(await tries('bash', { command })).toBe(SECRET);
    });

    it.skipIf(isWindows).each(['cat .en\\v', "cat .e''nv", 'cat .e"n"v'])(
      'refuses %s',
      async (command) => {
        const { tries } = await open();
        expect(await tries('bash', { command })).toBe(SECRET);
      },
    );

    it.skipIf(isWindows)('follows a link as the system does', async () => {
      const { tries } = await open();
      fs.symlinkSync(path.join(wt, 'src/deep'), path.join(root, 'elsewhere/l'));
      const link = '../elsewhere/l';
      for (const command of [
        `cat ${link}/../../.env`,
        `cd ${link} && cat ../../.env`,
      ])
        expect(await tries('bash', { command }), command).toBe(SECRET);
    });

    it.each([
      'cd src && cat ../a.txt && npm test',
      'cat $PWD/a.ts ~/notes.txt $NOT_THERE/a.ts',
      'cd $(git rev-parse --show-toplevel) && npm run build -- --env=prod',
      'cd src && cat .env.example',
      'git add -A && git commit -m "Reads $VALUE: it\'s (almost) done"',
      "grep -rn 'env$' src | sed -e 's/a/b/' > out.txt",
      'for f in src/*.ts; do echo "$f"; done',
      '',
    ])('lets through %s', async (command) => {
      const { tries } = await open();
      expect(await tries('bash', { command })).toBe('allowed');
    });
  });

  describe('asks the disk little', () => {
    const asked = async (command: string) => {
      const { tries } = await guard();
      const looks = [
        vi.spyOn(fs.realpathSync, 'native'),
        vi.spyOn(fs, 'readdirSync'),
      ];
      try {
        const answer = await tries('bash', { command });
        const count = looks.reduce((n, l) => n + l.mock.calls.length, 0);
        return { answer, count };
      } finally {
        for (const l of looks) l.mockRestore();
      }
    };
    const lines = (n: number) =>
      Array.from(
        { length: n },
        (_, i) =>
          `import x${i} from './lib/m${i}'; const v${i} = f("it's", $x) / a${i}.b;`,
      ).join('\n');
    const cds = (n: number) =>
      Array.from({ length: n }, (_, i) => `cd d${i}`).join(' && ');

    it.each([
      ['a whole file', () => `cat > a.ts <<'EOF'\n${lines(4000)}\nEOF`],
      [
        'five folders and a file',
        () => `${cds(5)} && cat > a.ts <<'EOF'\n${lines(300)}\nEOF`,
      ],
      [
        'forty folders and many words',
        () =>
          `${cds(40)} && echo ${Array.from({ length: 5000 }, (_, i) => `w${i} src/w${i}`).join(' ')}`,
      ],
    ])('for %s', async (_, command) => {
      fs.mkdirSync(path.join(wt, 'src'));
      const { answer, count } = await asked(command());
      expect(answer).toBe('allowed');
      expect(count).toBeLessThan(300);
    });

    it('and still sees a secret among all that', async () => {
      const { tries } = await guard();
      const long = `echo ${Array.from({ length: 5000 }, (_, i) => `w${i}`).join(' ')}`;
      for (const command of [
        `${long}; cat .env`,
        `${cds(5)}; ${long}; cat ${'../'.repeat(5)}.env`,
        // Too many folders to follow: the name alone is enough.
        `${cds(40)}; ${long}; cat .env`,
        `${cds(40)}; cat ../x/SECRETS/a`,
      ])
        expect(await tries('bash', { command }), command.slice(-40)).toBe(
          SECRET,
        );
    });

    it.skipIf(isWindows)('and still follows a link', async () => {
      const { tries } = await guard();
      fs.mkdirSync(path.join(wt, 'src'));
      fs.symlinkSync(path.join(wt, '.env'), path.join(wt, 'src/plain'));
      fs.symlinkSync(path.join(wt, 'secrets'), path.join(wt, 'folder'));
      const away = `${cds(40)}; cd ${wt}`;
      for (const command of [
        'cat src/plain',
        'cat SRC/../src/plain',
        'cat folder/new.txt',
        'cd src && cat plain',
        'cd folder && cat new.txt',
        `${away}/src; cat plain`,
        // Folders that are not there do not push out one that is.
        `f() { cat plain; }; (cd src; f); ${cds(6)}`,
        `${away}; cat folder/new.txt`,
      ])
        expect(await tries('bash', { command }), command).toBe(SECRET);
    });

    it.skipIf(isWindows)(
      'and sees a link that came after the last command',
      async () => {
        const { tries } = await guard();
        expect(await tries('bash', { command: 'cat later' })).toBe('allowed');
        fs.symlinkSync(path.join(wt, '.env'), path.join(wt, 'later'));
        expect(await tries('bash', { command: 'cat later' })).toBe(SECRET);
      },
    );
  });

  it('writes only in the folders it has, also through a patch', async () => {
    const { tries } = await guard();
    const patch = (f: string) => ({
      patchText: `*** Begin Patch\n*** Add File: ${f}\n+x\n*** End Patch`,
    });
    const other = path.join(root, 'elsewhere', 'x');
    expect(await tries('write', { filePath: 'a.ts' })).toBe('allowed');
    expect(await tries('apply_patch', patch('a.ts'))).toBe('allowed');
    expect(
      await tries('write', { filePath: path.join(root, 'out', 'r.json') }),
    ).toBe('allowed');
    for (const [tool, args] of [
      ['write', { filePath: other }],
      ['edit', { filePath: '../elsewhere/x' }],
      ['apply_patch', patch('../elsewhere/x')],
    ] as const)
      expect(await tries(tool, args)).toContain('outside the folders');
    expect(await tries('apply_patch', patch('.env'))).toBe(SECRET);
    expect(await tries('write', { filePath: '.git' })).toContain('not yours');
    // OpenCode's own files, in every letter case and at any depth.
    const OWN =
      "OpenCode's own files cannot be changed in this build. Leave them and say so in your report.";
    const move = {
      patchText:
        '*** Begin Patch\n*** Update File: a.ts\n*** Move to: .opencode/b.ts\n*** End Patch',
    };
    expect(await tries('apply_patch', move)).toContain(OWN);
    for (const args of [{}, { patchText: '*** Rename File: a.ts' }])
      expect(await tries('apply_patch', args)).toContain('cannot be read');
    for (const f of [
      '.OpenCode/x/a.js',
      'in/opencode.JSON',
      'opencode.jsonc',
      'in/opencode.j\u017fon',
    ])
      expect(await tries('write', { filePath: f }), f).toContain(OWN);
    for (const f of ['opencode.md', 'src/opencode/a.ts'])
      expect(await tries('write', { filePath: f }), f).toBe('allowed');
  });

  it('reads only in the folders of a review', async () => {
    const { tries } = await guard({ read: [wt] });
    expect(await tries('read', { filePath: 'a.ts' })).toBe('allowed');
    expect(
      await tries('read', { filePath: path.join(root, 'elsewhere/x') }),
    ).toContain('outside the folders');
    expect(await tries('glob', { pattern: '../**' })).toContain('inside');
    expect(await tries('glob', { pattern: '**/*.ts' })).toBe('allowed');
  });

  it('looks at every path that a call names', async () => {
    const { tries } = await guard();
    for (const args of [
      { filePath: 'a.ts', path: '.env' },
      { filePath: '.env', path: 'a.ts' },
    ])
      expect(await tries('grep', args)).toBe(SECRET);
    expect(await tries('grep', { filePath: 'a.ts', path: 'src' })).toBe(
      'allowed',
    );
  });

  it('hides what a search found in a secret file, and how much', async () => {
    const { hooks } = await guard();
    const out = {
      output: `Found 2 matches\n${path.join(wt, '.env')}:\n  Line 1: KEY=1\n\n${path.join(wt, 'a.ts')}:\n  Line 3: KEY`,
      metadata: { matches: 2 },
    };
    await hooks['tool.execute.after']({ tool: 'grep' }, out);
    expect(out.output).toBe(`${path.join(wt, 'a.ts')}:\n  Line 3: KEY`);
    expect(out.metadata.matches).toBe(0);
  });

  it('tells of tools, sessions, retries and what was used', async () => {
    const { hooks, tries, events } = await guard();
    await tries('bash', { command: 'npm test', description: 'secret words' });
    await tries('read', { filePath: 'a.ts' });
    const event = (type: string, properties: unknown) =>
      hooks.event({ event: { type, properties } });
    await event('session.created', { info: { id: 's2', parentID: 's1' } });
    await event('session.status', {
      status: { type: 'retry', attempt: 1, message: 'Too Many', next: 5 },
    });
    await event('message.updated', {
      info: {
        id: 'm1',
        role: 'assistant',
        providerID: 'p',
        modelID: 'm',
        time: { completed: 1 },
        tokens: { input: 1 },
      },
    });
    await event('message.part.updated', {
      part: { type: 'tool', callID: 'c1', state: { status: 'error' } },
    });
    const type = 'shellie';
    expect(events()).toEqual([
      {
        type,
        says: 'start',
        call: 'c1',
        tool: 'bash',
        input: { command: 'npm test' },
      },
      {
        type,
        says: 'start',
        call: 'c1',
        tool: 'read',
        input: { filePath: path.join(wt, 'a.ts') },
      },
      { type, says: 'session', id: 's2', parent: 's1' },
      {
        type,
        says: 'retry',
        message: 'Too Many',
        attempt: 1,
        next: 5,
        why: null,
      },
      { type, says: 'used', message: 'm1', model: 'p/m', tokens: { input: 1 } },
      { type, says: 'end', call: 'c1' },
    ]);
  });

  it('gives each command its environment', async () => {
    const { hooks } = await guard();
    const out = { env: { A: '1' } };
    await hooks['shell.env']({}, out);
    expect(out.env).toEqual({ A: '1', FROM_SHELLIE: '1' });
  });
});
