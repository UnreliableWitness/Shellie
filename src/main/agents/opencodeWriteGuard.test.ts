import { AGENT } from './opencodeUnattended';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { opencodeJobConfig } from '../brain/jobTools';
import { relateOpencodePermission } from '../brain/project/relateAgent';
import { dreamEnv } from '../dreams/opencodeDream';
import { isWindows } from '../test-helpers/shell';
import { loadWriteGuard } from '../test-helpers/writeGuard';
import { denyFiles } from './opencodeUnattended';
import { guardedRun, UnguardedRun } from './opencodeWriteGuard';
import type { runWithInput } from './run';

type Run = typeof runWithInput;
let root: string;
let dir: string;
let data: string;
let brain: string;
beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-write-')),
  );
  dir = path.join(root, 'here');
  data = path.join(root, 'data');
  brain = path.join(root, 'brain');
  for (const d of ['here/wiki', 'here/sources', 'data', 'brain/wiki', 'else'])
    fs.mkdirSync(path.join(root, d), { recursive: true });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const OUTSIDE =
  'Shellie does not allow this: it is outside the folders you may write in';
const CLOSED = 'Shellie does not allow this: this file is not yours to change';
const UNREAD = 'Shellie does not allow this: the patch cannot be read';

const patch = (...lines: string[]) => ({
  patchText: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n'),
});
const move = (to: string, from = 'wiki/a.md') =>
  patch(`*** Update File: ${from}`, `*** Move to: ${to}`, '@@', '-a', '+b');

type Loaded = Awaited<ReturnType<typeof loadWriteGuard>>;
type Tries = Loaded['tries'];
/** `use` in a run with this environment, as the guard's own plugin sees it. */
async function inRun<T>(
  env: Record<string, string>,
  use: (tries: Tries, found: Loaded['found']) => Promise<T>,
): Promise<T> {
  let got: T | undefined;
  await guardedRun((async (cmd) => {
    const { tries, found } = await loadWriteGuard(cmd.env!, dir);
    got = await use(tries, found);
    return '';
  }) as Run)(
    { command: 'opencode', args: [] },
    { cwd: dir, input: '', timeoutMs: 1000, env },
  );
  return got as T;
}
const job = (): Record<string, string> => ({
  OPENCODE_CONFIG_CONTENT: JSON.stringify(opencodeJobConfig(null)),
});
const dream = (over: Partial<Parameters<typeof dreamEnv>[1]> = {}) =>
  dreamEnv({}, { model: 'lab/m1', worktree: dir, dataDir: data, ...over });

