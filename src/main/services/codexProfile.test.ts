import { mkdtempSync, promises as fs, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse, stringify } from 'smol-toml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { darwinPlatform } from '../platform/darwin';
import { windowsPlatform } from '../platform/windows';
import { CodexProfiles, type CodexTask, endedTasks } from './codexProfile';

let dir: string;
let home: string;
beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-cxp-'));
  home = path.join(dir, '.codex');
  await fs.mkdir(home);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ID = '0b8f7f1c-1111-4222-8333-444455556666';
const NAME = `shellie-${ID}`;
const task: CodexTask = {
  brief: 'The task',
  write: ['/w/api'],
  read: ['/brain'],
  deny: ['/w/web/.env'],
};
const own = (text: string) =>
  fs.writeFile(path.join(home, 'config.toml'), text);
const profiles = () => new CodexProfiles(home, path.join(dir, 'trust.json'));
const file = (id = ID) => path.join(home, `shellie-${id}.config.toml`);
type Read = {
  developer_instructions: string;
  default_permissions: string;
  permissions: Record<
    string,
    {
      extends: string;
      filesystem: Record<string, string | Record<string, string>>;
      network?: { enabled: boolean };
    }
  >;
  projects?: Record<string, { trust_level: string }>;
  model?: string;
};
const read = async (id = ID) =>
  parse(await fs.readFile(file(id), 'utf8')) as unknown as Read;

