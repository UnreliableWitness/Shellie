import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { darwinPlatform } from './darwin';
import type { RunCommand } from './Platform';
import { run as realRun } from './run';
import { windowsPlatform } from './windows';

type Call = [string, string[]];
const fake =
  (
    answers: Record<string, { code: number; stdout?: string }>,
    calls: Call[] = [],
  ): RunCommand =>
  async (command, args) => {
    calls.push([command, args]);
    const a = answers[command] ?? { code: 1 };
    return { code: a.code, stdout: a.stdout ?? '' };
  };

let home: string;
beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), 'shellie-od-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('darwin OneDrive', () => {
  const cloud = (...names: string[]) =>
    names.forEach((n) =>
      mkdirSync(path.join(home, 'Library', 'CloudStorage', n), {
        recursive: true,
      }),
    );
  it('lists a work and a personal account and sees it running', async () => {
    cloud('OneDrive-Personal', 'OneDrive-Contoso', 'GoogleDrive-x');
    const p = darwinPlatform(
      {},
      { home, run: fake({ pgrep: { code: 0, stdout: '123\n' } }) },
    );
    expect(await p.oneDrive()).toEqual({
      installed: true,
      running: true,
      accounts: [
        {
          kind: 'work',
          name: 'Contoso',
          root: path.join(home, 'Library', 'CloudStorage', 'OneDrive-Contoso'),
        },
        {
          kind: 'personal',
          name: 'Personal',
          root: path.join(home, 'Library', 'CloudStorage', 'OneDrive-Personal'),
        },
      ],
      libraries: [],
    });
  });
  it('names the shared libraries after the organization', async () => {
    cloud('OneDrive-SharedLibraries-Contoso');
    const s = await darwinPlatform({}, { home, run: fake({}) }).oneDrive();
    expect(s.accounts).toMatchObject([{ kind: 'work', name: 'Contoso' }]);
  });
  it('reads not running as false with the accounts still listed', async () => {
    cloud('OneDrive-Contoso');
    const s = await darwinPlatform(
      {},
      { home, run: fake({ pgrep: { code: 1 } }) },
    ).oneDrive();
    expect(s.running).toBe(false);
    expect(s.accounts).toHaveLength(1);
  });
  it('a question that failed is not an answer', async () => {
    for (const code of [2, 3, -1]) {
      const p = darwinPlatform({}, { home, run: fake({ pgrep: { code } }) });
      expect((await p.oneDrive()).running).toBeNull();
      expect(await p.oneDriveRunning()).toBeNull();
    }
  });
  it('asks only whether it runs', async () => {
    const calls: Call[] = [];
    const p = darwinPlatform(
      {},
      { home, run: fake({ pgrep: { code: 0 } }, calls) },
    );
    expect(await p.oneDriveRunning()).toBe(true);
    expect(calls).toEqual([['pgrep', ['-x', 'OneDrive']]]);
  });
  it('has no accounts and is not installed without OneDrive', async () => {
    const s = await darwinPlatform(
      {},
      { home, run: fake({}), exists: () => false },
    ).oneDrive();
    expect(s).toEqual({
      installed: false,
      running: false,
      accounts: [],
      libraries: [],
    });
  });
  it('is installed when only the app is there', async () => {
    const s = await darwinPlatform(
      {},
      { home, run: fake({}), exists: () => true },
    ).oneDrive();
    expect(s).toEqual({
      installed: true,
      running: false,
      accounts: [],
      libraries: [],
    });
  });
  it('ignores an OneDrive-* entry that is a file', async () => {
    mkdirSync(path.join(home, 'Library', 'CloudStorage'), { recursive: true });
    writeFileSync(path.join(home, 'Library', 'CloudStorage', 'OneDrive-X'), '');
    const s = await darwinPlatform(
      {},
      { home, run: fake({}), exists: () => false },
    ).oneDrive();
    expect(s.accounts).toEqual([]);
  });
  it('opens Teams, falling back to the web address', async () => {
    const calls: Call[] = [];
    await darwinPlatform(
      {},
      { home, run: fake({ open: { code: 0 } }, calls) },
    ).openTeams();
    expect(calls).toEqual([['open', ['-a', 'Microsoft Teams']]]);
    const calls2: Call[] = [];
    await darwinPlatform(
      {},
      { home, run: fake({ open: { code: 1 } }, calls2) },
    ).openTeams();
    expect(calls2).toEqual([
      ['open', ['-a', 'Microsoft Teams']],
      ['open', ['https://teams.microsoft.com']],
    ]);
  });
  it('opens OneDrive', async () => {
    const calls: Call[] = [];
    await darwinPlatform(
      {},
      { home, run: fake({ open: { code: 0 } }, calls) },
    ).openOneDrive();
    expect(calls).toEqual([['open', ['-a', 'OneDrive']]]);
  });
});