describe('the guard for what an OpenCode run writes', () => {
  it('holds a job to its rules, also for where a patch moves a file to', () =>
    inRun(job(), async (tries) => {
      for (const to of [
        'sources/x.md',
        'wiki/way-x.md',
        'wiki/../sources/x.md',
        path.join(dir, 'sources', 'x.md'),
        '.opencode/plugin/x.js',
        'in/.claude/settings.json',
        '.git/config',
        'brain/reads.json',
      ]) {
        expect([to, await tries('apply_patch', move(to))]).toEqual([
          to,
          CLOSED,
        ]);
        expect(await tries('write', { filePath: to })).toBe(CLOSED);
        expect(await tries('edit', { filePath: to })).toBe(CLOSED);
        expect(await tries('apply_patch', move('wiki/b.md', to))).toBe(CLOSED);
        for (const what of ['Add', 'Update', 'Delete'])
          expect(
            await tries('apply_patch', patch(`*** ${what} File: ${to}`)),
          ).toBe(CLOSED);
      }
      expect(await tries('apply_patch', move('wiki/b.md'))).toBe('allowed');
      expect(await tries('apply_patch', move('new/deep/b.md'))).toBe('allowed');
      expect(await tries('write', { filePath: 'wiki/b.md' })).toBe('allowed');
    }));

  it('leaves the other tools alone', () =>
    inRun(job(), async (tries) => {
      expect(await tries('read', { filePath: 'sources/a.md' })).toBe('allowed');
      expect(await tries('grep', { path: 'sources' })).toBe('allowed');
    }));

  it('opens nothing of git’s own folders', async () => {
    fs.mkdirSync(path.join(dir, 'in/.git'), { recursive: true });
    fs.symlinkSync(
      path.join(dir, 'in/.git'),
      path.join(dir, 'wiki/linked'),
      isWindows ? 'junction' : 'dir',
    );
    const own = 'Shellie does not allow this: these files are git’s own';
    for (const env of [job(), dream()])
      await inRun(env, async (tries) => {
        for (const at of [
          '.git',
          '.Git/config',
          'in/.git',
          path.join(dir, 'in', '.git', 'config'),
          'wiki/linked',
          'wiki/../.git/config',
          path.join(brain, '.git'),
        ]) {
          expect([at, await tries('read', { filePath: at })]).toEqual([
            at,
            own,
          ]);
          for (const tool of ['grep', 'glob', 'list'])
            for (const args of [
              { path: at },
              { filePath: 'wiki', path: at },
              { filePath: at, path: 'wiki' },
            ])
              expect([args, await tries(tool, args)]).toEqual([args, own]);
        }
        for (const at of ['.gitignore', 'wiki/git.md', 'in', '.'])
          expect(await tries('read', { filePath: at })).toBe('allowed');
        expect(await tries('grep', { pattern: '.git' })).toBe('allowed');
      });
  });

  it('keeps a job in its folder', () =>
    inRun(job(), async (tries) => {
      for (const to of ['../x.md', path.join(root, 'else', 'x.md'), '../here'])
        expect(await tries('apply_patch', move(to))).not.toBe('allowed');
      expect(await tries('write', { filePath: '../x.md' })).toBe(OUTSIDE);
    }));

  it('looks at a name in any letter case', () =>
    inRun(job(), async (tries) => {
      for (const to of ['Sources/x.md', 'wiki/WAY-x.md', '.OpenCode/x'])
        expect(await tries('apply_patch', move(to))).toBe(CLOSED);
    }));

  it('knows a closed name in look-alike letters', () =>
    inRun(job(), async (tries) => {
      for (const filePath of [
        'AGENT\u017f.md',
        'wiki/AGENT\u017f.md',
        'wiki/deep/agent\u017f.md',
        'wiki/AGENTS\u200d.md',
        '\u017fources/x.md',
      ])
        expect([filePath, await tries('write', { filePath })]).toEqual([
          filePath,
          CLOSED,
        ]);
      expect(await tries('write', { filePath: 'wiki/stra\u00dfe.md' })).toBe(
        'allowed',
      );
    }));

  it('takes no folder for its own by a look-alike name', async () => {
    dir = path.join(root, 'stra\u00dfe');
    fs.mkdirSync(dir);
    await inRun(job(), async (tries) => {
      expect(await tries('write', { filePath: 'wiki/a.md' })).toBe('allowed');
      // A Mac can take both for one folder.
      const other = path.join(root, 'strasse');
      expect(
        await tries('write', { filePath: path.join(other, 'wiki', 'a.md') }),
      ).toBe(fs.existsSync(other) ? 'allowed' : OUTSIDE);
    });
  });

  describe('what the run may not read', () => {
    const relate = (person = {}) => ({
      OPENCODE_CONFIG_CONTENT: JSON.stringify(
        opencodeJobConfig(
          null,
          relateOpencodePermission([
            { repository: 'r', folder: path.join(root, 'else'), role: null },
          ]),
          person,
        ),
      ),
    });
    const shut = 'Shellie does not allow this: this file is closed';
    const grep = (...files: string[]) =>
      `Found ${files.length} matches\n${files.map((f) => `${f}:\n  Line 1: TEXT of ${f}:\n  Line 2: b`).join('\n\n')}`;

    it('is not read under a name in another case', () =>
      inRun(relate(), async (tries) => {
        for (const f of ['.ENV', '../else/.Env.local', '../else/A.PEM'])
          expect([f, await tries('read', { filePath: f })]).toEqual([f, shut]);
        for (const f of ['wiki/a.md', '../else/a.ts', '.', '../else'])
          expect([f, await tries('read', { filePath: f })]).toEqual([
            f,
            'allowed',
          ]);
      }));

    it('is not in what a search found, and neither is how much', () =>
      inRun(
        relate({
          every: {
            read: { 'hr/**': 'deny' },
            external_directory: {
              [`${path.join(root, 'else', 'pay').replaceAll('\\', '/')}/**`]:
                'deny',
            },
          },
        }),
        async (_, found) => {
          const at = (p: string) => path.join(root, ...p.split('/'));
          const open = [at('else/a.ts'), at('here/wiki/a.md')];
          const closed = [
            'else/.env',
            'else/src/.ENV.local',
            'else/a.pem',
            'else/my-secrets/x.txt',
            'else/pay/a.md',
            'else/.git',
            'here/wiki/.git',
            'here/hr/a.md',
          ].map(at);
          const all = [closed[0]!, open[0]!, ...closed.slice(1), open[1]!];
          const [a, b] = open as [string, string];
          const said = await found('grep', grep(...all));
          expect(said.output).toBe(
            grep(a, b).replace(/^Found \d+ matches\n/, ''),
          );
          expect(said.metadata).toEqual({ matches: 0, count: 0 });
          expect((await found('glob', all.join('\n'))).output).toBe(
            open.join('\n'),
          );
          for (const [tool, text] of [
            ['grep', grep(...closed)],
            ['glob', closed.join('\n')],
          ] as const)
            expect((await found(tool, text)).output).toBe('No files found');
        },
      ));

    it('leaves another answer as it is', () =>
      inRun(relate(), async (_, found) => {
        const a = path.join(root, 'else', 'a.ts');
        for (const [tool, text] of [
          ['grep', grep(a)],
          [
            'glob',
            `${a}\n\n(Results are truncated: showing first 100 results.)`,
          ],
          ['glob', 'No files found'],
          ['grep', 'No files found'],
          ['read', `${path.join(root, 'else', '.env')}:`],
        ] as const) {
          const said = await found(tool, text);
          expect(said.output).toBe(text);
          expect(said.metadata.matches).toBe(9);
        }
      }));

    it('holds for a dream and a bot too', () =>
      inRun(
        dream({ person: { every: { read: { 'hr/**': 'deny' } } } }),
        async (tries, found) => {
          expect(await tries('read', { filePath: 'HR/a.md' })).toBe(shut);
          expect(await tries('read', { filePath: '../data/a' })).toBe(
            'allowed',
          );
          const at = path.join(dir, 'hr', 'a.md');
          expect((await found('glob', at)).output).toBe('No files found');
        },
      ));
  });

  it('follows links, and does not change one in a closed folder', async () => {
    const link = (to: string, at: string) =>
      fs.symlinkSync(to, path.join(dir, at), isWindows ? 'junction' : 'dir');
    link(path.join(dir, 'sources'), 'wiki/in');
    link(path.join(root, 'else'), 'wiki/out');
    link(path.join(dir, 'wiki'), 'sources/back');
    await inRun(job(), async (tries) => {
      expect(await tries('apply_patch', move('wiki/in/x.md'))).toBe(CLOSED);
      expect(await tries('apply_patch', move('wiki/out/x.md'))).toBe(OUTSIDE);
      expect(await tries('apply_patch', move('wiki/out/n/x.md'))).toBe(OUTSIDE);
      expect(await tries('apply_patch', move('sources/back/x.md'))).toBe(
        CLOSED,
      );
      expect(
        await tries('apply_patch', patch('*** Delete File: sources/back')),
      ).toBe(CLOSED);
    });
  });

  it('refuses what it cannot read', () =>
    inRun(job(), async (tries) => {
      for (const args of [
        undefined,
        {},
        { patchText: 3 },
        patch(),
        patch('*** Add File:'),
        patch('*** Add File: wiki/a.md', '+x', '*** Copy to: sources/a.md'),
        patch('*** Update File: wiki/a.md', '*** Move To: sources/a.md'),
      ])
        expect(await tries('apply_patch', args)).toBe(UNREAD);
      for (const args of [undefined, {}, { filePath: 3 }])
        expect(await tries('write', args)).toBe(
          'Shellie does not allow this: the name of the file is missing',
        );
    }));

  it('reads a patch as OpenCode does', () =>
    inRun(job(), async (tries) => {
      expect(
        await tries('apply_patch', patch('*** Add File:sources/a.md', '+x')),
      ).toBe(CLOSED);
      expect(
        await tries('apply_patch', {
          patchText: patch(
            '*** Update File: wiki/a.md\r',
            '*** Move to: sources/a.md\r',
          ).patchText,
        }),
      ).toBe(CLOSED);
      expect(
        await tries(
          'apply_patch',
          patch(
            '*** Update File: wiki/a.md',
            '@@',
            ' *** Move to: sources/a.md',
            '-a',
            '+*** b',
            '*** End of File',
          ),
        ),
      ).toBe('allowed');
    }));

  it('holds each kind of dream to its own rules', async () => {
    const at = async (env: Record<string, string>) =>
      inRun(env, async (tries) => {
        const said: Record<string, string> = {};
        for (const to of [
          'wiki/a.md',
          'src/a.ts',
          '../data/report.json',
          '../brain/wiki/a.md',
          '../brain/index.md',
          '../else/a.md',
        ])
          said[to] = await tries('apply_patch', move(to, '../data/a'));
        return Object.keys(said).filter((k) => said[k] === 'allowed');
      });
    expect(await at(dream({ brainWorktree: brain }))).toEqual([
      'wiki/a.md',
      'src/a.ts',
      '../data/report.json',
      '../brain/wiki/a.md',
    ]);
    expect(
      await at(dream({ brainWorktree: brain, readOnlyWorktree: true })),
    ).toEqual(['../data/report.json']);
    expect(
      await at(dream({ brainWorktree: brain, brainPagesOnly: true })),
    ).toEqual(['../data/report.json', '../brain/wiki/a.md']);
    expect(await at(dream({ brainPagesOnly: true }))).toEqual([
      'wiki/a.md',
      '../data/report.json',
    ]);
    expect(
      await at(dream({ readOnlyWorktree: true, plainFolder: true })),
    ).toEqual(['../data/report.json']);
  });

  it('holds a bot to the names it is given', () =>
    inRun(dream({ neverWrite: denyFiles(['.npmrc']) }), async (tries) => {
      expect(await tries('apply_patch', move('a/.npmrc'))).toBe(CLOSED);
      expect(await tries('apply_patch', move('a/x.npmrc'))).toBe('allowed');
    }));

  it.runIf(isWindows)('refuses a name that Windows would change', () =>
    inRun(job(), async (tries) => {
      for (const filePath of ['sources./a.md', 'wiki/way-a.md ', 'wiki/a.md:x'])
        expect(await tries('write', { filePath }), filePath).toBe(
          'Shellie does not allow this: this name cannot be used',
        );
      // OpenCode leaves out the space at the end of a name in a patch.
      expect(await tries('apply_patch', move('wiki/way-a.md '))).toBe(CLOSED);
    }),
  );
});

