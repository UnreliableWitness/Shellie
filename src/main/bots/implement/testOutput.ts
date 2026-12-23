import type { TestOutcome } from '../../../shared/botBuild';
import { BUILD_LIMITS } from '../../../shared/botBuild';
import { ANSI } from '../../../shared/terminalFailure';

/**
 * Reads what a test command prints, line by line, for the common tools: vitest, jest, dotnet and pytest. What it does
 * not know for sure it leaves unknown: a wrong list of failing tests would make a new failure look like an old one.
 */

/** A line as a person sees it: colour codes gone. */
export const plainLine = (line: string): string => line.replace(ANSI, '');

/**
 * ` FAIL  src/a.test.ts > basket > adds`, two spaces or more; a file that broke is there without a test. Which of its
 * tries a test failed on, at the end, is not part of its name.
 */
const VITEST =
  /^ ?FAIL {2,}(\S.*?)(?: \((?:initial run|\d+\w* retry)[^)]*\))?$/;
/** `FAIL src/a.test.js (5.1 s)`, one space, then `  ● basket › adds` for each test in it. */
const JEST_FILE = /^FAIL (\S.*?)(?: \([\d.]+ m?s\))?$/;
const JEST_TEST = /^ {2}● (.+)$/;
const NAMES = {
  // The short summary; what follows ` - ` is the message.
  pytest: /^(?:FAILED|ERROR) (\S+\.py.*?)(?: - .*)?$/,
  // dotnet: VSTest, xUnit's own line, and Microsoft.Testing.Platform.
  vstest: /^\s*Failed (\S.*?) \[(?:< )?\d[^\]]*\]$/,
  xunit: /^\[xUnit\.net [\d:.]+\]\s+(\S.*) \[FAIL\]$/,
  platform: /^failed (\S.*?) \(\d[^)]*\)$/,
};
/** Jest names every failure again below this line, when there are many files. */
const JEST_AGAIN = /^Summary of all failing tests$/;

/** `     Errors  1 error`: vitest's errors outside any test. */
const VITEST_ERRORS = /^\s*Errors {2}(\d+) errors?$/;
/** `src/A.cs(3,5): error CS1002: ; expected [/src/A.csproj]`, also of TypeScript; or without a file or a place. */
const COMPILER =
  /^\s*(?:(.*?)(?:\((\d[\d,]*)\))?\s*:\s*)?(?:fatal )?error ([A-Z]{2,7}\d{2,5}):\s*(.*?)(?:\s*\[[^\]]*proj\b[^\]]*\])?$/;
/** `src/a.ts:1:7 - error TS2322: …`, TypeScript's way for people. */
const TYPESCRIPT = /^(.+?):(\d+:\d+) - error (TS\d+):\s*(.*)$/;
/** No compiler says it in a line this long. */
const LONG = 4000;
/** The tests did not all get to run. */
const CRASHED = [
  /(?:The active )?test run was aborted.*|^Test Run Aborted.*|test host process crashed.*/i,
  /JavaScript heap out of memory/,
];

/** The part of a tool's last lines that holds "2 failed, 5 passed". */
const SUMMARIES = [
  /^\s*Tests {2}(.*\(\d+\))$/,
  /^Tests: +(.*\d+ total)$/,
  /^(?:=+ )?(\d+ (?:failed|passed|errors?|skipped|deselected|xfailed|xpassed|warnings?)\b.* in [\d.]+s\b)/,
];
const DOTNET_SUMMARY =
  /^\s*(?:Failed|Passed)!\s+- Failed:\s+(\d+), Passed:\s+(\d+)/;

const numberOf = (text: string, what: RegExp): number =>
  Number(what.exec(text)?.[1] ?? 0);

export type TestCounts = Pick<
  TestOutcome,
  'passed' | 'failed' | 'failing' | 'breaks'
>;