const REG = [
  '',
  'HKEY_CURRENT_USER\\Software\\Microsoft\\OneDrive\\Accounts\\Business1',
  '    UserFolder    REG_SZ    C:\\Users\\me\\OneDrive - Contoso',
  '    DisplayName    REG_SZ    Contoso',
  '',
  'HKEY_CURRENT_USER\\Software\\Microsoft\\OneDrive\\Accounts\\Personal',
  '    UserFolder    REG_SZ    C:\\Users\\me\\OneDrive',
  '',
  'HKEY_CURRENT_USER\\Software\\Microsoft\\OneDrive\\Accounts\\Business2',
  '    DisplayName    REG_SZ    NoFolder',
  '',
].join('\r\n');
const TASKS = '"OneDrive.exe","4242","Console","1","61,000 K"\r\n';
const win = (
  run: RunCommand,
  exists = () => false,
  env: Record<string, string> = {},
) =>
  windowsPlatform(
    { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', ...env },
    { which: () => null, run, exists },
  );

describe('windows OneDrive', () => {
  it('reads a work and a personal account from the registry and sees it running', async () => {
    const calls: Call[] = [];
    const s = await win(
      fake(
        { reg: { code: 0, stdout: REG }, tasklist: { code: 0, stdout: TASKS } },
        calls,
      ),
    ).oneDrive();
    expect(s).toEqual({
      installed: true,
      running: true,
      accounts: [
        {
          kind: 'work',
          name: 'Contoso',
          root: 'C:\\Users\\me\\OneDrive - Contoso',
        },
        { kind: 'personal', name: 'Personal', root: 'C:\\Users\\me\\OneDrive' },
      ],
      libraries: [],
    });
    expect(calls).toContainEqual([
      'tasklist',
      ['/FI', 'IMAGENAME eq OneDrive.exe', '/NH', '/FO', 'CSV'],
    ]);
  });
  it('ignores other keys such as Tenants', async () => {
    const reg = [
      'HKEY_CURRENT_USER\\Software\\Microsoft\\OneDrive\\Accounts\\Tenants',
      '    UserFolder    REG_SZ    C:\\Users\\me\\Tenants',
      '',
      REG,
    ].join('\r\n');
    const s = await win(
      fake({ reg: { code: 0, stdout: reg }, tasklist: { code: 1 } }),
    ).oneDrive();
    expect(s.accounts.map((a) => a.name)).toEqual(['Contoso', 'Personal']);
  });
  it('reads "no tasks" as not running, accounts kept', async () => {
    const s = await win(
      fake({
        reg: { code: 0, stdout: REG },
        tasklist: {
          code: 0,
          stdout:
            'INFO: No tasks are running which match the specified criteria.\r\n',
        },
      }),
    ).oneDrive();
    expect(s.running).toBe(false);
    expect(s.accounts).toHaveLength(2);
  });
  it('a question that failed or ran out of time is not an answer', async () => {
    for (const code of [1, -1]) {
      const p = win(
        fake({ reg: { code: 0, stdout: REG }, tasklist: { code } }),
      );
      expect((await p.oneDrive()).running).toBeNull();
      expect(await p.oneDriveRunning()).toBeNull();
    }
  });
  it('asks only whether it runs, not the registry', async () => {
    const calls: Call[] = [];
    const p = win(fake({ tasklist: { code: 0, stdout: TASKS } }, calls));
    expect(await p.oneDriveRunning()).toBe(true);
    expect(calls.map((c) => c[0])).toEqual(['tasklist']);
  });

  describe('a folder the console could not print', () => {
    // as `é` of a console code page reads in UTF-8
    const broken = REG.replaceAll('Contoso', 'Soci\ufffdt\ufffd').replace(
      'C:\\Users\\me\\OneDrive\r\n',
      'C:\\Users\\Ren\ufffd\\OneDrive\r\n',
    );
    const COMPANY = 'C:\\Users\\me\\OneDrive - Soci\u00e9t\u00e9';
    const OWN = 'C:\\Users\\Ren\u00e9\\OneDrive';
    const accounts = async (env: Record<string, string>, reg = broken) =>
      (
        await win(
          fake({
            reg: { code: 0, stdout: reg },
            tasklist: { code: 0, stdout: TASKS },
          }),
          () => false,
          env,
        ).oneDrive()
      ).accounts;
    it("is taken from OneDrive's variables", async () => {
      expect(
        await accounts({ OneDriveCommercial: COMPANY, OneDriveConsumer: OWN }),
      ).toEqual([
        { kind: 'work', name: 'Soci\u00e9t\u00e9', root: COMPANY },
        { kind: 'personal', name: 'Personal', root: OWN },
      ]);
    });
    it('is left out without them', async () => {
      expect(await accounts({})).toEqual([]);
      expect(await accounts({ OneDriveConsumer: OWN })).toEqual([
        { kind: 'personal', name: 'Personal', root: OWN },
      ]);
    });
    it('never lists the folder of another account twice', async () => {
      const two = [
        broken,
        'HKEY_CURRENT_USER\\Software\\Microsoft\\OneDrive\\Accounts\\Business3',
        `    UserFolder    REG_SZ    C:\\Users\\me\\OneDrive - Contoso`,
        '    DisplayName    REG_SZ    Contoso',
        '',
      ].join('\r\n');
      expect(
        await accounts(
          { OneDriveCommercial: 'C:\\Users\\me\\OneDrive - Contoso' },
          two,
        ),
      ).toEqual([
        {
          kind: 'work',
          name: 'Contoso',
          root: 'C:\\Users\\me\\OneDrive - Contoso',
        },
      ]);
    });
    it('a folder that reads well is kept, whatever the variable says', async () => {
      expect(
        (await accounts({ OneDriveCommercial: COMPANY }, REG))[0].root,
      ).toBe('C:\\Users\\me\\OneDrive - Contoso');
    });
  });
  it('is not installed without keys and without the program', async () => {
    const s = await win(
      fake({ reg: { code: 1 }, tasklist: { code: 0, stdout: '' } }),
    ).oneDrive();
    expect(s).toEqual({
      installed: false,
      running: false,
      accounts: [],
      libraries: [],
    });
  });
  it('is installed when only the program is there', async () => {
    const s = await win(fake({ reg: { code: 1 } }), () => true).oneDrive();
    expect(s.installed).toBe(true);
  });
  it('opens Teams through msteams:, falling back to the web address', async () => {
    const calls: Call[] = [];
    await win(fake({ cmd: { code: 1 } }, calls)).openTeams();
    expect(calls).toEqual([
      ['cmd', ['/c', 'start', '', 'msteams:']],
      ['cmd', ['/c', 'start', '', 'https://teams.microsoft.com']],
    ]);
  });
  it('opens OneDrive from its folder under LOCALAPPDATA', async () => {
    const calls: Call[] = [];
    await win(fake({ cmd: { code: 0 } }, calls)).openOneDrive();
    expect(calls).toEqual([
      [
        'cmd',
        [
          '/c',
          'start',
          '',
          'C:\\Users\\me\\AppData\\Local\\Microsoft\\OneDrive\\OneDrive.exe',
        ],
      ],
    ]);
  });
});

describe('windows libraries added with Sync', () => {
  const ACCOUNTS = 'HKCU\\Software\\Microsoft\\OneDrive\\Accounts';
  const PROVIDERS = 'HKCU\\Software\\SyncEngines\\Providers\\OneDrive';
  const ME = 'C:\\Users\\me';
  /** `reg query … /s` of the sync engines, one subkey for each folder. */
  const engines = (...mounts: string[]) =>
    [
      '',
      'HKEY_CURRENT_USER\\Software\\SyncEngines\\Providers\\OneDrive',
      '    (Default)    REG_SZ    ',
      '',
      ...mounts.flatMap((m, i) => [
        `HKEY_CURRENT_USER\\Software\\SyncEngines\\Providers\\OneDrive\\${i}abc`,
        '    LibraryType    REG_SZ    teamsite',
        `    MountPoint    REG_SZ    ${m}`,
        '    UrlNamespace    REG_SZ    https://contoso.sharepoint.com/sites/x/',
        '',
      ]),
    ].join('\r\n');
  const setup = (
    mounts: string[],
    o: {
      accounts?: string;
      home?: string;
      gone?: string[];
      folders?: Record<string, string[]>;
      env?: Record<string, string>;
    } = {},
  ) => {
    const calls: string[] = [];
    const at = { now: 0 };
    const out = { code: 0, accounts: o.accounts ?? REG };
    const p = windowsPlatform(
      { USERPROFILE: o.home ?? ME, ...o.env },
      {
        which: () => null,
        exists: (f) => !o.gone?.includes(f),
        folders: (dir) => o.folders?.[dir] ?? [],
        now: () => at.now,
        run: async (command, args) => {
          calls.push(args[1] ?? '');
          if (command === 'tasklist') return { code: 0, stdout: TASKS };
          if (args[1] === ACCOUNTS)
            return { code: out.code, stdout: out.accounts };
          return args[1] === PROVIDERS
            ? { code: out.code, stdout: engines(...mounts) }
            : { code: 1, stdout: '' };
        },
      },
    );
    const libraries = async () => (await p.oneDrive()).libraries;
    return { p, calls, at, out, libraries };
  };

  it('are the folders outside the accounts, each once', async () => {
    const { libraries } = setup(
      [
        `${ME}\\OneDrive - Contoso`,
        `${ME}\\onedrive`,
        `${ME}\\OneDrive - Contoso\\Webshop - General`,
        `${ME}\\Contoso\\Webshop - General`,
        `${ME}\\contoso\\Webshop - General\\`,
        `${ME}\\Contoso\\Gone`,
        'D:\\Work\\Intranet - Documents',
      ],
      { gone: [`${ME}\\Contoso\\Gone`] },
    );
    expect(await libraries()).toEqual([
      { name: 'Webshop - General', path: `${ME}\\Contoso\\Webshop - General` },
      { name: 'Intranet - Documents', path: 'D:\\Work\\Intranet - Documents' },
    ]);
  });

  it('are none without a work account: old entries stay after signing out', async () => {
    const personal = REG.slice(
      REG.indexOf(
        'HKEY_CURRENT_USER\\Software\\Microsoft\\OneDrive\\Accounts\\Personal',
      ),
    );
    const { p } = setup([`${ME}\\Contoso\\Webshop - General`], {
      accounts: personal,
    });
    expect(await p.oneDrive()).toMatchObject({
      accounts: [{ kind: 'personal' }],
      libraries: [],
    });
  });

  describe('that the console could not print', () => {
    const home = 'C:\\Users\\René';
    const folders = {
      [home]: ['Contoso', 'Société', 'OneDrive - Contoso'],
      [`${home}\\Société`]: ['Équipe - Général', 'Equipe - General', 'Notes'],
    };
    it('are looked up under the home folder', async () => {
      const { libraries } = setup(
        [
          'C:\\Users\\Ren\ufffd\\Soci\ufffdt\ufffd\\\ufffdquipe - G\ufffdn\ufffdral',
        ],
        { home, folders },
      );
      expect(await libraries()).toEqual([
        {
          name: 'Équipe - Général',
          path: `${home}\\Société\\Équipe - Général`,
        },
      ]);
    });
    it('are left out when no folder, more than one, or no home matches', async () => {
      const { libraries } = setup(
        [
          'C:\\Users\\Ren\ufffd\\Soci\ufffdt\ufffd\\B\ufffdta',
          'C:\\Users\\Ren\ufffd\\Twice\\B\ufffdta',
          'D:\\Soci\ufffdt\ufffd\\Notes',
        ],
        { home, folders: { ...folders, [`${home}\\Twice`]: ['Béta', 'Bêta'] } },
      );
      expect(await libraries()).toEqual([]);
    });
    it("are never an account's own folder", async () => {
      const own = `${home}\\OneDrive - Société`;
      const broken = 'C:\\Users\\Ren\ufffd\\OneDrive - Soci\ufffdt\ufffd';
      const { libraries } = setup([broken, `${broken}\\Notes`], {
        home,
        // its own folder is not known: the variable is of the other account
        accounts: [
          REG,
          'HKEY_CURRENT_USER\\Software\\Microsoft\\OneDrive\\Accounts\\Business3',
          `    UserFolder    REG_SZ    ${broken}`,
          '',
        ].join('\r\n'),
        folders: { [home]: ['OneDrive - Société'], [own]: ['Notes'] },
      });
      expect(await libraries()).toEqual([]);
    });
  });

  it('the registry is asked at most once a minute, whether OneDrive runs every time', async () => {
    const { p, calls, at, out } = setup([`${ME}\\Contoso\\Webshop - General`]);
    const asked = () => calls.splice(0).sort();
    const running = 'IMAGENAME eq OneDrive.exe';
    const both = [ACCOUNTS, PROVIDERS];
    await Promise.all([p.oneDrive(), p.oneDrive()]);
    expect(asked()).toEqual([...both, running, running].sort());
    at.now = 59_999;
    expect((await p.oneDrive()).libraries).toHaveLength(1);
    expect(asked()).toEqual([running]);
    at.now = 60_000;
    // a question that ran out of time is no answer: what was known stays, and it is not asked more often
    out.code = -1;
    const late = await p.oneDrive();
    expect(late.accounts).toHaveLength(2);
    expect(late.libraries).toHaveLength(1);
    await p.oneDrive();
    expect(asked()).toEqual([...both, running, running].sort());
  });

  it('are not asked about without a work account', async () => {
    const { p, calls } = setup([], { accounts: '' });
    await p.oneDrive();
    expect(calls).not.toContain(PROVIDERS);
  });
});

describe('run', () => {
  it("tells a program's own exit code from one that did not start or ran out of time", async () => {
    const node = (script: string, timeoutMs: number) =>
      realRun(process.execPath, ['-e', script], { timeoutMs });
    expect((await node('process.exit(1)', 20_000)).code).toBe(1);
    expect((await node('setTimeout(() => {}, 60_000)', 300)).code).toBe(-1);
    expect(
      (await realRun('shellie-no-such-program', [], { timeoutMs: 5000 })).code,
    ).toBe(-1);
  });
});
