import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { darwinPlatform } from './darwin';
import type { RunCommand } from './Platform';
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
    });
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
  it('has no accounts and is not installed without OneDrive', async () => {
    const s = await darwinPlatform(
      {},
      { home, run: fake({}), exists: () => false },
    ).oneDrive();
    expect(s).toEqual({ installed: false, running: false, accounts: [] });
  });
  it('is installed when only the app is there', async () => {
    const s = await darwinPlatform(
      {},
      { home, run: fake({}), exists: () => true },
    ).oneDrive();
    expect(s).toEqual({ installed: true, running: false, accounts: [] });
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
const win = (run: RunCommand, exists = () => false) =>
  windowsPlatform(
    { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' },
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
  it('is not installed without keys and without the program', async () => {
    const s = await win(
      fake({ reg: { code: 1 }, tasklist: { code: 0, stdout: '' } }),
    ).oneDrive();
    expect(s).toEqual({ installed: false, running: false, accounts: [] });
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
