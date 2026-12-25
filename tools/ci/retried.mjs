// Says in the job's summary which tests needed a second try. CI gives a failing test one more try on Windows and
// macOS (vitest.config.mts), and a test that passes then leaves no trace in the log or the checks: a flaky test stayed
// unseen until someone read the reports. In vitest's JSON report such a test has passed and still has the messages
// of its failed try.
//
//   node tools/ci/retried.mjs [test-report.json]    appends to $GITHUB_STEP_SUMMARY; prints when that is not set
//
// Writes nothing when no test needed a second try, or when there is no report (the tests never started). Never fails
// the job: whatever goes wrong is said in the log, and the exit code is 0.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The longest first line of an error that is shown. */
const MAX_LINE = 200;

/** Colour codes, as vitest and testing-library put them in a message. */
const COLOURS = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/**
 * The first line of an error that says something, without colours, cut at 200 characters.
 * @param {string} message
 */
export function firstLine(message) {
  const line =
    String(message ?? '')
      .replace(COLOURS, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? '';
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1)}…` : line;
}

/**
 * A report's absolute file name as a path in the repository, with forward slashes; as it is when it is not under `root`.
 * @param {string} name absolute path, either slash
 * @param {string} root the folder the tests ran in, either slash
 */
export function inRepo(name, root) {
  const slashed = (p) => String(p).replace(/\\/g, '/');
  const file = slashed(name);
  const base = `${slashed(root).replace(/\/+$/, '')}/`;
  // Windows writes the drive letter in either case
  return file.toLowerCase().startsWith(base.toLowerCase())
    ? file.slice(base.length)
    : file;
}

/**
 * The tests of a vitest JSON report that passed only at a later try, each with the first line of its first error,
 * sorted by file and name.
 * @param {{ testResults?: { name: string, assertionResults?: { fullName?: string, title?: string, status: string, failureMessages?: string[] }[] }[] }} report
 * @param {string} root the folder the tests ran in
 * @returns {{ file: string, name: string, error: string }[]}
 */
export function retriedTests(report, root) {
  const out = [];
  for (const file of report?.testResults ?? [])
    for (const t of file.assertionResults ?? []) {
      if (t.status !== 'passed' || !t.failureMessages?.length) continue;
      out.push({
        file: inRepo(file.name, root),
        name: t.fullName ?? t.title ?? '',
        error: firstLine(t.failureMessages[0]),
      });
    }
  const key = (t) => `${t.file}\n${t.name}`;
  return out.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

/** Text inside a code span: a backtick would end it. */
const code = (text) => `\`${text.replace(/`/g, "'")}\``;

/**
 * The summary's Markdown: a heading and one line per test; nothing when no test needed a second try.
 * @param {{ file: string, name: string, error: string }[]} retried
 */
export function summaryOf(retried) {
  if (!retried.length) return '';
  const n = retried.length;
  return [
    `### ${n} ${n === 1 ? 'test' : 'tests'} passed only at the second try`,
    '',
    'Each failed first and was run again (`retry` in `vitest.config.mts`): flaky, and worth a fix.',
    '',
    ...retried.map(
      (t) =>
        `- ${code(t.file)} › ${t.name.replace(/[<>|\r\n]/g, ' ')}${t.error ? `: ${code(t.error)}` : ''}`,
    ),
    '',
    '',
  ].join('\n');
}

function main() {
  try {
    const file = process.argv[2] ?? 'test-report.json';
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      console.log(`No report at ${file}: nothing to say.`);
      return;
    }
    const retried = retriedTests(JSON.parse(text), process.cwd());
    const summary = summaryOf(retried);
    console.log(
      retried.length
        ? `Needed a second try: ${retried.length}`
        : 'No test needed a second try.',
    );
    if (!summary) return;
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
    else console.log(summary);
  } catch (e) {
    console.log(
      `The retried tests could not be listed: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
