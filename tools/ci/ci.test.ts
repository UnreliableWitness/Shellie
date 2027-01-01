import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  PER_FILE_SECONDS,
  relativePath,
  splitByTime,
  timingsFor,
} from './shards.mjs';
import { codexLimitsNeeded } from './codex-limits-needed.mjs';
import {
  brokenOn,
  isTold,
  issueBody,
  STEP,
  TITLE,
} from './codex-weekly-issue.mjs';
import { repoPath, secondsFromReports, systemOf } from './test-timings.mjs';
import { windowsTestsNeeded } from './windows-tests-needed.mjs';
import table from './test-timings.json';

describe('splitByTime', () => {
  it('balances parts by measured time plus a start-up cost per file, not by count', () => {
    const seconds = { a: 20, b: 12, c: 2, d: 1, e: 1, f: 1, g: 1, h: 1 };
    const parts = splitByTime(Object.keys(seconds), seconds, 2);
    const total = (p: string[]) =>
      p.reduce(
        (s, f) => s + seconds[f as keyof typeof seconds] + PER_FILE_SECONDS,
        0,
      );
    expect(parts.map(total)).toEqual([23, 24]);
    expect(parts[0]).toEqual(['a', 'g']);
  });

  it('gives every file to exactly one part, whatever the input order', () => {
    const files = Array.from({ length: 50 }, (_, i) => `f${i}.test.ts`);
    const seconds = Object.fromEntries(
      files.slice(0, 40).map((f, i) => [f, (i * 7) % 13]),
    );
    const a = splitByTime(files, seconds, 6);
    const b = splitByTime([...files].reverse(), seconds, 6);
    expect(b).toEqual(a);
    expect(a.flat().sort()).toEqual([...files].sort());
  });

  it('deals files without a time out by count', () => {
    const parts = splitByTime(['n1', 'n2', 'n3', 'n4', 'k'], { k: 100 }, 2);
    expect(parts).toEqual([
      ['k', 'n1', 'n3'],
      ['n2', 'n4'],
    ]);
  });

  it('leaves no part empty for the repo as it is', () => {
    const files = Object.keys(table.win32);
    for (const n of [2, 3, 6])
      for (const p of splitByTime(files, table.win32, n))
        expect(p.length).toBeGreaterThan(0);
  });
});

describe('timings', () => {
  it('picks the table of the system, else macOS', () => {
    const t = { win32: { a: 1 }, darwin: { a: 2 } };
    expect(timingsFor(t, 'win32')).toEqual({ a: 1 });
    expect(timingsFor(t, 'linux')).toEqual({ a: 2 });
    expect(timingsFor(undefined, 'linux')).toEqual({});
  });

  it('makes paths relative to the repo on both systems', () => {
    expect(relativePath('/w/repo', '/w/repo/src/a.test.ts')).toBe(
      'src/a.test.ts',
    );
    expect(
      relativePath(
        'D:/a/Shellie/Shellie',
        'D:\\a\\Shellie\\Shellie\\src\\a.test.ts',
      ),
    ).toBe('src/a.test.ts');
  });

  it('reads seconds per file from vitest JSON reports', () => {
    const tracked = new Set(['src/a.test.ts', 'tools/b.test.ts']);
    expect(repoPath('D:\\a\\S\\S\\src\\a.test.ts', tracked)).toBe(
      'src/a.test.ts',
    );
    expect(repoPath('/x/gone.test.ts', tracked)).toBeNull();
    expect(
      secondsFromReports(
        [
          {
            testResults: [
              { name: '/r/tools/b.test.ts', startTime: 0, endTime: 1234 },
              { name: '/r/src/a.test.ts', startTime: 5, endTime: 815767 },
              { name: '/r/gone.test.ts', startTime: 0, endTime: 1 },
            ],
          },
        ],
        tracked,
      ),
    ).toEqual({ 'src/a.test.ts': 815.8, 'tools/b.test.ts': 1.2 });
  });

  it('takes the mean of a file over several runs', () => {
    const tracked = new Set(['src/a.test.ts']);
    const report = (ms: number) => ({
      testResults: [{ name: '/r/src/a.test.ts', startTime: 0, endTime: ms }],
    });
    expect(
      secondsFromReports([report(600000), report(700000)], tracked),
    ).toEqual({ 'src/a.test.ts': 650 });
  });

  it('knows the system from the artifact folder', () => {
    expect(systemOf('/tmp/x/test-report-windows-3')).toBe('win32');
    expect(systemOf('test-report-macos-1/')).toBe('darwin');
    expect(systemOf('Shellie-Setup-abc')).toBeNull();
  });
});

