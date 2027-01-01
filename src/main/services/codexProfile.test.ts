import { promises as fs, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse, stringify } from 'smol-toml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
