// Rewrites tools/ci/test-timings.json, the measured seconds per test file that CI splits its parts by
// (tools/ci/shards.mjs), from the vitest JSON reports a CI run keeps as artifacts (test-report-<system>-<part>).
//
//   node tools/ci/test-timings.mjs <run id>...     download CI runs' reports with gh and use them
//   node tools/ci/test-timings.mjs <folder>...     use the reports already in these folders
//
// Over several runs a file's time is the mean (one run's times vary by a fifth or more).
// Take a run on main whose test parts all ran (a PR that only touches the renderer skips Windows). A system without
// reports in the run keeps its old table.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TABLE = fileURLToPath(new URL('./test-timings.json', import.meta.url));
/** The artifact folder's system word, as the CI jobs name them, to process.platform. */
const SYSTEMS = { windows: 'win32', macos: 'darwin', linux: 'linux' };

/**
 * The repo path of a report's absolute file name: the shortest tail of it that is a tracked test file.
 * @param {string} name absolute path, either slash
 * @param {Set<string>} tracked repo paths with forward slashes
 */
export function repoPath(name, tracked) {
  const parts = name.replace(/\\/g, '/').split('/');
  for (let i = parts.length - 1; i >= 0; i--) {
    const tail = parts.slice(i).join('/');
    if (tracked.has(tail)) return tail;
  }
  return null;
}

/**
 * Seconds per file from vitest JSON reports, rounded to a tenth; the mean when a file is in several (reports of more
 * than one run). Files no longer tracked are left out.
 * @param {{ testResults: { name: string, startTime: number, endTime: number }[] }[]} reports
 * @param {Set<string>} tracked
 * @returns {Record<string, number>} sorted by path
 */
export function secondsFromReports(reports, tracked) {
  const seen = new Map();
  for (const r of reports)
    for (const t of r.testResults ?? []) {
      const path = repoPath(t.name, tracked);
      if (!path || !(t.endTime >= t.startTime)) continue;
      seen.set(path, [...(seen.get(path) ?? []), t.endTime - t.startTime]);
    }
  return Object.fromEntries(
    [...seen]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([path, ms]) => [
        path,
        Math.round(ms.reduce((a, b) => a + b, 0) / ms.length / 100) / 10,
      ]),
  );
}

/** The system of a report folder named test-report-<system>-<part>, or null. */
export function systemOf(folder) {
  const m = /test-report-([a-z]+)-\d+$/.exec(folder.replace(/[\\/]+$/, ''));
  return m ? (SYSTEMS[m[1]] ?? null) : null;
}

function jsonFiles(dir) {
  return readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.json'))
    .map((f) => join(dir, f));
}

function main(args) {
  if (!args.length) {
    console.error(
      'usage: node tools/ci/test-timings.mjs <run id> | <report folder>...',
    );
    process.exit(2);
  }
  const folders = args.flatMap((arg) => {
    if (!/^\d+$/.test(arg)) return [arg];
    const dir = mkdtempSync(join(tmpdir(), 'test-timings-'));
    execFileSync(
      'gh',
      ['run', 'download', arg, '-p', 'test-report-*', '-D', dir],
      { stdio: 'inherit' },
    );
    return readdirSync(dir).map((f) => join(dir, f));
  });
  const tracked = new Set(
    execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .filter(Boolean),
  );
  const bySystem = {};
  for (const f of folders) {
    const system = systemOf(f);
    if (!system || !statSync(f).isDirectory()) {
      console.error(`skipped ${f}: not a test-report-<system>-<part> folder`);
      continue;
    }
    for (const file of jsonFiles(f))
      (bySystem[system] ??= []).push(JSON.parse(readFileSync(file, 'utf8')));
  }
  const table = existsSync(TABLE)
    ? JSON.parse(readFileSync(TABLE, 'utf8'))
    : {};
  for (const [system, reports] of Object.entries(bySystem)) {
    table[system] = secondsFromReports(reports, tracked);
    const total = Object.values(table[system]).reduce((a, b) => a + b, 0);
    console.log(
      `${system}: ${Object.keys(table[system]).length} files, ${Math.round(total)} s`,
    );
  }
  writeFileSync(TABLE, `${JSON.stringify(table, null, 2)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main(process.argv.slice(2));
