// What runs in a job that holds a secret, a signing login or a write token is the owner's to change. This follows
// every such job of every workflow to the scripts and configs it runs, so a new one cannot be forgotten on the lists.
// The app's own code (src/, reader/) is not covered by the lists.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { classifyPaths, DENIED } from './publish-checks.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (f: string) => readFileSync(path.join(ROOT, f), 'utf8');
const isFile = (f: string) =>
  existsSync(path.join(ROOT, f)) && statSync(path.join(ROOT, f)).isFile();
const scripts: Record<string, string> = JSON.parse(
  read('package.json'),
).scripts;

type Step = { run?: string; uses?: string };
type Job = { steps?: Step[]; permissions?: unknown };

const canWrite = (permissions: unknown) =>
  // not set: GitHub's default for the repository, which may be write
  permissions === undefined ||
  permissions === 'write-all' ||
  Object.values((permissions ?? {}) as object).includes('write');

/** A job with a secret, a login (id-token) or a token that writes. */
const isPrivileged = (
  job: Job,
  workflow: { permissions?: unknown; env?: unknown },
) =>
  /\bsecrets\b/.test(JSON.stringify([job, workflow.env])) ||
  canWrite(job.permissions ?? workflow.permissions);

const jobs = readdirSync(path.join(ROOT, '.github/workflows')).flatMap((f) => {
  const w = parse(read(`.github/workflows/${f}`));
  return Object.entries(w.jobs as Record<string, Job>).map(([name, job]) => ({
    name: `${f} ${name}`,
    job,
    privileged: isPrivileged(job, w),
  }));
});

const withoutComments = (text: string) =>
  text
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\/?\*|#)/.test(l))
    .join('\n');

/** The repository's files outside the app's code that a piece of shell or JavaScript names, with what those name in turn. */
function filesRun(text: string, from = '', seen = new Set<string>()) {
  const code = withoutComments(text);
  const add = (f: string) => {
    const file = path.posix.normalize(f);
    // the app's own code and tests: an ordinary issue changes those
    if (/^(src|reader|\.\.)\//.test(file)) return;
    if (!isFile(file) || seen.has(file)) return;
    seen.add(file);
    if (/\.([cm]?[jt]s|sh)$/.test(file))
      filesRun(read(file), path.posix.dirname(file), seen);
  };
  for (const m of code.matchAll(/(?:tools|scripts)\/[\w./-]+/g)) add(m[0]);
  for (const m of code.matchAll(/[\w.-]+\.config\.[cm]?[jt]s\b/g)) add(m[0]);
  if (from)
    for (const m of code.matchAll(/['"`](\.{1,2}\/[^'"`\s]+)['"`]/g))
      add(`${from}/${m[1]}`);

  // npm, in a shell or as execFile('npm', ['run', 'x'])
  const npm = [
    ...code.matchAll(/\bnpm ([^\n;&|]+)/g),
    ...code.matchAll(/['"]npm['"],\s*\[([^\]]*)\]/g),
  ].map((m) =>
    m[1]
      .replace(/['",]+/g, ' ')
      .trim()
      .split(/\s+/),
  );
  const names = npm.flatMap(([cmd, ...args]) => {
    if (cmd === 'run') return [args[0]];
    if (cmd === 'test' || cmd === 'start') return [cmd];
    if (/^(ci|install|i)$/.test(cmd) && !args.includes('--ignore-scripts'))
      return ['preinstall', 'install', 'postinstall', 'prepare'];
    return [];
  });
  for (const n of names) if (scripts[n]) filesRun(scripts[n], '', seen);
  if (/\belectron-forge\b/.test(code)) add('forge.config.mts');
  if (/\bvitest\b/.test(code)) add('vitest.config.mts');
  return seen;
}

const filesOf = (job: Job) => {
  const seen = new Set<string>();
  for (const s of job.steps ?? []) {
    if (s.run) filesRun(s.run, '', seen);
    // an action of this repository
    if (s.uses?.startsWith('./'))
      for (const f of ['action.yml', 'action.yaml'])
        if (isFile(path.posix.join(s.uses, f)))
          seen.add(path.posix.join(s.uses, f));
  }
  return [...seen].sort();
};
const uncovered = (files: string[]) => {
  const { denied, ownerOnly } = classifyPaths(files);
  return files.filter((f) => !denied.includes(f) && !ownerOnly.includes(f));
};

describe('files that run beside a secret or a write token', () => {
  const privileged = jobs.filter((j) => j.privileged);

  it.each(privileged.map((j) => [j.name, j.job] as const))(
    '%s runs only files agents may not change, or that only the owner merges',
    (_name, job) => {
      expect(uncovered(filesOf(job))).toEqual([]);
    },
  );

  it('finds the jobs and follows package.json, the forge config and imports', () => {
    const names = privileged.map((j) => j.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'ci.yml windows-release',
        'ci.yml macos-release',
        'agents-weekly.yml issues',
        'agents-weekly.yml telemetry',
        'agents-implement.yml implement',
      ]),
    );
    expect(names).not.toContain('ci.yml macos-build');
    const all = new Set(privileged.flatMap((j) => filesOf(j.job)));
    for (const f of [
      'scripts/fix-node-pty-perms.mjs', // npm ci
      'tools/ci/make-mac.sh',
      'forge.config.mts', // npm run make
      'vite.main.config.mts',
      'tools/forge/packageFilter.mjs',
      'tools/forge/smokeVerdict.mjs', // an import of smoke.mjs
      'tools/windows-sign/sign.cjs',
      'tools/ci/retried.mjs', // an import of weekly.mjs
      'tools/ci/ownTemp.mjs', // the vitest config, from the implementer's npm test
    ])
      expect(all, f).toContain(f);
  });

  it('would say so when a job runs a file on neither list', () => {
    const job = { steps: [{ run: 'npm run reader:build' }] };
    expect(uncovered(filesOf(job))).toEqual(['tools/reader/build.mjs']);
  });
});

it('CODEOWNERS names the same files as DENIED', () => {
  const owned = read('.github/CODEOWNERS')
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split(' ')[0].replace(/^\//, ''));
  // all of .github/ is one line there, and one line covers node_modules at any depth
  const denied = DENIED.map((d) =>
    d.startsWith('.github/')
      ? '.github/'
      : /(^|\/)node_modules(\/|$)/.test(d)
        ? '**/node_modules'
        : d.replace(/\*\*$/, ''),
  );
  expect(owned.sort()).toEqual([...new Set(denied)].sort());
});