describe('windowsTestsNeeded', () => {
  it('skips Windows for renderer code and docs only', () => {
    expect(
      windowsTestsNeeded([
        'src/renderer/App.tsx',
        'src/renderer/App.test.tsx',
        'docs/changes/x.md',
        'README.md',
      ]),
    ).toBe(false);
  });

  it('runs Windows for anything else, and when the list is empty or cut off', () => {
    for (const f of [
      'src/main/git.ts',
      'src/shared/types.ts',
      'package-lock.json',
      'vitest.config.mts',
      'tools/ci/test-timings.json',
      '.github/workflows/ci.yml',
    ])
      expect(windowsTestsNeeded(['src/renderer/App.tsx', f]), f).toBe(true);
    expect(windowsTestsNeeded([])).toBe(true);
    expect(
      windowsTestsNeeded(Array.from({ length: 3000 }, () => 'docs/a.md')),
    ).toBe(true);
  });
});

describe('codexLimitsNeeded', () => {
  it('tries the real Codex for what a closed run is made of', () => {
    for (const f of [
      'src/main/agents/closedCodex.ts',
      'src/main/platform/windows.ts',
      'src/main/bots/opencodeBot.ts',
      'src/main/test-helpers/codexStandIn.ts',
      'src/main/budget/codexSessions.ts',
      'src/main/services/codexProfile.ts',
      'src/main/brain/codexTerminal.ts',
      'src/main/brain/codexBrain.ts',
      'src/main/brain/codexBrain.real.test.ts',
      'src/main/brain/project/secretPaths.ts',
      'src/main/test-helpers/codexTries.ts',
      'src/shared/claudeProtected.ts',
      'src/main/bots/codexHere.ts',
      'src/main/services/gitBinary.ts',
      'src/main/test-helpers/gitRepo.ts',
      'src/main/fsRetry.ts',
      'package.json',
      'package-lock.json',
      '.github/workflows/ci.yml',
    ])
      expect(codexLimitsNeeded(['docs/a.md', f]), f).toBe(true);
  });

  it('not for anything else, but when the list is empty or cut off', () => {
    expect(
      codexLimitsNeeded([
        'src/renderer/App.tsx',
        'src/main/git.ts',
        'src/main/brain/ask.ts',
        'src/main/bots/triage.ts',
        '.github/workflows/agents-pr.yml',
      ]),
    ).toBe(false);
    expect(codexLimitsNeeded([])).toBe(true);
    expect(
      codexLimitsNeeded(Array.from({ length: 3000 }, () => 'docs/a.md')),
    ).toBe(true);
  });
});

describe('the weekly look at the newest Codex', () => {
  const job = (os: string, conclusion: string | null, name = STEP) => ({
    name: `codex limits (${os})`,
    steps: [
      { name: 'Set up job', conclusion: 'success' },
      { name, conclusion },
    ],
  });

  it('names the systems where Codex got out', () => {
    const mac = job('macos-latest', 'failure');
    const win = job('windows-latest', 'failure');
    expect(brokenOn([mac, win])).toEqual(['macOS', 'Windows']);
    expect(brokenOn([job('macos-latest', 'success'), win])).toEqual([
      'Windows',
    ]);
    expect(issueBody(['macOS', 'Windows'], 'https://x/runs/1')).toMatch(
      /\*\*macOS and Windows\*\*[^]*https:\/\/x\/runs\/1/,
    );
  });

  it('does not blame Codex when it was never tried', () => {
    expect(
      brokenOn([
        job('macos-latest', 'failure', 'Run npm ci'),
        job('windows-latest', 'skipped'),
        { name: 'tell' },
      ]),
    ).toEqual([]);
  });

  it('counts only an open issue of its own', () => {
    const own = { title: TITLE, login: 'github-actions[bot]' };
    expect(isTold([{ ...own, title: 'Else' }, own])).toBe(true);
    // Anyone can open an issue here, and one with this title would silence the alarm.
    expect(isTold([{ ...own, login: 'github-actions' }])).toBe(false);
    expect(isTold([{ ...own, login: 'a-stranger' }])).toBe(false);
    expect(isTold([{ ...own, title: 'Else' }])).toBe(false);
    expect(isTold([])).toBe(false);
  });

  it('looks for the step by the name it has in the workflow', () => {
    const workflow = readFileSync('.github/workflows/codex-weekly.yml', 'utf8');
    expect(workflow).toContain(`- name: ${STEP}\n`);
  });

  it('runs the same files as a pull request', () => {
    const filesOf = (name: string) =>
      readFileSync(`.github/workflows/${name}`, 'utf8')
        .split('\n')
        .filter((line) => line.includes('run: npx vitest run src/main/agents/'))
        .flatMap((line) => line.match(/src\/\S+\.test\.ts/g) ?? []);
    expect(filesOf('codex-weekly.yml')).toHaveLength(3);
    expect(filesOf('codex-weekly.yml')).toEqual(filesOf('ci.yml'));
  });
});
