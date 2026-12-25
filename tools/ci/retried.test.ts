import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { firstLine, inRepo, retriedTests, summaryOf } from './retried.mjs';

const ESC = String.fromCharCode(27);
const test = (
  fullName: string,
  status: string,
  failureMessages: string[] = [],
) => ({ fullName, title: fullName, status, failureMessages });
/** A report as vitest writes it on the Windows runner: one retried test, one that failed twice, one that passed. */
const REPORT = {
  testResults: [
    {
      name: 'D:/a/Shellie/Shellie/src/renderer/b.test.tsx',
      assertionResults: [
        test('B keeps the focus', 'passed', [
          `Error: ${ESC}[2mexpect(${ESC}[22m${ESC}[31melement${ESC}[39m${ESC}[2m).toHaveFocus()${ESC}[22m\n\nExpected element with focus:\n  <textarea />`,
        ]),
        test('B draws', 'passed'),
      ],
    },
    {
      name: 'D:/a/Shellie/Shellie/src/main/a.test.ts',
      assertionResults: [
        test('A reads many', 'passed', [
          'TestTimeoutError: Test timed out in 60000ms.\n    at file:///D:/a/x.js:1:1',
          'a second message, of the same try',
        ]),
        test('A is broken', 'failed', ['Error: no', 'Error: no']),
        test('A is skipped', 'pending'),
      ],
    },
  ],
};
const ROOT = 'D:\\a\\Shellie\\Shellie';

describe('retriedTests', () => {
  it('lists the tests that passed after a failed try, by file and name, with the first line of the first error', () => {
    expect(retriedTests(REPORT, ROOT)).toEqual([
      {
        file: 'src/main/a.test.ts',
        name: 'A reads many',
        error: 'TestTimeoutError: Test timed out in 60000ms.',
      },
      {
        file: 'src/renderer/b.test.tsx',
        name: 'B keeps the focus',
        error: 'Error: expect(element).toHaveFocus()',
      },
    ]);
  });

  it('finds none in a report without tests, and in none at all', () => {
    expect(retriedTests({ testResults: [] }, ROOT)).toEqual([]);
    expect(retriedTests({}, ROOT)).toEqual([]);
    expect(
      retriedTests(null as unknown as Parameters<typeof retriedTests>[0], ROOT),
    ).toEqual([]);
  });
});

describe('firstLine and inRepo', () => {
  it('skips empty lines and cuts a long line', () => {
    expect(firstLine('\n  \nError: x\nmore')).toBe('Error: x');
    expect(firstLine('')).toBe('');
    const long = firstLine(`Error: ${'x'.repeat(500)}`);
    expect(long).toHaveLength(200);
    expect(long.endsWith('…')).toBe(true);
  });

  it('gives the path in the repository on either system, and leaves a path elsewhere as it is', () => {
    expect(inRepo('d:/a/Shellie/Shellie/tools/ci/x.test.ts', ROOT)).toBe(
      'tools/ci/x.test.ts',
    );
    expect(
      inRepo('/Users/runner/work/s/s/src/x.test.ts', '/Users/runner/work/s/s/'),
    ).toBe('src/x.test.ts');
    expect(inRepo('/elsewhere/x.test.ts', '/Users/runner/work/s/s')).toBe(
      '/elsewhere/x.test.ts',
    );
  });
});

describe('summaryOf', () => {
  it('says nothing when no test needed a second try', () => {
    expect(summaryOf([])).toBe('');
  });

  it('says how many, and one line per test that cannot break the list', () => {
    const one = summaryOf([
      { file: 'a.test.ts', name: 'A <b> | c', error: 'Error: `x` is not y' },
    ]);
    expect(one).toContain('### 1 test passed only at the second try');
    expect(one).toContain("- `a.test.ts` › A  b    c: `Error: 'x' is not y`");
    const two = summaryOf(retriedTests(REPORT, ROOT));
    expect(two).toContain('### 2 tests passed only at the second try');
    expect(two.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(2);
  });
});

describe('node tools/ci/retried.mjs', () => {
  const script = fileURLToPath(new URL('./retried.mjs', import.meta.url));
  const dirs: string[] = [];
  /** Runs the script in a folder of its own, with this report (a string is written as it is; none: no file). */
  const run = (report?: unknown) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'shellie-retried-'));
    dirs.push(dir);
    const summary = path.join(dir, 'summary.md');
    writeFileSync(summary, '');
    if (report !== undefined)
      writeFileSync(
        path.join(dir, 'test-report.json'),
        typeof report === 'string' ? report : JSON.stringify(report),
      );
    const done = spawnSync(process.execPath, [script, 'test-report.json'], {
      cwd: dir,
      env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
      encoding: 'utf8',
    });
    return { status: done.status, written: readFileSync(summary, 'utf8') };
  };
  afterEach(() => {
    for (const d of dirs.splice(0))
      rmSync(d, { recursive: true, force: true, maxRetries: 5 });
  });

  it('writes the list to the summary of the job', () => {
    const { status, written } = run(REPORT);
    expect(status).toBe(0);
    expect(written).toContain('### 2 tests passed only at the second try');
    expect(written).toContain('A reads many');
    expect(written).not.toContain('A is broken');
  });

  it('writes nothing when no test needed a second try', () => {
    expect(run({ testResults: [] })).toEqual({ status: 0, written: '' });
  });

  it('never fails the job: not without a report, nor with one that cannot be read', () => {
    expect(run()).toEqual({ status: 0, written: '' });
    expect(run('{"testResults": [')).toEqual({ status: 0, written: '' });
    expect(run('[1, "x", null]')).toEqual({ status: 0, written: '' });
  });
});