describe('CodexProfiles', () => {
  it('writes the briefing and the files Codex may not read', async () => {
    expect(profiles().write(ID, task)).toBe(NAME);
    const p = await read();
    expect(p.developer_instructions).toBe('The task');
    expect(p.default_permissions).toBe(NAME);
    expect(p.permissions[NAME]).toEqual({
      extends: ':workspace',
      filesystem: {
        '/brain': 'read',
        '/w/api': 'write',
        '/w/web/.env': 'deny',
      },
    });
  });

  it('puts the person’s own instructions first: a profile replaces them', async () => {
    await own('developer_instructions = "Answer in Dutch."\n');
    profiles().write(ID, task);
    expect((await read()).developer_instructions).toBe(
      'Answer in Dutch.\n\nThe task',
    );
  });

  it.each([
    ['sandbox_mode = "read-only"', ':read-only', false],
    ['default_permissions = ":read-only"', ':read-only', false],
    ['sandbox_mode = "workspace-write"', ':workspace', true],
    // Codex cannot extend full access, and the secret files stay closed.
    ['sandbox_mode = "danger-full-access"', ':workspace', true],
    ['default_permissions = ":danger-full-access"', ':workspace', true],
    [
      'default_permissions = "mine"\n[permissions.mine]\nextends = ":read-only"',
      'mine',
      false,
    ],
    // The older setting is the one Codex goes by.
    [
      'sandbox_mode = "read-only"\ndefault_permissions = ":workspace"',
      ':read-only',
      false,
    ],
  ])('keeps the level of %s', async (text, level, writes) => {
    await own(text);
    profiles().write(ID, task);
    const p = (await read()).permissions[NAME]!;
    expect(p.extends).toBe(level);
    // Not even `read`: that would take away what a profile of the person's own allows.
    expect(p.filesystem['/w/api']).toBe(writes ? 'write' : undefined);
    expect(p.filesystem['/w/web/.env']).toBe('deny');
  });

  it('keeps the network and the extra folders of the older settings', async () => {
    await own(
      'sandbox_mode = "workspace-write"\n[sandbox_workspace_write]\nnetwork_access = true\nwritable_roots = ["/cache"]\n',
    );
    profiles().write(ID, task);
    const p = (await read()).permissions[NAME]!;
    expect(p.network).toEqual({ enabled: true });
    expect(p.filesystem[path.resolve(home, '/cache')]).toBe('write');
  });

  it('keeps those also when the level itself is not set, and the temp folders closed', async () => {
    await own(
      '[sandbox_workspace_write]\nnetwork_access = true\nwritable_roots = ["../cache", "~/other"]\nexclude_slash_tmp = true\nexclude_tmpdir_env_var = true\n',
    );
    profiles().write(ID, task);
    const p = (await read()).permissions[NAME]!;
    expect(p.network).toEqual({ enabled: true });
    expect(p.filesystem).toMatchObject({
      // Codex wants whole paths here, and takes the older ones from its own folder.
      [path.join(dir, 'cache')]: 'write',
      [path.join(os.homedir(), 'other')]: 'write',
      ':slash_tmp': 'read',
      ':tmpdir': 'read',
    });
  });

  it('leaves the brain read-only, also when the person made it writable', async () => {
    const brain = path.join(dir, 'brain');
    await own(
      `[sandbox_workspace_write]\nwritable_roots = [${JSON.stringify(brain)}]\n`,
    );
    profiles().write(ID, { ...task, read: [brain] });
    expect((await read()).permissions[NAME]!.filesystem[brain]).toBe('read');
  });

  it('leaves out a folder with brackets: Codex would not start', async () => {
    profiles().write(ID, { ...task, write: ['/w/br[1]'], read: ['/b{x}'] });
    expect((await read()).permissions[NAME]!.filesystem).toEqual({
      '/w/web/.env': 'deny',
    });
  });

  it('only briefs when the person’s command sets the level itself', async () => {
    profiles().write(ID, task);
    profiles().write(ID, { ...task, ownLevel: true });
    const p = await read();
    expect(p.developer_instructions).toBe('The task');
    expect(p).not.toHaveProperty('default_permissions');
    expect(p).not.toHaveProperty('permissions');
  });

  it('goes by what the person’s own settings say of a folder, not by an earlier yes', async () => {
    const p = profiles();
    p.write(ID, task);
    await fs.appendFile(
      file(),
      '\n[projects."/code/web"]\ntrust_level = "trusted"\n',
    );
    await own('[projects."/code/web"]\ntrust_level = "untrusted"\n');
    p.write(ID, task);
    expect((await read()).projects ?? {}).toEqual({});
  });

  it('closes a file in a folder with brackets in its name', async () => {
    profiles().write(ID, {
      ...task,
      deny: ['/w/web/app/[id]/.env', '/w/web/{a}/secrets/**'],
    });
    const fsys = (await read()).permissions[NAME]!.filesystem;
    expect(fsys['/w/web/app/?id?/.env']).toBe('deny');
    expect(fsys['/w/web/?a?/secrets/**']).toBe('deny');
  });

  it.each([
    '',
    'sandbox_mode = "read-only"',
    'sandbox_mode = "danger-full-access"',
    'default_permissions = "mine"\n[permissions.mine]\nextends = ":workspace"',
  ])(
    'leaves what stays as it is read-only, at any level: %s',
    async (level) => {
      await own(level);
      profiles().write(ID, {
        ...task,
        readOnly: {
          folder: '/b',
          paths: ['sources', 'wiki/shellie-project.md'],
        },
      });
      const p = (await read()).permissions[NAME]!;
      expect(p.filesystem[':workspace_roots']).toEqual({
        sources: 'read',
        'wiki/shellie-project.md': 'read',
      });
      // Also in full: a rule of the person for the same path would go first.
      expect(p.filesystem).toMatchObject({
        [path.resolve('/b/sources')]: 'read',
        [path.resolve('/b/wiki/shellie-project.md')]: 'read',
      });
    },
  );

  it('names what stays as it is only from the folder when its path has a bracket', async () => {
    profiles().write(ID, {
      ...task,
      readOnly: { folder: '/b [x]', paths: ['sources'] },
    });
    expect(
      Object.keys((await read()).permissions[NAME]!.filesystem).filter((k) =>
        k.includes('sources'),
      ),
    ).toEqual([]);
  });

  it('what stays as it is goes over a folder the person lets Codex write in', async () => {
    const at = (p: string) => path.join(dir, 'b', p);
    await fs.mkdir(at('sources/ways'), { recursive: true });
    await fs.mkdir(at('wiki'));
    await fs.rm(path.join(dir, 'link'), { force: true });
    await fs.symlink(at('sources'), path.join(dir, 'link'), 'junction');
    const roots = ['b', 'b/sources', 'b/sources/ways', 'link', 'b/wiki'].map(
      (p) => path.join(dir, p),
    );
    await own(
      `[sandbox_workspace_write]\nwritable_roots = ${JSON.stringify(roots)}`,
    );
    profiles().write(ID, {
      ...task,
      write: [],
      readOnly: { folder: path.join(dir, 'b'), paths: ['sources'] },
    });
    const f = (await read()).permissions[NAME]!.filesystem;
    expect(
      Object.keys(f)
        .filter((k) => f[k] === 'write')
        .sort(),
    ).toEqual([path.join(dir, 'b'), at('wiki')].sort());
  });

  it('closes what the person opened by another spelling, in a level of theirs', async () => {
    const at = (p: string) => path.join(dir, 'b', p);
    await fs.mkdir(at('sources/ways'), { recursive: true });
    await fs.rm(path.join(dir, 'link'), { force: true });
    await fs.symlink(at('sources'), path.join(dir, 'link'), 'junction');
    const home_ = vi.spyOn(os, 'homedir').mockReturnValue(dir);
    await own(
      stringify({
        default_permissions: 'mine',
        permissions: {
          mine: {
            extends: 'base',
            filesystem: {
              [path.join(dir, 'link')]: 'write',
              [path.join(dir, 'b')]: { sources: 'write', wiki: 'write' },
              [at('sources/ways')]: 'write',
            },
          },
          base: { extends: 'mine', filesystem: { '~/b/sources': 'write' } },
        },
      }),
    );
    profiles().write(ID, {
      ...task,
      readOnly: { folder: path.join(dir, 'b'), paths: ['sources'] },
    });
    home_.mockRestore();
    const f = (await read()).permissions[NAME]!.filesystem;
    expect(f).toMatchObject({
      [path.join(dir, 'link')]: 'read',
      '~/b/sources': 'read',
      [path.join(dir, 'b')]: { sources: 'read' },
    });
    // A rule for something deeper is the person's own choice, as is another page.
    expect(f).not.toHaveProperty([at('sources/ways')]);
    expect(f[path.join(dir, 'b')]).not.toHaveProperty('wiki');
  });

  describe('what the person closed to reading too', () => {
    const at = (p: string) => path.join(dir, 'b', p);
    const inB = { ':workspace_roots': {} as Record<string, string> };
    const stays = ['sources', 'sources/ways', 'wiki/way-a.md'];
    /** The person's level `mine` on `base`, and what the file then says of the paths that stay as they are. */
    const wrote = async (mine: object, base: object = {}) => {
      await fs.mkdir(at('sources/ways'), { recursive: true });
      await fs.rm(path.join(dir, 'link'), { force: true });
      await fs.symlink(at('sources'), path.join(dir, 'link'), 'junction');
      const home_ = vi.spyOn(os, 'homedir').mockReturnValue(dir);
      await own(
        stringify({
          default_permissions: 'mine',
          permissions: {
            mine: { extends: 'base', filesystem: mine },
            base: { extends: ':workspace', filesystem: base },
          },
        }),
      );
      profiles().write(ID, {
        ...task,
        read: [at('sources'), '/other'],
        readOnly: { folder: path.join(dir, 'b'), paths: stays },
      });
      home_.mockRestore();
      const f = (await read()).permissions[NAME]!.filesystem as typeof inB &
        Record<string, string>;
      // Both spellings say the same.
      // One rule, or the one for the folder itself in a list.
      const said = (p: string) =>
        (f[at(p)] as unknown as Record<string, string>)['.'] ?? f[at(p)];
      for (const p of stays) expect(said(p)).toBe(f[':workspace_roots'][p]);
      expect(f['/other']).toBe('read');
      return stays.map(said);
    };
    const all = ['deny', 'deny', 'read'];

    it.each<[string, () => [object, object?], string[]]>([
      ['in full', () => [{ [at('sources')]: 'deny' }], all],
      ['by its other word', () => [{ [at('sources')]: 'none' }], all],
      [
        'in the level it builds on',
        () => [{}, { [at('sources')]: 'deny' }],
        all,
      ],
      ['from the home folder', () => [{ '~/b/sources': 'deny' }], all],
      ['through a link', () => [{ [path.join(dir, 'link')]: 'deny' }], all],
      ['under its folder', () => [{ [at('')]: { sources: 'deny' } }], all],
      [
        'under the folders of the work',
        () => [{ ':workspace_roots': { sources: 'deny' } }],
        all,
      ],
      [
        'under their older name, in the level it builds on',
        () => [{}, { ':project_roots': { sources: 'deny' } }],
        all,
      ],
      [
        'with the whole brain',
        () => [{ ':workspace_roots': { '.': 'deny' } }],
        ['deny', 'deny', 'deny'],
      ],
      [
        'but for a folder in it',
        () => [{ [at('sources')]: 'deny', [at('sources/ways')]: 'read' }],
        ['deny', 'read', 'read'],
      ],
      [
        'in one spelling, and opened in another',
        () => [{ [at('sources')]: 'write', '~/b/sources': 'deny' }],
        all,
      ],
      [
        'in the level it builds on, and opened in their own',
        () => [{ [at('sources')]: 'write' }, { [at('sources')]: 'deny' }],
        ['read', 'read', 'read'],
      ],
      [
        'above the brain, where Codex works all the same',
        () => [{ [dir]: 'deny' }],
        ['read', 'read', 'read'],
      ],
    ])('stays closed: %s', async (_, rules, said) => {
      expect(await wrote(...rules())).toEqual(said);
    });

    it('takes the nearer of a rule and a list of rules for one folder', async () => {
      const sources = at('sources');
      const list = { ways: 'deny' };
      expect(await wrote({ [sources]: list }, { [sources]: 'write' })).toEqual([
        'read',
        'deny',
        'read',
      ]);
      expect(
        await wrote({ '~/b/sources': list }, { '~/b/sources': 'write' }),
      ).toEqual(['read', 'deny', 'read']);
      expect((await read()).permissions[NAME]!.filesystem).not.toHaveProperty([
        '~/b/sources',
      ]);
      expect(await wrote({ [sources]: 'read' }, { [sources]: list })).toEqual([
        'read',
        'read',
        'read',
      ]);
    });

    it('goes beside a list of rules of the person, and keeps what is in it', async () => {
      await own(
        stringify({
          default_permissions: 'mine',
          permissions: {
            mine: {
              extends: ':workspace',
              filesystem: {
                [at('sources')]: { 'a.md': 'deny', ways: 'write' },
                '/other': { '**/*.env': 'deny' },
                ':workspace_roots': 'deny',
              },
            },
          },
        }),
      );
      await fs.mkdir(at('sources/ways'), { recursive: true });
      const readOnly = {
        folder: path.join(dir, 'b'),
        paths: ['sources', 'sources/ways'],
      };
      profiles().write(ID, { ...task, read: ['/other'], readOnly });
      const f = (await read()).permissions[NAME]!.filesystem;
      expect(f[at('sources')]).toEqual({ '.': 'deny', ways: 'read' });
      expect(f['/other']).toEqual({ '.': 'read' });
      expect(f[':workspace_roots']).toEqual({
        '.': 'deny',
        sources: 'deny',
        'sources/ways': 'read',
      });
    });

    it('stays closed in the tab of a task, which reads a brain', async () => {
      await own(
        'default_permissions = "mine"\n[permissions.mine]\nextends = ":workspace"\n[permissions.mine.filesystem]\n"/brain" = "deny"\n',
      );
      profiles().write(ID, { ...task, read: ['/brain', '/skills'] });
      const f = (await read()).permissions[NAME]!.filesystem;
      expect(f).not.toHaveProperty(['/brain']);
      expect(f['/skills']).toBe('read');
    });
  });

  describe('what it looks up of the person’s own rules', () => {
    const away = path.resolve('/away/x');
    const gone = path.resolve('/gone/y');
    const mine = `default_permissions = "mine"\n[permissions.mine]\nextends = ":workspace"\n[permissions.mine.filesystem]\n${JSON.stringify(away)} = "deny"\n${JSON.stringify(gone)} = "write"\n`;
    const sync = () => vi.spyOn(realpathSync, 'native');
    const later = () => vi.spyOn(fs, 'realpath');
    afterEach(() => vi.restoreAllMocks());
    const asked = (spy: { mock: { calls: unknown[][] } }) =>
      spy.mock.calls.map(([p]) => p);

    it('is only what a task’s folders are compared with, and not while the app waits', async () => {
      await own(mine);
      const [now, after] = [sync(), later()];
      const p = profiles();
      await p.look();
      expect(asked(after)).toContain(away);
      expect(asked(after)).not.toContain(gone);
      p.write(ID, task);
      expect(asked(now)).not.toContain(away);
      expect(asked(now)).not.toContain(gone);
    });

    it('is nothing for a task that is given no folder to read', async () => {
      await own(mine);
      const now = sync();
      profiles().write(ID, { ...task, read: [] });
      expect(now).not.toHaveBeenCalled();
    });

    it('is every rule for a brain, and not while the app waits', async () => {
      await own(mine);
      const [now, after] = [sync(), later()];
      const p = profiles();
      await p.look('/b');
      expect(asked(after)).toEqual(expect.arrayContaining([away, gone]));
      p.write(ID, { ...task, readOnly: { folder: '/b', paths: ['sources'] } });
      expect(asked(now)).not.toContain(away);
      expect(asked(now)).not.toContain(gone);
    });

    it('closes what a link of theirs leads to, looked up before', async () => {
      await fs.mkdir(path.join(dir, 'real'));
      await fs.symlink(
        path.join(dir, 'real'),
        path.join(dir, 'link'),
        'junction',
      );
      await own(
        mine.replace(
          JSON.stringify(away),
          JSON.stringify(path.join(dir, 'link')),
        ),
      );
      const p = profiles();
      await p.look();
      p.write(ID, { ...task, read: [path.join(dir, 'real')] });
      expect((await read()).permissions[NAME]!.filesystem).not.toHaveProperty([
        path.join(dir, 'real'),
      ]);
    });

    it('does not wait for a drive that does not answer', async () => {
      await own(mine);
      later().mockReturnValue(new Promise(() => {}));
      vi.useFakeTimers();
      try {
        const now = sync();
        const p = profiles();
        const looked = p.look();
        await vi.advanceTimersByTimeAsync(5000);
        await looked;
        p.write(ID, { ...task, read: [away, '/skills'] });
        expect(asked(now).filter((x) => x === away)).toHaveLength(1);
      } finally {
        vi.useRealTimers();
      }
      const f = (await read()).permissions[NAME]!.filesystem;
      // By the path as it is written.
      expect(f).not.toHaveProperty([away]);
      expect(f['/skills']).toBe('read');
    });
  });

  describe('why a brain’s terminal cannot run with the sandbox a person chose on Windows', () => {
    const why = async (
      text: string,
      platform = windowsPlatform({}, { which: () => null }),
    ) => {
      await own(text);
      return profiles().whyNoBrain(platform);
    };
    const NON_ADMIN = '[windows]\nsandbox = "unelevated"\n';
    const SAYS =
      'Codex’s non-admin sandbox cannot keep a brain’s closed files as they are, so it runs no commands here. Set up its default sandbox: type /setup-default-sandbox in Codex.';

    it.each([
      ['as it is written now', NON_ADMIN],
      ['as it was written', '[features]\nexperimental_windows_sandbox = true'],
      [
        'as it was written first',
        '[features]\nenable_experimental_windows_sandbox = true',
      ],
      ['with full access', `sandbox_mode = "danger-full-access"\n${NON_ADMIN}`],
    ])('says so for the non-admin one, %s', async (_, text) => {
      expect(await why(text)).toBe(SAYS);
    });

    it.each([
      ['the default one', '[windows]\nsandbox = "elevated"'],
      ['none chosen', ''],
      [
        'the default one over an older choice',
        '[windows]\nsandbox = "elevated"\n[features]\nexperimental_windows_sandbox = true',
      ],
      [
        'the newer one that is preferred',
        `${NON_ADMIN}[features]\nprefer_mxc = true`,
      ],
      [
        'only reading, which the non-admin one can do',
        `sandbox_mode = "read-only"\n${NON_ADMIN}`,
      ],
    ])('has nothing to say for %s', async (_, text) => {
      expect(await why(text)).toBeNull();
    });

    it('has nothing to say on macOS, which has a sandbox itself', async () => {
      expect(await why(NON_ADMIN, darwinPlatform({}))).toBeNull();
    });
  });

  it('takes a brain’s id', async () => {
    const id = `brain-${ID}`;
    expect(profiles().write(id, task)).toBe(`shellie-brain-${ID}`);
    await profiles().remove(id);
    await expect(fs.stat(file(id))).rejects.toThrow();
  });

  it('denies a path that is also given', async () => {
    profiles().write(ID, { ...task, deny: ['/brain'] });
    expect((await read()).permissions[NAME]!.filesystem['/brain']).toBe('deny');
  });

  it('keeps what Codex wrote in the file, and carries a trusted folder on to the next task', async () => {
    const p = profiles();
    p.write(ID, task);
    await fs.appendFile(
      file(),
      '\n[projects."/code/web"]\ntrust_level = "trusted"\n[projects."/code/no"]\ntrust_level = "untrusted"\n',
    );
    p.write(ID, { ...task, brief: 'Newer' });
    expect(await read()).toMatchObject({
      developer_instructions: 'Newer',
      projects: { '/code/web': { trust_level: 'trusted' } },
    });
    await p.remove(ID);
    await expect(fs.stat(file())).rejects.toThrow();
    // Also after a restart of Shellie.
    const next = '1b8f7f1c-1111-4222-8333-444455556666';
    profiles().write(next, task);
    expect((await read(next)).projects).toEqual({
      '/code/web': { trust_level: 'trusted' },
    });
  });

  it('starts over with a file that is broken, and leaves the person’s own broken file to Codex', async () => {
    await own('this is = = not toml');
    await fs.writeFile(file(), '[[[');
    profiles().write(ID, task);
    expect((await read()).permissions[NAME]!.extends).toBe(':workspace');
    expect(await fs.readFile(path.join(home, 'config.toml'), 'utf8')).toBe(
      'this is = = not toml',
    );
  });

  it('makes the folder when Codex never ran', async () => {
    rmSync(home, { recursive: true });
    profiles().write(ID, task);
    expect((await read()).developer_instructions).toBe('The task');
  });

  it('removes nothing but the file of that task', async () => {
    await own('model = "x"');
    await fs.writeFile(path.join(home, 'work.config.toml'), '');
    await profiles().remove(ID);
    await profiles().remove('../config');
    expect((await fs.readdir(home)).sort()).toEqual([
      'config.toml',
      'work.config.toml',
    ]);
  });
});

describe('endedTasks', () => {
  it('names a task once, when it is finished or gone, and again after a reopen', () => {
    const had = new Set(['a', 'b']);
    const t = (id: string, status = 'ready') => ({ id, status });
    expect(endedTasks(had, [t('a', 'done'), t('c')])).toEqual(['a', 'b']);
    expect(endedTasks(had, [t('a', 'done'), t('c')])).toEqual([]);
    expect(endedTasks(had, [t('a'), t('c', 'finishing')])).toEqual([]);
    expect(endedTasks(had, [t('a', 'done')])).toEqual(['a', 'c']);
  });
});
