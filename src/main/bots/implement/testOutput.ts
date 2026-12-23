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
const NAMES = [
  // pytest's short summary; what follows ` - ` is the message.
  /^(?:FAILED|ERROR) (\S+\.py.*?)(?: - .*)?$/,
  // dotnet: VSTest, xUnit's own line, and Microsoft.Testing.Platform.
  /^\s*Failed (\S.*?) \[(?:< )?\d[^\]]*\]$/,
  /^\[xUnit\.net [\d:.]+\]\s+(\S.*) \[FAIL\]$/,
  /^failed (\S.*?) \(\d[^)]*\)$/,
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

export type TestCounts = Pick<TestOutcome, 'passed' | 'failed' | 'failing'>;

export function testReader(): {
  /** One line, without colour codes. */
  line(text: string): void;
  end(): TestCounts;
} {
  const names = new Set<string>();
  /** How often a failing test was named; a tool may name one more than once. */
  let named = 0;
  let counts: { passed: number; failed: number } | null = null;
  let jestFile: string | null = null;
  /** Jest's failing files, and whether a test in them was named. */
  const jestFiles = new Map<string, boolean>();

  const name = (text: string) => {
    names.add(text.trim());
    named += 1;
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
      const vitest = VITEST.exec(text);
      if (vitest) return name(vitest[1]);
      const file = JEST_FILE.exec(text);
      if (file) {
        jestFile = file[1];
        if (!jestFiles.has(jestFile)) jestFiles.set(jestFile, false);
        return;
      }
      if (text.startsWith('PASS ')) {
        jestFile = null;
        return;
      }
      const test = jestFile === null ? null : JEST_TEST.exec(text);
      if (test && jestFile !== null) {
        if (test[1].trim() === 'Console') return;
        jestFiles.set(jestFile, true);
        return name(`${jestFile} › ${test[1]}`);
      }
      for (const re of NAMES) {
        const m = re.exec(text);
        if (m) return name(m[1]);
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
      const all =
        names.size > 0 &&
        names.size <= BUILD_LIMITS.failing &&
        named >= (counts?.failed ?? 0) &&
        // A file that failed without a word on which test: the list would be the same with another test red.
        [...jestFiles.values()].every(Boolean);
      return {
        passed: counts?.passed ?? null,
        failed: counts?.failed ?? null,
        failing: all ? [...names].sort() : null,
      };
    },
  };
}