describe('a run with the guard', () => {
  const start = (run: Run, env = job()) =>
    guardedRun(run)(
      { command: 'opencode', args: [], env: { OF_THE_COMMAND: '1' } },
      { cwd: dir, input: '', timeoutMs: 1000, env },
    );

  it('writes nothing until the guard is there, and has its own rules then', async () => {
    const env = dream();
    const given = JSON.parse(env.OPENCODE_CONFIG_CONTENT);
    let home = '';
    await start(
      (async (cmd) => {
        expect(cmd.env).toMatchObject({
          OF_THE_COMMAND: '1',
          OPENCODE_PURE: '0',
        });
        const before = JSON.parse(cmd.env!.OPENCODE_CONFIG_CONTENT);
        home = path.dirname(before.plugin[0]);
        expect(
          Object.entries(before.agent[AGENT].permission.edit).at(-1),
        ).toEqual(['***', 'deny']);
        const { config, exported } = await loadWriteGuard(cmd.env!, dir);
        // OpenCode refuses a module that exports anything else.
        expect(exported).toEqual(['ShellieWriteGuard']);
        expect(config).toEqual({ ...given, plugin: before.plugin });
        expect(JSON.stringify(config.agent)).toBe(JSON.stringify(given.agent));
        return '';
      }) as Run,
      env,
    );
    expect(path.isAbsolute(home)).toBe(true);
    expect(fs.existsSync(home)).toBe(false);
  });

  it('loads beside a rule of the person for all of the tool', () =>
    start((async (cmd) => {
      const c = JSON.parse(cmd.env!.OPENCODE_CONFIG_CONTENT);
      c.agent.build = { permission: { edit: 'ask' } };
      const env = { OPENCODE_CONFIG_CONTENT: JSON.stringify(c) };
      const { config } = await loadWriteGuard(env, dir);
      expect(config.agent!.build.permission).toEqual({ edit: 'ask' });
      return '';
    }) as Run));

  it('fails when the guard did not load', async () => {
    await expect(start(async () => 'fine')).rejects.toThrow(UnguardedRun);
  });

  it('is ended at its first step then', async () => {
    const run = vi.fn<Run>(
      (_, o) =>
        new Promise((_ok, fail) => {
          o.signal!.addEventListener('abort', () => fail(new Error('stopped')));
          o.onLine!('starting');
          o.onLine!('{"type":"error"}');
          expect(o.signal!.aborted).toBe(false);
          o.onLine!('{"type":"step_start"}');
        }),
    );
    await expect(start(run)).rejects.toThrow(UnguardedRun);
  });

  it('gives its own failure when it never came that far, and stops when told to', async () => {
    await expect(
      start(async () => {
        throw new Error('no such program');
      }),
    ).rejects.toThrow('no such program');
    const stop = new AbortController();
    const running = guardedRun(
      (_, o) =>
        new Promise((_ok, fail) =>
          o.signal!.addEventListener('abort', () => fail(new Error('stopped'))),
        ),
    )(
      { command: 'opencode', args: [] },
      { cwd: dir, input: '', timeoutMs: 1, env: job(), signal: stop.signal },
    );
    setTimeout(() => stop.abort(), 50);
    await expect(running).rejects.toThrow('stopped');
  });
});