export function testReader(): {
  /** One line, without colour codes. */
  line(text: string): void;
  end(): TestCounts;
} {
  /** How often each way of saying it named a failing test. */
  const named = new Map<string, Map<string, number>>();
  /** What broke, with the places it did. The same line is often printed twice. */
  const broke = new Map<string, Set<string>>();
  let again = false;
  let counts: { passed: number; failed: number } | null = null;
  let jestFile: string | null = null;
  /** Jest's failing files, and whether a test in them was named. */
  const jestFiles = new Map<string, boolean>();

  const name = (way: string, text: string) => {
    const names = named.get(way) ?? new Map<string, number>();
    names.set(text.trim(), (names.get(text.trim()) ?? 0) + 1);
    named.set(way, names);
  };
  const breaks = (what: string, at = '') => {
    const places = broke.get(what) ?? new Set<string>();
    broke.set(what, places.add(at));
  };
  /** Each test as often as it failed. Two ways that name one test (xUnit does) are one failure, not two. */
  const failing = (): string[] => {
    const most = new Map<string, number>();
    for (const names of named.values())
      for (const [n, times] of names)
        most.set(n, Math.max(most.get(n) ?? 0, times));
    return [...most].flatMap(([n, times]) => Array<string>(times).fill(n));
  };
  // Added up: a repository with several packages prints one summary for each.
  const add = (passed: number, failed: number) => {
    counts = {
      passed: (counts?.passed ?? 0) + passed,
      failed: (counts?.failed ?? 0) + failed,
    };
  };

  return {
    line(text) {
      const compiler =
        // Asked first: the two are slow on a long line of another kind.
        text.length < LONG && /error [A-Z]{2,7}\d/.test(text)
          ? (TYPESCRIPT.exec(text) ?? COMPILER.exec(text))
          : null;
      if (compiler) {
        const [, file, at, code, words] = compiler;
        return breaks([file, code, words].filter(Boolean).join(': '), at);
      }
      for (const re of CRASHED) {
        const m = re.exec(text);
        if (m) return breaks(m[0].trim());
      }
      const errors = VITEST_ERRORS.exec(text);
      if (errors) {
        breaks('Errors outside the tests');
        return add(0, Number(errors[1]));
      }
      if (JEST_AGAIN.test(text)) again = true;
      // Its last lines: what comes after them is another run, as of the next package.
      else if (/^(?:Test Suites|Tests): /.test(text)) again = false;
      const vitest = VITEST.exec(text);
      if (vitest) return name('vitest', vitest[1]);
      const file = JEST_FILE.exec(text);
      if (file) {
        if (again) return;
        jestFile = file[1];
        if (!jestFiles.has(jestFile)) jestFiles.set(jestFile, false);
        return;
      }
      if (text.startsWith('PASS ')) {
        jestFile = null;
        return;
      }
      const test = jestFile === null || again ? null : JEST_TEST.exec(text);
      if (test && jestFile !== null) {
        if (test[1].trim() === 'Console') return;
        jestFiles.set(jestFile, true);
        return name('jest', `${jestFile} › ${test[1]}`);
      }
      for (const [way, re] of Object.entries(NAMES)) {
        const m = re.exec(text);
        if (m) return name(way, m[1]);
      }
      const dotnet = DOTNET_SUMMARY.exec(text);
      if (dotnet) return add(Number(dotnet[2]), Number(dotnet[1]));
      for (const re of SUMMARIES) {
        const m = re.exec(text);
        if (m)
          return add(
            numberOf(m[1], /(\d+) passed/),
            numberOf(m[1], /(\d+) failed/) + numberOf(m[1], /(\d+) errors?\b/),
          );
      }
    },
    end() {
      const names = failing();
      const all =
        broke.size === 0 &&
        names.length > 0 &&
        names.length <= BUILD_LIMITS.failing &&
        names.length >= (counts?.failed ?? 0) &&
        // A file that failed without a word on which test: the list would be the same with another test red.
        [...jestFiles.values()].every(Boolean);
      return {
        passed: counts?.passed ?? null,
        failed: counts?.failed ?? null,
        failing: all ? names.sort() : null,
        breaks: [...broke]
          .flatMap(([what, places]) => Array<string>(places.size).fill(what))
          .sort(),
      };
    },
  };
}
