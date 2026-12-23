import { describe, expect, it } from 'vitest';
import { BUILD_LIMITS } from '../../../shared/botBuild';
import { plainLine, testReader } from './testOutput';

const whole = (text: string) => {
  const r = testReader();
  for (const l of text.split('\n')) r.line(plainLine(l));
  return r.end();
};
/** Without what broke, which has tests of its own. */
const read = (text: string) => {
  const { breaks: _, ...counts } = whole(text);
  return counts;
};

/** So that a line can be one of jest's tests. */
const jestStart = 'FAIL a.test.js\n';

describe('what a test command printed', () => {
  it('reads vitest, with colours', () => {
    expect(
      read(`
 \u001b[31m❯\u001b[39m src/a.test.ts (2 tests | 1 failed) 5ms
   × basket > adds 3ms
\u001b[41m\u001b[1m FAIL \u001b[22m\u001b[49m src/a.test.ts > basket > adds
AssertionError: expected 1 to be 2
 FAIL   web  src/c.test.ts > a > b (initial run, 1st retry)
 FAIL  src/b.test.ts [ src/b.test.ts ]
 Test Files  2 failed | 1 passed (3)
      Tests  2 failed | 4 passed | 2 skipped (8)`),
    ).toEqual({
      passed: 4,
      failed: 2,
      failing: [
        'src/a.test.ts > basket > adds',
        'src/b.test.ts [ src/b.test.ts ]',
        'web  src/c.test.ts > a > b',
      ],
    });
  });

  it('reads jest, also when it repeats the failures', () => {
    const file = `FAIL src/a.test.js (5.123 s)
  ● Console

  ● basket › adds

    expect(received).toBe(expected)
`;
    expect(
      read(`${file}PASS src/b.test.js
  ● Console
Summary of all failing tests
${file}
Test Suites: 1 failed, 1 passed, 2 total
Tests:       1 failed, 3 passed, 4 total`),
    ).toEqual({
      passed: 3,
      failed: 1,
      failing: ['src/a.test.js › basket › adds'],
    });
  });

  it('does not take a jest file for the names of its tests', () => {
    expect(read('FAIL src/a.test.js\nTests: 2 failed, 2 total')).toEqual({
      passed: 0,
      failed: 2,
      failing: null,
    });
  });

  it('reads dotnet, adding up its projects', () => {
    expect(
      read(`[xUnit.net 00:00:00.51]     Shop.BasketTests.Adds(count: 1) [FAIL]
  Failed Shop.BasketTests.Adds(count: 1) [12 ms]
  Error Message:
Failed!  - Failed:     1, Passed:     5, Skipped:     0, Total:     6, Duration: 1 s - Shop.Tests.dll (net8.0)
Passed!  - Failed:     0, Passed:     2, Skipped:     0, Total:     2, Duration: 1 s - Api.Tests.dll (net8.0)`),
    ).toEqual({
      passed: 7,
      failed: 1,
      failing: ['Shop.BasketTests.Adds(count: 1)'],
    });
  });

  it('reads pytest', () => {
    expect(
      read(`=== short test summary info ===
FAILED tests/test_a.py::test_adds[1-2] - assert 1 == 2
ERROR tests/test_b.py - ImportError: no module
=== 1 failed, 5 passed, 1 error in 0.12s ===`),
    ).toEqual({
      passed: 5,
      failed: 2,
      failing: ['tests/test_a.py::test_adds[1-2]', 'tests/test_b.py'],
    });
  });

  it('counts how often a test is red, not how often a tool says so', () => {
    const jest = `FAIL src/a.test.js
  ● basket › adds
`;
    const end = 'Tests:       1 failed, 1 total\n';
    const names = (n: number) => Array(n).fill('src/a.test.js › basket › adds');
    expect(read(jest + end).failing).toEqual(names(1));
    expect(read(jest + end + jest + end).failing).toEqual(names(2));
    const repeated = `${jest}Summary of all failing tests\n${jest}\n${end}`;
    expect(read(repeated).failing).toEqual(names(1));
    expect(read(repeated + repeated).failing).toEqual(names(2));
  });

  it.each([
    ['vitest errors', '     Errors  1 error'],
    ['C#', '/src/A.cs(3,5): error CS1002: ; expected [/src/A.csproj]'],
    ['TypeScript', "src/a.ts:1:7 - error TS2322: Type 'string' is not"],
    ['.NET SDK', '/sdk/x.targets(1,1): error NETSDK1045: The current SDK'],
    ['an aborted host', 'The active test run was aborted. Reason: crashed'],
    ['a crashed host', 'Test host process crashed : Stack overflow.'],
    [
      'no memory',
      'FATAL ERROR: Reached heap limit - JavaScript heap out of memory',
    ],
  ])('knows no names beside %s', (_, line) => {
    const one = ' FAIL  a.test.ts > one\n      Tests  1 failed | 1 passed (2)';
    expect(read(one).failing).toHaveLength(1);
    expect(read(`${one}\n${line}`).failing).toBeNull();
  });

  it('keeps what broke by file, code and words, once for each place', () => {
    const cs = (at: string) =>
      `/src/A.cs(${at}): error CS1002: ; expected [/src/A.csproj::TargetFramework=net8.0]`;
    expect(
      whole(
        [
          cs('3,5'),
          cs('3,5'),
          cs('9,1'),
          "\u001b[96msrc/a.ts\u001b[0m:1:7 - \u001b[91merror\u001b[0m\u001b[90m TS2322: \u001b[0mType 'x'.",
          "src/b.ts(1,7): error TS2322: Type 'y'.",
          'CSC : error CS5001: No Main',
          'Test host process crashed : Stack overflow.',
        ].join('\n'),
      ).breaks,
    ).toEqual([
      '/src/A.cs: CS1002: ; expected',
      '/src/A.cs: CS1002: ; expected',
      'CSC: CS5001: No Main',
      'Test host process crashed : Stack overflow.',
      "src/a.ts: TS2322: Type 'x'.",
      "src/b.ts: TS2322: Type 'y'.",
    ]);
    expect(whole('all is well').breaks).toEqual([]);
  });

  it.each<[string, string, string, string]>([
    ['a compiler', ' ', '', 'error CS1002: x'],
    ['a compiler, no code', ' ', '', 'error CS1002 x'],
    ['a compiler, spaces inside', ' ', 'a', 'error CS1002 x'],
    ['a compiler, colons', ':', '', ' error CS1002: x'],
    ['a compiler, places', '(1', 'a', ': error CS1002: x'],
    ['a compiler, projects', '[proj', 'a: error CS1002: x', ''],
    ['a compiler, codes', 'error CS1', '', ' error CS1002'],
    ['TypeScript', ':1:1', 'a', ' - error TS1: x'],
    ['vitest', ' (1st retry', ' FAIL  a', ''],
    ['vitest, digits', '1', ' FAIL  a (', ''],
    ['jest file', ' (1', 'FAIL a', ''],
    ['jest test', ' ', '  ● ', ''],
    ['pytest', '.py - ', 'FAILED a', ''],
    ['vstest', ' [1', 'Failed a', ''],
    ['xunit', ' [FAIL', '[xUnit.net 1]  a', ''],
    ['platform', ' (1', 'failed a', ''],
    ['vitest counts', '(1', '  Tests  ', ''],
    ['jest counts', '1', 'Tests: ', ''],
    ['jest counts, read', '1', 'Tests: ', ' 1 total'],
    ['pytest counts', ' in 1', '1 failed', ''],
    ['dotnet counts', '1', 'Failed!  - Failed: ', ''],
    ['vitest errors', ' ', '', 'Errors  1'],
    ['a crash', 'test run was ', '', ''],
  ])('reads a long line at once: %s', (_, again, start, end) => {
    const n = Math.floor((3950 - start.length - end.length) / again.length);
    const line = start + again.repeat(n) + end;
    const from = performance.now();
    whole(jestStart + line);
    expect(performance.now() - from).toBeLessThan(50);
  });

  it('counts the errors of vitest as failures', () => {
    expect(
      read('      Tests  2 passed (2)\n     Errors  2 errors').failed,
    ).toBe(2);
  });

  it('knows no names when it does not know them all', () => {
    const unknown = { passed: null, failed: null, failing: null };
    expect(read('something broke')).toEqual(unknown);
    expect(
      read(' FAIL  a.test.ts > one\n      Tests  2 failed (2)').failing,
    ).toBeNull();
    const many = Array.from(
      { length: BUILD_LIMITS.failing + 1 },
      (_, i) => ` FAIL  a.test.ts > t${i}`,
    );
    expect(read(many.join('\n')).failing).toBeNull();
    expect(read(many.slice(1).join('\n')).failing).toHaveLength(
      BUILD_LIMITS.failing,
    );
  });
});
