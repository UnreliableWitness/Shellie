/**
 * An in-memory git for the tests of what sits above the git layer (the IPC handlers, bots, brain and dream handlers):
 * starting a real git process costs about 100 ms on the Windows runner, and those tests check wiring (channel,
 * service call, what the person sees and what gets written), not git. Git itself keeps its real-git tests
 * (GitClient, gitAnswers, SetupRunner, reviewGit, dreamGit, the brain's exchange and merge, ...).
 *
 * It answers the subset of commands those callers run: refs, branches, linked worktrees, commits with a snapshot of
 * their files, a status read from the files on disk, counts, ranges and paths, remotes that are other fake
 * repositories. Files live on disk as with real git (a worktree is a real folder with a `.git` file, and the
 * repository's `.git` folder has HEAD, loose refs and `worktrees/<name>`), so code that reads git's files or watches
 * them still works. Not modelled: nested `.gitignore` and `core.excludesFile` (refused), merges with conflicts, renames, hooks, bundles, clones, stashes, patches, binary
 * files (text only), dates other than now. Anything it does not know throws and is recorded in `unknownCommands`:
 * a test that ran one fails (useFakeGit.ts), also when the app swallowed the error.
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  lstatSync,
  renameSync,
} from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { GitClient, GitError } from '../services/GitClient';

type Commit = {
  sha: string;
  parents: string[];
  tree: Map<string, string>;
  subject: string;
  body: string;
  author: string;
  email: string;
  at: number;
};

type Worktree = {
  dir: string;
  /** Its own git folder: the repository's `.git` for the main checkout, `.git/worktrees/<name>` for a linked one. */
  gitDir: string;
  /** A branch name (without refs/heads/), or a detached sha. */
  head: { branch: string } | { sha: string };
  index: Map<string, string>;
};

export type FakeRepo = {
  /** The `.git` folder (a bare repository's own folder). */
  common: string;
  bare: boolean;
  commits: Map<string, Commit>;
  refs: Map<string, string>;
  /** refs/remotes/origin/HEAD -> refs/remotes/origin/main */
  symrefs: Map<string, string>;
  remotes: Map<string, string>;
  config: Map<string, string>;
  /** The main checkout first. */
  worktrees: Worktree[];
  /** HEAD of a bare repository. */
  bareHead: string;
};

/** On: `makeRepo` makes fake repositories (set per test by the harness that uses the fake). */
export const fakeGitMode = { on: false };

/** Every fake repository, by its `.git` folder. */
const repos: FakeRepo[] = [];
/** Commands no handler here knows: a test that ran one fails (`expectNoUnknownGit`). */
export const unknownCommands: string[] = [];

let clock = 0;
let counter = 0;

const slash = (p: string) => p.replaceAll('\\', '/');
const real = (p: string) => {
  try {
    return realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};
const inside = (dir: string, p: string) => {
  const rel = path.relative(dir, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

class Unknown extends Error {}

const fail = (args: string[], stderr: string, code = 128): never => {
  throw new GitError(args, stderr, code);
};

function newSha(seed: string): string {
  counter += 1;
  return createHash('sha1').update(`${seed}\0${counter}`).digest('hex');
}

/**
 * Writes a file of the git folder as git does, through a lock file renamed into place: a new inode each time, so the
 * kept git answers (gitAnswers.ts), which stamp these files, see every change.
 */
function writeGitFile(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.lock`, text);
  renameSync(`${file}.lock`, file);
}

function writeRefFile(repo: FakeRepo, ref: string, sha: string | null) {
  const file = path.join(repo.common, ref);
  if (sha === null) rmSync(file, { force: true });
  else writeGitFile(file, `${sha}\n`);
}

/** The repository's settings and remotes as git's `config` file, so what reads or stamps it sees them. */
function writeConfig(repo: FakeRepo) {
  const sections = new Map<string, string[]>([['core', []]]);
  const put = (section: string, key: string, value: string) => {
    if (!sections.has(section)) sections.set(section, []);
    sections.get(section)!.push(`\t${key} = ${value}`);
  };
  for (const [k, v] of repo.config) {
    const first = k.indexOf('.');
    const last = k.lastIndexOf('.');
    put(
      first === last
        ? k.slice(0, first)
        : `${k.slice(0, first)} "${k.slice(first + 1, last)}"`,
      k.slice(last + 1),
      v,
    );
  }
  for (const [name, url] of repo.remotes) put(`remote "${name}"`, 'url', url);
  writeGitFile(
    path.join(repo.common, 'config'),
    [...sections]
      .map(([name, lines]) => [`[${name}]`, ...lines].join('\n'))
      .join('\n') + '\n',
  );
}

function setConfig(repo: FakeRepo, key: string, value: string) {
  repo.config.set(key, value);
  writeConfig(repo);
}

function setRef(repo: FakeRepo, ref: string, sha: string | null) {
  if (sha === null) repo.refs.delete(ref);
  else repo.refs.set(ref, sha);
  writeRefFile(repo, ref, sha);
}

function writeHead(w: Worktree) {
  writeGitFile(
    path.join(w.gitDir, 'HEAD'),
    'branch' in w.head
      ? `ref: refs/heads/${w.head.branch}\n`
      : `${w.head.sha}\n`,
  );
}

function newRepo(common: string, bare: boolean): FakeRepo {
  mkdirSync(path.join(common, 'refs', 'heads'), { recursive: true });
  mkdirSync(path.join(common, 'info'), { recursive: true });
  writeFileSync(path.join(common, 'config'), '[core]\n');
  const repo: FakeRepo = {
    common,
    bare,
    commits: new Map(),
    refs: new Map(),
    symrefs: new Map(),
    remotes: new Map(),
    config: new Map(),
    worktrees: [],
    bareHead: 'main',
  };
  repos.push(repo);
  return repo;
}

/** A fake repository in `dir` on `main` (made if missing), with no commit yet. */
export function fakeInit(
  dir: string,
  opts: { bare?: boolean; branch?: string } = {},
): FakeRepo {
  mkdirSync(dir, { recursive: true });
  const at = real(dir);
  const bare = opts.bare ?? false;
  const repo = newRepo(bare ? at : path.join(at, '.git'), bare);
  repo.bareHead = opts.branch ?? 'main';
  if (bare)
    writeFileSync(path.join(at, 'HEAD'), `ref: refs/heads/${repo.bareHead}\n`);
  else {
    const w: Worktree = {
      dir: at,
      gitDir: repo.common,
      head: { branch: opts.branch ?? 'main' },
      index: new Map(),
    };
    repo.worktrees.push(w);
    writeHead(w);
  }
  return repo;
}

/** Whether the worktree's `.git` is there and leads to its git folder (a test may break it). */
function linked(wt: Worktree): boolean {
  const dotGit = path.join(wt.dir, '.git');
  try {
    if (!lstatSync(dotGit).isFile()) return true;
    const to = /^gitdir: (.*)$/m
      .exec(readFileSync(dotGit, 'utf8'))?.[1]
      ?.trim();
    return !!to && existsSync(to) && real(to) === real(wt.gitDir);
  } catch {
    return false;
  }
}

const blobSha = (text: string) => {
  const b = Buffer.from(text);
  return createHash('sha1')
    .update(`blob ${b.length}\0`)
    .update(b)
    .digest('hex');
};

/** The fake repository and worktree `cwd` is in, or null when it is in none. */
export function fakeAt(
  cwd: string,
): { repo: FakeRepo; wt: Worktree | null } | null {
  const at = real(cwd);
  let best: { repo: FakeRepo; wt: Worktree | null; len: number } | null = null;
  for (const repo of repos) {
    for (const wt of repo.worktrees)
      if (
        inside(wt.dir, at) &&
        (!best || wt.dir.length > best.len) &&
        linked(wt)
      )
        best = { repo, wt, len: wt.dir.length };
    if (inside(repo.common, at) && (!best || repo.common.length > best.len))
      best = {
        repo,
        wt: repo.bare
          ? null
          : (repo.worktrees.find(
              (w) => inside(w.gitDir, at) && w.gitDir !== repo.common,
            ) ??
            repo.worktrees[0] ??
            null),
        len: repo.common.length,
      };
  }
  return best && { repo: best.repo, wt: best.wt };
}

/** Forgets every fake repository (their folders are the test's to remove). */
export function resetFakeGit() {
  for (const r of repos.splice(0))
    endedRoots.push(r.common, ...r.worktrees.map((w) => w.dir));
  unknownCommands.splice(0);
}

/** The folders of every fake repository of the file's ended tests: git never runs there for real. */
const endedRoots: string[] = [];

/** Whether `cwd` is in a fake repository of a test that has ended (and so is no longer a fake one). */
function inEndedFake(cwd: string): boolean {
  const at = real(cwd);
  return !fakeAt(cwd) && endedRoots.some((r) => inside(r, at));
}

// ---------- reading the working tree ----------

function walk(dir: string, rel = '', out: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(path.join(dir, rel), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name === '.git') continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(dir, r, out);
    else if (e.isFile() || e.isSymbolicLink()) out.push(r);
  }
  return out;
}

function globRegex(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      re += '.*';
      i++;
      if (glob[i + 1] === '/') i++;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

function ignoreRules(
  wt: Worktree,
  repo: FakeRepo,
): ((rel: string, dir: boolean) => boolean)[] {
  const excludes = [...repo.config.keys()].find(
    (k) => k.toLowerCase() === 'core.excludesfile',
  );
  if (excludes) throw new Unknown('core.excludesFile');
  if (walk(wt.dir).some((f) => f.endsWith('/.gitignore')))
    throw new Unknown('a .gitignore below the top folder');
  const lines: string[] = [];
  for (const f of [
    path.join(wt.dir, '.gitignore'),
    path.join(repo.common, 'info', 'exclude'),
  ])
    if (existsSync(f)) lines.push(...readFileSync(f, 'utf8').split(/\r?\n/));
  const rules: ((rel: string, dir: boolean) => boolean)[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('!')) throw new Unknown(`.gitignore negation: ${line}`);
    const dirOnly = line.endsWith('/');
    const body = line.replace(/\/$/, '').replace(/^\//, '');
    const anchored = line.replace(/\/$/, '').includes('/');
    const re = globRegex(body);
    rules.push((rel, dir) => {
      if (dirOnly && !dir) return false;
      return anchored ? re.test(rel) : re.test(rel.split('/').pop() ?? rel);
    });
  }
  return rules;
}

function ignored(
  rules: ((rel: string, dir: boolean) => boolean)[],
  rel: string,
): boolean {
  const parts = rel.split('/');
  for (let i = 1; i <= parts.length; i++) {
    const p = parts.slice(0, i).join('/');
    if (rules.some((r) => r(p, i < parts.length))) return true;
  }
  return false;
}

function readWork(wt: Worktree, rel: string): string | null {
  try {
    const p = path.join(wt.dir, rel);
    return lstatSync(p).isFile() ? readFileSync(p, 'utf8') : null;
  } catch {
    return null;
  }
}

// ---------- revisions ----------

function headSha(repo: FakeRepo, wt: Worktree | null): string | null {
  if (!wt) return repo.refs.get(`refs/heads/${repo.bareHead}`) ?? null;
  return 'sha' in wt.head
    ? wt.head.sha
    : (repo.refs.get(`refs/heads/${wt.head.branch}`) ?? null);
}

function resolve(
  repo: FakeRepo,
  wt: Worktree | null,
  rev: string,
): string | null {
  let r = rev.replace(/\^\{commit\}$/, '');
  const m = /^(.*?)((?:\^|~\d*)+)$/.exec(r);
  let steps: string[] = [];
  if (m && m[1]) {
    r = m[1];
    steps = m[2].match(/\^|~\d*/g) ?? [];
  }
  let sha: string | null = null;
  if (r === 'HEAD' || r === '@') sha = headSha(repo, wt);
  else if (/^[0-9a-f]{4,40}$/.test(r)) {
    const found = [...repo.commits.keys()].filter((s) => s.startsWith(r));
    sha = found.length === 1 ? found[0] : null;
  }
  if (!sha) {
    for (const ref of [
      r,
      `refs/${r}`,
      `refs/tags/${r}`,
      `refs/heads/${r}`,
      `refs/remotes/${r}`,
    ]) {
      const sym = repo.symrefs.get(ref);
      const v = repo.refs.get(sym ?? ref);
      if (v) {
        sha = v;
        break;
      }
    }
  }
  for (const s of steps) {
    if (!sha) break;
    const n = s === '^' ? 1 : Number(s.slice(1) || 1);
    for (let i = 0; i < n && sha; i++)
      sha = repo.commits.get(sha)?.parents[0] ?? null;
  }
  return sha && repo.commits.has(sha) ? sha : null;
}

function ancestors(repo: FakeRepo, sha: string | null): Set<string> {
  const seen = new Set<string>();
  const todo = sha ? [sha] : [];
  while (todo.length) {
    const s = todo.pop()!;
    if (seen.has(s)) continue;
    seen.add(s);
    todo.push(...(repo.commits.get(s)?.parents ?? []));
  }
  return seen;
}

/** The commits of `revs` (rev-list's syntax: `a..b`, `^a`, `--not`, `--remotes`, `--branches`), newest first. */
function revList(
  repo: FakeRepo,
  wt: Worktree | null,
  args: string[],
  all: string[],
): Commit[] {
  const include = new Set<string>();
  const exclude = new Set<string>();
  let not = false;
  const need = (rev: string) =>
    resolve(repo, wt, rev) ?? fail(all, `fatal: bad revision '${rev}'`);
  const add = (sha: string, neg: boolean) =>
    ancestors(repo, sha).forEach((s) => (neg ? exclude : include).add(s));
  for (const a of args) {
    if (a === '--not') not = !not;
    else if (a === '--remotes' || a === '--branches' || a === '--all') {
      if (a === '--all')
        for (const w of repo.worktrees) {
          const h = headSha(repo, w);
          if (h) add(h, not);
        }
      const prefix =
        a === '--remotes'
          ? 'refs/remotes/'
          : a === '--branches'
            ? 'refs/heads/'
            : 'refs/';
      for (const [ref, sha] of repo.refs)
        if (ref.startsWith(prefix)) add(sha, not);
    } else if (a.includes('...')) {
      const [x, y] = a.split('...');
      const ax = ancestors(repo, need(x || 'HEAD'));
      const ay = ancestors(repo, need(y || 'HEAD'));
      for (const s of new Set([...ax, ...ay]))
        (ax.has(s) && ay.has(s) ? exclude : include).add(s);
    } else if (a.includes('..')) {
      const [x, y] = a.split('..');
      add(need(x || 'HEAD'), !not);
      add(need(y || 'HEAD'), not);
    } else if (a.startsWith('^')) add(need(a.slice(1)), !not);
    else if (a.startsWith('-')) throw new Unknown(`rev-list option ${a}`);
    else add(need(a), not);
  }
  return [...include]
    .filter((s) => !exclude.has(s))
    .map((s) => repo.commits.get(s)!)
    .sort((a, b) => b.at - a.at);
}

/** Whether a commit changed one of `paths` against its first parent (all commits when there are none). */
const touching = (repo: FakeRepo, paths: string[]) => (k: Commit) => {
  if (!paths.length) return true;
  const before = k.parents.length
    ? repo.commits.get(k.parents[0])!.tree
    : new Map<string, string>();
  return changed(before, k.tree).some((f) =>
    paths.some((p) => f === p || f.startsWith(`${p.replace(/\/$/, '')}/`)),
  );
};

// ---------- diffs ----------

/** Lines added and removed between two texts (a longest common subsequence of lines). */
function lineDiff(
  a: string | undefined,
  b: string | undefined,
): { add: number; del: number } {
  const x = a ? a.split('\n') : [];
  const y = b ? b.split('\n') : [];
  if (a?.endsWith('\n')) x.pop();
  if (b?.endsWith('\n')) y.pop();
  const dp: number[][] = Array.from({ length: x.length + 1 }, () =>
    Array.from({ length: y.length + 1 }, () => 0),
  );
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      dp[i][j] =
        x[i] === y[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const same = dp[0][0];
  return { add: y.length - same, del: x.length - same };
}

function changed(a: Map<string, string>, b: Map<string, string>): string[] {
  const names = new Set([...a.keys(), ...b.keys()]);
  return [...names].filter((n) => a.get(n) !== b.get(n)).sort();
}

function shortstat(a: Map<string, string>, b: Map<string, string>): string {
  const files = changed(a, b);
  if (!files.length) return '';
  let add = 0;
  let del = 0;
  for (const f of files) {
    const d = lineDiff(a.get(f), b.get(f));
    add += d.add;
    del += d.del;
  }
  const s = (n: number, one: string, many: string) =>
    `${n} ${n === 1 ? one : many}`;
  return (
    ` ${s(files.length, 'file changed', 'files changed')}` +
    (add ? `, ${s(add, 'insertion(+)', 'insertions(+)')}` : '') +
    (del ? `, ${s(del, 'deletion(-)', 'deletions(-)')}` : '') +
    '\n'
  );
}

/** The two trees a `diff` range compares. */
function rangeTrees(
  repo: FakeRepo,
  wt: Worktree | null,
  range: string,
  all: string[],
) {
  const tree = (rev: string) =>
    repo.commits.get(
      resolve(repo, wt, rev) ?? fail(all, `fatal: bad revision '${rev}'`),
    )!.tree;
  if (range.includes('...')) throw new Unknown(`diff ${range}`);
  const [x, y] = range.split('..');
  return { a: tree(x || 'HEAD'), b: tree(y || 'HEAD') };
}

function workTree(
  wt: Worktree,
  repo: FakeRepo,
  tracked: Map<string, string>,
): Map<string, string> {
  const rules = ignoreRules(wt, repo);
  const out = new Map<string, string>();
  for (const rel of walk(wt.dir)) {
    if (!tracked.has(rel) && ignored(rules, rel)) continue;
    const text = readWork(wt, rel);
    if (text !== null) out.set(rel, text);
  }
  return out;
}

// ---------- the commands ----------

type Ctx = {
  cwd: string;
  repo: FakeRepo;
  wt: Worktree | null;
  args: string[];
  input?: string;
  /** `-c name=value` settings of this command. */
  cfg: Map<string, string>;
};

const setting = (c: Ctx, key: string) =>
  c.cfg.get(key) ?? c.repo.config.get(key);

function needWt(c: Ctx): Worktree {
  return (
    c.wt ?? fail(c.args, 'fatal: this operation must be run in a work tree')
  );
}

function commitOf(c: Ctx, rev: string): Commit | null {
  const sha = resolve(c.repo, c.wt, rev);
  return sha ? c.repo.commits.get(sha)! : null;
}

function makeCommit(
  c: Ctx,
  tree: Map<string, string>,
  message: string,
  parents: string[],
): Commit {
  // now, as git takes it (callers ask with --since), and always after the commit before
  clock = Math.max(Date.now(), clock + 1000);
  const [subject, ...rest] = message.split('\n');
  const commit: Commit = {
    sha: newSha(`${message}\0${[...tree].join('\0')}\0${parents.join(',')}`),
    parents,
    tree: new Map(tree),
    subject,
    body: rest.join('\n').trim(),
    author: setting(c, 'user.name') ?? 'Shellie tests',
    email: setting(c, 'user.email') ?? 'tests@shellie.local',
    at: clock,
  };
  c.repo.commits.set(commit.sha, commit);
  return commit;
}

function moveHead(c: Ctx, wt: Worktree, sha: string) {
  if ('branch' in wt.head) setRef(c.repo, `refs/heads/${wt.head.branch}`, sha);
  else {
    wt.head = { sha };
    writeHead(wt);
  }
}

function checkoutFiles(
  wt: Worktree,
  from: Map<string, string> | null,
  to: Map<string, string>,
) {
  for (const f of from ? changed(from, to) : [...to.keys()]) {
    const p = path.join(wt.dir, f);
    const v = to.get(f);
    if (v === undefined) rmSync(p, { force: true });
    else {
      mkdirSync(path.dirname(p), { recursive: true });
      writeFileSync(p, v);
    }
  }
  wt.index = new Map(to);
}

function branchOf(wt: Worktree): string | null {
  return 'branch' in wt.head ? wt.head.branch : null;
}

function upstreamOf(repo: FakeRepo, branch: string): string | null {
  const remote = repo.config.get(`branch.${branch}.remote`);
  const merge = repo.config.get(`branch.${branch}.merge`);
  return remote && merge
    ? `${remote}/${merge.replace(/^refs\/heads\//, '')}`
    : null;
}

function remoteRepo(c: Ctx, remote: string): FakeRepo {
  const url = c.repo.remotes.get(remote) ?? remote;
  const at = real(url);
  return (
    repos.find(
      (r) => r.common === at || (!r.bare && r.worktrees[0]?.dir === at),
    ) ??
    fail(c.args, `fatal: '${remote}' does not appear to be a git repository`)
  );
}

function copyCommits(from: FakeRepo, to: FakeRepo, sha: string) {
  for (const s of ancestors(from, sha))
    if (!to.commits.has(s)) to.commits.set(s, from.commits.get(s)!);
}

function status(
  c: Ctx,
  branchLine: boolean,
  o: { z?: boolean; all?: boolean; specs?: string[] } = {},
): string {
  const wt = needWt(c);
  const wanted = (f: string) =>
    !o.specs?.length || o.specs.some((sp) => specMatches(f, sp));
  const head = commitOf(c, 'HEAD');
  const headTree = head?.tree ?? new Map<string, string>();
  const work = workTree(wt, c.repo, wt.index);
  const lines: string[] = [];
  if (branchLine) {
    const b = branchOf(wt);
    if (!b) lines.push('## HEAD (no branch)');
    else if (!head) lines.push(`## No commits yet on ${b}`);
    else {
      const up = upstreamOf(c.repo, b);
      const upSha = up ? resolve(c.repo, wt, `refs/remotes/${up}`) : null;
      if (up && upSha) {
        const ahead = revList(c.repo, wt, [`${upSha}..HEAD`], c.args).length;
        const behind = revList(c.repo, wt, [`HEAD..${upSha}`], c.args).length;
        const t = [ahead && `ahead ${ahead}`, behind && `behind ${behind}`]
          .filter(Boolean)
          .join(', ');
        lines.push(`## ${b}...${up}${t ? ` [${t}]` : ''}`);
      } else lines.push(`## ${b}`);
    }
  }
  const names = new Set([...headTree.keys(), ...wt.index.keys()]);
  for (const n of [...names].sort()) {
    const h = headTree.get(n);
    const i = wt.index.get(n);
    const w = work.get(n);
    const x =
      h === i ? ' ' : h === undefined ? 'A' : i === undefined ? 'D' : 'M';
    const y =
      i === undefined ? ' ' : w === undefined ? 'D' : w === i ? ' ' : 'M';
    if ((x !== ' ' || y !== ' ') && wanted(n)) lines.push(`${x}${y} ${n}`);
  }
  const untracked = new Set<string>();
  const trackedDirs = new Set<string>();
  for (const n of names) {
    const parts = n.split('/');
    for (let k = 1; k < parts.length; k++)
      trackedDirs.add(parts.slice(0, k).join('/'));
  }
  for (const n of work.keys()) {
    if (names.has(n) || !wanted(n)) continue;
    const parts = n.split('/');
    let shown = n;
    for (let k = 1; k < parts.length && !o.all; k++) {
      const d = parts.slice(0, k).join('/');
      if (!trackedDirs.has(d)) {
        shown = `${d}/`;
        break;
      }
    }
    untracked.add(shown);
  }
  for (const u of [...untracked].sort()) lines.push(`?? ${u}`);
  const end = o.z ? '\0' : '\n';
  return lines.map((l) => l + end).join('');
}

function format(fmt: string, k: Commit): string {
  return fmt
    .replace(/%w\([^)]*\)/g, '')
    .replace(/%x([0-9a-f]{2})/g, (_, h: string) =>
      String.fromCharCode(parseInt(h, 16)),
    )
    .replace(/%(H|h|s|b|n|an|ae|aI|ct|P|B)/g, (_, f: string) => {
      switch (f) {
        case 'H':
          return k.sha;
        case 'h':
          return k.sha.slice(0, 7);
        case 's':
          return k.subject;
        case 'b':
          return k.body ? `${k.body}\n` : '';
        case 'B':
          return `${k.subject}\n${k.body ? `\n${k.body}\n` : ''}`;
        case 'n':
          return '\n';
        case 'an':
          return k.author;
        case 'ae':
          return k.email;
        case 'aI':
          return new Date(k.at).toISOString();
        case 'ct':
          return String(Math.floor(k.at / 1000));
        case 'P':
          return k.parents.join(' ');
        default:
          return '';
      }
    });
}

/** Whether a path matches a pathspec: a folder or file, or a glob whose `*` crosses folders; `:(literal)` and `:(icase)`. */
function specMatches(file: string, spec: string): boolean {
  const m = /^:\(([^)]*)\)(.*)$/.exec(spec);
  const magic = new Set(m ? m[1].split(',') : []);
  const body = m ? m[2] : spec;
  if ([...magic].some((x) => x !== 'literal' && x !== 'icase'))
    throw new Unknown(`pathspec ${spec}`);
  if (spec.startsWith(':') && !m) throw new Unknown(`pathspec ${spec}`);
  const f = magic.has('icase') ? file.toLowerCase() : file;
  const b = magic.has('icase') ? body.toLowerCase() : body;
  if (b === '.' || b === '') return true;
  if (f === b || f.startsWith(`${b.replace(/\/$/, '')}/`)) return true;
  if (magic.has('literal') || !/[*?[]/.test(b)) return false;
  const re = new RegExp(
    `^${b
      .replace(/[.+^${}()|\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.')}$`,
  );
  return re.test(f);
}

/** A pathspec without its `:(literal)` magic; any other magic is not known. */
function literal(spec: string): string {
  if (spec.startsWith(':(literal)')) return spec.slice(10);
  if (spec.startsWith(':')) throw new Unknown(`pathspec ${spec}`);
  return spec;
}

function positional(args: string[]): string[] {
  return args.filter((a) => !a.startsWith('-'));
}

function run(c: Ctx): string {
  const cmd = c.args[0];
  let rest = c.args.slice(1);
  const { repo } = c;
  switch (cmd) {
    case 'rev-parse': {
      const opts = rest.filter((a) => a.startsWith('-'));
      const revs = positional(rest);
      if (opts.includes('--show-toplevel')) return `${slash(needWt(c).dir)}\n`;
      if (opts.includes('--git-common-dir')) return `${slash(repo.common)}\n`;
      if (opts.includes('--absolute-git-dir') || opts.includes('--git-dir'))
        return `${slash(c.wt?.gitDir ?? repo.common)}\n`;
      if (opts.includes('--is-inside-work-tree'))
        return c.wt ? 'true\n' : 'false\n';
      if (opts.includes('--abbrev-ref') && revs[0] === 'HEAD')
        return `${(c.wt && branchOf(c.wt)) ?? 'HEAD'}\n`;
      const known = new Set(['--verify', '--quiet', '-q']);
      if (opts.some((o) => !known.has(o)) || revs.length !== 1)
        throw new Unknown('rev-parse form');
      if (revs[0].includes(':')) {
        const [rev, file] = revs[0].split(':');
        const k = commitOf(c, rev || 'HEAD');
        if (!k?.tree.has(file)) return fail(c.args, '', 1);
        return `${blobSha(k.tree.get(file)!)}\n`;
      }
      const sha = resolve(repo, c.wt, revs[0]);
      if (!sha)
        return fail(
          c.args,
          opts.includes('--quiet') || opts.includes('-q')
            ? ''
            : 'fatal: Needed a single revision',
          opts.includes('--verify') ? 1 : 128,
        );
      return `${sha}\n`;
    }
    case 'symbolic-ref': {
      const name = positional(rest)[0];
      if (name === 'HEAD') {
        const b = c.wt && branchOf(c.wt);
        if (!b) return fail(c.args, 'fatal: ref HEAD is not a symbolic ref');
        return rest.includes('--short') ? `${b}\n` : `refs/heads/${b}\n`;
      }
      const to = repo.symrefs.get(name);
      if (!to || !repo.refs.has(to))
        return fail(c.args, `fatal: ref ${name} is not a symbolic ref`);
      return rest.includes('--short')
        ? `${to.replace(/^refs\/(remotes|heads)\//, '')}\n`
        : `${to}\n`;
    }
    case 'check-ref-format': {
      const ref = positional(rest)[0] ?? '';
      const bad =
        // eslint-disable-next-line no-control-regex -- git refuses control characters in a ref
        /(^|\/)\.|\.\.|[\x00-\x20~^:?*[\\\x7f]|\/\/|\/$|\.lock(\/|$)|@\{|^@$|\.$/.test(
          ref,
        ) || !ref.includes('/');
      return bad ? fail(c.args, '', 1) : '';
    }
    case 'update-index':
      if (rest.includes('--refresh')) return '';
      throw new Unknown('update-index form');
    case 'worktree':
      return worktreeCmd(c, rest);
    case 'ls-files': {
      const wt = needWt(c);
      const flags = new Set<string>();
      const dd = rest.indexOf('--');
      for (const a of dd >= 0 ? rest.slice(0, dd) : rest) {
        if (/^-[a-z]+$/.test(a))
          for (const ch of a.slice(1)) flags.add(`-${ch}`);
        else if (
          [
            '--others',
            '--cached',
            '--exclude-standard',
            '--error-unmatch',
          ].includes(a)
        )
          flags.add(a);
        else if (!a.startsWith('-')) continue;
        else throw new Unknown(`ls-files option ${a}`);
      }
      const known = new Set([
        '-z',
        '-c',
        '-o',
        '--others',
        '--cached',
        '--exclude-standard',
        '--error-unmatch',
      ]);
      if ([...flags].some((f) => !known.has(f)))
        throw new Unknown('ls-files option');
      const others = flags.has('-o') || flags.has('--others');
      const cached = flags.has('-c') || flags.has('--cached') || !others;
      const sep = flags.has('-z') ? '\0' : '\n';
      const specs = dd >= 0 ? rest.slice(dd + 1) : positional(rest);
      const found = new Set<string>();
      if (cached) for (const f of wt.index.keys()) found.add(f);
      if (others) {
        const rules = flags.has('--exclude-standard')
          ? ignoreRules(wt, repo)
          : [];
        for (const f of walk(wt.dir))
          if (!wt.index.has(f) && !ignored(rules, f)) found.add(f);
      }
      for (const sp of flags.has('--error-unmatch') ? specs : [])
        if (![...found].some((f) => specMatches(f, sp)))
          return fail(
            c.args,
            `error: pathspec '${sp}' did not match any file(s) known to git`,
            1,
          );
      return [...found]
        .filter((f) => !specs.length || specs.some((sp) => specMatches(f, sp)))
        .sort()
        .map((f) => f + sep)
        .join('');
    }
    case 'merge-base': {
      if (rest[0] === '--is-ancestor') {
        const [a, b] = rest
          .slice(1)
          .map(
            (r) =>
              resolve(repo, c.wt, r) ??
              fail(c.args, `fatal: Not a valid object name ${r}`),
          );
        return ancestors(repo, b).has(a) ? '' : fail(c.args, '', 1);
      }
      const [a, b] = positional(rest).map(
        (r) =>
          resolve(repo, c.wt, r) ??
          fail(c.args, `fatal: Not a valid object name ${r}`),
      );
      const ofB = ancestors(repo, b);
      const common = [...ancestors(repo, a)]
        .filter((s) => ofB.has(s))
        .map((s) => repo.commits.get(s)!);
      if (!common.length) return fail(c.args, '', 1);
      return `${common.sort((x, y) => y.at - x.at)[0].sha}\n`;
    }
    case 'rev-list': {
      const dd = rest.indexOf('--');
      const paths = dd >= 0 ? rest.slice(dd + 1).map(literal) : [];
      let max = Infinity;
      let count = false;
      const revs: string[] = [];
      for (const a of dd >= 0 ? rest.slice(0, dd) : rest) {
        if (a === '--count') count = true;
        else if (a === '--full-history') continue;
        else if (/^-\d+$/.test(a)) max = Number(a.slice(1));
        else if (a.startsWith('--max-count=')) max = Number(a.slice(12));
        else revs.push(a);
      }
      const list = revList(repo, c.wt, revs, c.args)
        .filter(touching(repo, paths))
        .slice(0, max);
      return count
        ? `${list.length}\n`
        : list.map((k) => `${k.sha}\n`).join('');
    }
    case 'log':
    case 'show': {
      const show = cmd === 'show';
      if (show && rest.length === 1 && rest[0].includes(':')) {
        const [rev, file] = rest[0].split(/:(.*)/s);
        const k =
          commitOf(c, rev || 'HEAD') ??
          fail(c.args, `fatal: invalid object name '${rev}'.`);
        const text = k.tree.get(file);
        return (
          text ??
          fail(c.args, `fatal: path '${file}' does not exist in '${rev}'`)
        );
      }
      let max = show ? 1 : Infinity;
      let fmt = show ? null : '%H';
      let sep = '\n';
      let grep: RegExp | null = null;
      let since = -Infinity;
      let names = false;
      let filter: string | null = null;
      let noMerges = false;
      const revs: string[] = [];
      const ldd = rest.indexOf('--');
      const paths = ldd >= 0 ? rest.slice(ldd + 1).map(literal) : [];
      for (const a of ldd >= 0 ? rest.slice(0, ldd) : rest) {
        if (a.startsWith('--max-count=')) max = Number(a.slice(12));
        else if (/^-\d+$/.test(a)) max = Number(a.slice(1));
        else if (a.startsWith('--format=') || a.startsWith('--pretty=format:'))
          fmt = a.replace(/^--format=|^--pretty=format:/, '');
        else if (
          ['--no-color', '-E', '--find-renames', '--no-renames'].includes(a)
        )
          continue;
        else if (a === '--no-merges') noMerges = true;
        else if (a === '-z') sep = '\0';
        else if (a.startsWith('--grep=')) grep = new RegExp(a.slice(7), 'm');
        else if (a.startsWith('--since=')) {
          const v = a.slice(8);
          since = v.startsWith('@') ? Number(v.slice(1)) * 1000 : Date.parse(v);
          if (Number.isNaN(since)) throw new Unknown(`log ${a}`);
        } else if (a === '--name-only') names = true;
        else if (a.startsWith('--diff-filter=')) filter = a.slice(14);
        else if (a === '--all') revs.push('--all');
        else if (
          a.startsWith('-') &&
          a !== '--not' &&
          a !== '--remotes' &&
          a !== '--branches'
        )
          throw new Unknown(`log option ${a}`);
        else revs.push(a);
      }
      if (filter && filter !== 'A')
        throw new Unknown(`log --diff-filter=${filter}`);
      if (show && fmt === null) throw new Unknown('show without a format');
      const filesOf = (k: Commit) => {
        const before = k.parents.length
          ? repo.commits.get(k.parents[0])!.tree
          : new Map<string, string>();
        return changed(before, k.tree).filter(
          (f) =>
            (!filter || !before.has(f)) &&
            (!paths.length ||
              paths.some(
                (p) => f === p || f.startsWith(`${p.replace(/\/$/, '')}/`),
              )),
        );
      };
      const list = (
        show
          ? [
              commitOf(c, revs[0] ?? 'HEAD') ??
                fail(c.args, `fatal: bad revision '${revs[0]}'`),
            ]
          : revList(repo, c.wt, revs.length ? revs : ['HEAD'], c.args)
      )
        .filter((k) => k.at >= since && !(noMerges && k.parents.length > 1))
        .filter((k) => !grep || grep.test(`${k.subject}\n${k.body}`))
        .filter((k) => (!paths.length && !filter) || filesOf(k).length > 0)
        .slice(0, max);
      if (names)
        return list
          .map((k) => {
            const head = format(fmt!, k);
            const files = filesOf(k)
              .map((f) => `${f}\n`)
              .join('');
            return show && head === ''
              ? files
              : `${head}\n${files ? `\n${files}` : ''}`;
          })
          .join('');
      return (
        list.map((k) => format(fmt!, k)).join(sep) +
        (list.length && sep === '\n' ? '\n' : '')
      );
    }
    case 'diff': {
      const opts = rest.filter((a) => a.startsWith('-') && a !== '--');
      const dd = rest.indexOf('--');
      const revs = positional(dd >= 0 ? rest.slice(0, dd) : rest);
      const specs = dd >= 0 ? rest.slice(dd + 1) : [];
      const known = new Set([
        '--no-color',
        '--no-ext-diff',
        '-z',
        '-M',
        '--name-status',
        '--numstat',
        '--shortstat',
        '--name-only',
        '--raw',
        '--no-abbrev',
        '--cached',
        '--quiet',
        '--exit-code',
        '--no-renames',
      ]);
      if (opts.some((o) => !known.has(o)) || revs.length > 2)
        throw new Unknown('diff form');
      let a: Map<string, string>;
      let b: Map<string, string>;
      if (revs.length === 1 && revs[0].includes('..'))
        ({ a, b } = rangeTrees(repo, c.wt, revs[0], c.args));
      else if (revs.length === 2)
        ({ a, b } = rangeTrees(repo, c.wt, `${revs[0]}..${revs[1]}`, c.args));
      else {
        const wt = needWt(c);
        const cached = opts.includes('--cached');
        const tree = (rev: string) =>
          commitOf(c, rev)?.tree ??
          fail(c.args, `fatal: bad revision '${rev}'`);
        a = revs.length
          ? tree(revs[0])
          : cached
            ? (commitOf(c, 'HEAD')?.tree ?? new Map())
            : new Map(wt.index);
        if (cached) b = new Map(wt.index);
        else {
          const work = workTree(wt, repo, wt.index);
          b = new Map([...work].filter(([f]) => wt.index.has(f)));
        }
      }
      const pick = (m: Map<string, string>) =>
        specs.length
          ? new Map(
              [...m].filter(([f]) => specs.some((sp) => specMatches(f, sp))),
            )
          : m;
      a = pick(a);
      b = pick(b);
      const z = opts.includes('-z');
      const files = changed(a, b);
      if (opts.includes('--quiet') || opts.includes('--exit-code'))
        return files.length ? fail(c.args, '', 1) : '';
      if (opts.includes('--shortstat')) return shortstat(a, b);
      if (opts.includes('--name-only'))
        return files.map((n) => n + (z ? '\0' : '\n')).join('');
      if (opts.includes('--name-status'))
        return files
          .map((n) => {
            const st = a.has(n) ? (b.has(n) ? 'M' : 'D') : 'A';
            return z ? `${st}\0${n}\0` : `${st}\t${n}\n`;
          })
          .join('');
      const numstat = () =>
        files
          .map((n) => {
            const d = lineDiff(a.get(n), b.get(n));
            return `${d.add}\t${d.del}\t${n}${z ? '\0' : '\n'}`;
          })
          .join('');
      if (opts.includes('--raw')) {
        // The one form Changes asks: blob names are only known on the committed side.
        if (!z || !opts.includes('--numstat') || !opts.includes('--no-abbrev'))
          throw new Unknown('raw form');
        const none = '0'.repeat(40);
        const sha = (t?: string) => (t === undefined ? none : blobSha(t));
        return (
          files
            .map((n) => {
              const st = a.has(n) ? (b.has(n) ? 'M' : 'D') : 'A';
              const to = revs.length === 1 && !revs[0].includes('..');
              return `:100644 100644 ${sha(a.get(n))} ${to ? none : sha(b.get(n))} ${st}\0${n}\0`;
            })
            .join('') + numstat()
        );
      }
      if (opts.includes('--numstat')) return numstat();
      throw new Unknown('diff output');
    }
    case 'status': {
      const dd = rest.indexOf('--');
      const opts = dd >= 0 ? rest.slice(0, dd) : rest;
      const known = [
        '--porcelain',
        '--porcelain=v1',
        '--branch',
        '-b',
        '-z',
        '--untracked-files=all',
        '-uall',
        '--untracked-files=normal',
        '--no-renames',
      ];
      if (opts.some((a) => !known.includes(a)))
        throw new Unknown('status option');
      return status(c, opts.includes('--branch') || opts.includes('-b'), {
        z: opts.includes('-z'),
        all: opts.includes('--untracked-files=all') || opts.includes('-uall'),
        specs: dd >= 0 ? rest.slice(dd + 1) : [],
      });
    }
    case 'branch': {
      if (rest[0] === '--show-current')
        return `${(c.wt && branchOf(c.wt)) ?? ''}\n`;
      if (rest.length && rest.length <= 2 && !rest[0].startsWith('-')) {
        const [name, start = 'HEAD'] = rest;
        if (repo.refs.has(`refs/heads/${name}`))
          return fail(c.args, `fatal: a branch named '${name}' already exists`);
        setRef(
          repo,
          `refs/heads/${name}`,
          resolve(repo, c.wt, start) ??
            fail(c.args, `fatal: not a valid object name: '${start}'`),
        );
        return '';
      }
      if (rest[0] === '--list') {
        const cur = c.wt && branchOf(c.wt);
        return [...repo.refs.keys()]
          .filter((r) => r.startsWith('refs/heads/'))
          .map((r) => r.slice(11))
          .filter(
            (b) =>
              rest.length < 2 ||
              rest.slice(1).some((p) => globRegex(p).test(b)),
          )
          .sort()
          .map((b) => `${b === cur ? '*' : ' '} ${b}\n`)
          .join('');
      }
      if (rest[0] === '-D' || rest[0] === '-d') {
        const name = rest[1];
        if (!repo.refs.has(`refs/heads/${name}`))
          return fail(c.args, `error: branch '${name}' not found.`, 1);
        if (repo.worktrees.some((w) => branchOf(w) === name))
          return fail(
            c.args,
            `error: Cannot delete branch '${name}' checked out at '${repo.worktrees.find((w) => branchOf(w) === name)!.dir}'`,
            1,
          );
        setRef(repo, `refs/heads/${name}`, null);
        return '';
      }
      throw new Unknown('branch form');
    }
    case 'remote': {
      if (!rest.length)
        return [...repo.remotes.keys()].map((r) => `${r}\n`).join('');
      if (rest[0] === 'get-url') {
        const url = repo.remotes.get(rest[1]);
        return url
          ? `${url}\n`
          : fail(c.args, `error: No such remote '${rest[1]}'`, 2);
      }
      if (rest[0] === 'add') {
        repo.remotes.set(rest[1], rest[2]);
        writeConfig(repo);
        return '';
      }
      throw new Unknown('remote form');
    }
    case 'config': {
      const p = rest.filter(
        (a) => !['--local', '--get', '--bool', '--int'].includes(a),
      );
      if (p.length === 1) {
        const v = setting(c, p[0]);
        return v === undefined ? fail(c.args, '', 1) : `${v}\n`;
      }
      if (p.length === 2 && !p[0].startsWith('-')) {
        setConfig(repo, p[0], p[1]);
        return '';
      }
      throw new Unknown('config form');
    }
    case 'add': {
      const wt = needWt(c);
      const files = rest
        .filter(
          (a) => !['--', '-A', '--all', '-f', '--force', '-q'].includes(a),
        )
        .map(literal);
      const work = workTree(wt, repo, wt.index);
      // `-A` with paths: those paths only (what is gone is taken out of the index either way)
      const all = files.length === 0 || files.includes('.');
      const names = new Set([...work.keys(), ...wt.index.keys()]);
      for (const n of names) {
        if (
          !all &&
          !files.some(
            (f) => n === f || n.startsWith(`${f.replace(/\/$/, '')}/`),
          )
        )
          continue;
        const v = work.get(n);
        if (v === undefined) wt.index.delete(n);
        else wt.index.set(n, v);
      }
      for (const f of files)
        if (
          f !== '.' &&
          !names.has(f) &&
          ![...names].some((n) => n.startsWith(`${f}/`)) &&
          !existsSync(path.join(wt.dir, f))
        )
          return fail(c.args, `fatal: pathspec '${f}' did not match any files`);
      return '';
    }
    case 'commit': {
      const wt = needWt(c);
      rest = rest.flatMap((a) =>
        /^-[a-zA-Z]{2,}$/.test(a)
          ? Array.from(a.slice(1), (ch) => `-${ch}`)
          : [a],
      );
      const mi = rest.findIndex((a) => a === '-m');
      if (mi < 0) throw new Unknown('commit without -m');
      if (rest.includes('-a') || rest.includes('--all')) {
        const work = workTree(wt, repo, wt.index);
        for (const n of Array.from(wt.index.keys())) {
          const v = work.get(n);
          if (v === undefined) wt.index.delete(n);
          else wt.index.set(n, v);
        }
      }
      const head = headSha(repo, wt);
      const parentTree = head
        ? repo.commits.get(head)!.tree
        : new Map<string, string>();
      const dd = rest.indexOf('--');
      if (dd >= 0) {
        // `commit -- <paths>`: those paths as they are in the folder, nothing else that is staged
        const only = rest.slice(dd + 1).map(literal);
        const work = workTree(wt, repo, wt.index);
        const tree = new Map(parentTree);
        for (const n of new Set([
          ...parentTree.keys(),
          ...wt.index.keys(),
          ...work.keys(),
        ])) {
          if (
            !only.some(
              (o) => n === o || n.startsWith(`${o.replace(/\/$/, '')}/`),
            )
          )
            continue;
          if (!wt.index.has(n) && !parentTree.has(n)) continue;
          const v = work.get(n);
          if (v === undefined || !wt.index.has(n)) {
            tree.delete(n);
            wt.index.delete(n);
          } else {
            tree.set(n, v);
            wt.index.set(n, v);
          }
        }
        if (
          !rest.includes('--allow-empty') &&
          !changed(parentTree, tree).length
        )
          return fail(c.args, 'nothing to commit', 1);
        const k = makeCommit(c, tree, rest[mi + 1], head ? [head] : []);
        moveHead(c, wt, k.sha);
        return '';
      }
      if (
        !rest.includes('--allow-empty') &&
        !changed(parentTree, wt.index).length
      )
        return fail(c.args, 'nothing to commit, working tree clean', 1);
      const k = makeCommit(c, wt.index, rest[mi + 1], head ? [head] : []);
      moveHead(c, wt, k.sha);
      return '';
    }
    case 'init': {
      const bare = rest.includes('--bare');
      const bi = rest.indexOf('-b');
      const name = positional(rest.filter((_, i) => i !== bi + 1 || bi < 0))[0];
      const dir = name ? path.resolve(c.cwd, name) : c.cwd;
      const made = fakeInit(dir, {
        bare,
        branch: bi >= 0 ? rest[bi + 1] : 'main',
      });
      if (bare) made.bareHead = bi >= 0 ? rest[bi + 1] : 'main';
      return '';
    }
    case 'push': {
      const pushOptions = [
        '-u',
        '--set-upstream',
        '-q',
        '--quiet',
        '--progress',
        '--force',
        '-f',
        '--force-with-lease',
      ];
      const odd = rest.find(
        (a) => a.startsWith('-') && !pushOptions.includes(a),
      );
      if (odd) throw new Unknown(`push option ${odd}`);
      const p = positional(rest);
      const [remote, spec] = p;
      if (!remote || !spec) throw new Unknown('push form');
      const [src, dst] = spec.includes(':') ? spec.split(':') : [spec, spec];
      const sha =
        resolve(repo, c.wt, src) ??
        fail(c.args, `error: src refspec ${src} does not match any`, 1);
      const to = remoteRepo(c, remote);
      const branch = dst.replace(/^refs\/heads\//, '');
      const old = to.refs.get(`refs/heads/${branch}`);
      const force =
        rest.includes('--force') ||
        rest.includes('-f') ||
        rest.includes('--force-with-lease');
      if (old && !force && !ancestors(repo, sha).has(old))
        return fail(
          c.args,
          ` ! [rejected]        ${branch} -> ${branch} (non-fast-forward)`,
          1,
        );
      copyCommits(repo, to, sha);
      setRef(to, `refs/heads/${branch}`, sha);
      if (to.bare && !to.refs.has(`refs/heads/${to.bareHead}`))
        to.bareHead = branch;
      if (repo.remotes.has(remote)) {
        setRef(repo, `refs/remotes/${remote}/${branch}`, sha);
        if (rest.includes('-u') || rest.includes('--set-upstream')) {
          setConfig(repo, `branch.${branch}.remote`, remote);
          setConfig(repo, `branch.${branch}.merge`, `refs/heads/${branch}`);
        }
      }
      return '';
    }
    case 'fetch': {
      const p = positional(rest);
      const remote = p[0] ?? 'origin';
      const from = remoteRepo(c, remote);
      const branches =
        p.length > 1
          ? p.slice(1)
          : [...from.refs.keys()]
              .filter((r) => r.startsWith('refs/heads/'))
              .map((r) => r.slice(11));
      for (const b of branches) {
        const sha = from.refs.get(`refs/heads/${b}`);
        if (!sha) return fail(c.args, `fatal: couldn't find remote ref ${b}`);
        copyCommits(from, repo, sha);
        setRef(repo, `refs/remotes/${remote}/${b}`, sha);
      }
      return '';
    }
    case 'ls-remote': {
      const p = positional(rest);
      const from = remoteRepo(c, p[0]);
      return [...from.refs]
        .filter(
          ([r]) =>
            r.startsWith('refs/heads/') &&
            (p.length < 2 || p.slice(1).includes(r)),
        )
        .map(([r, s]) => `${s}\t${r}\n`)
        .join('');
    }
    case 'reset': {
      const wt = needWt(c);
      const mode =
        rest.find((a) =>
          ['--hard', '--soft', '--mixed', '--keep'].includes(a),
        ) ?? '--mixed';
      if (mode === '--keep') throw new Unknown('reset --keep');
      const rdd = rest.indexOf('--');
      if (rdd >= 0) {
        const tree =
          commitOf(c, positional(rest.slice(0, rdd))[0] ?? 'HEAD')?.tree ??
          new Map<string, string>();
        for (const f of rest.slice(rdd + 1).map(literal))
          for (const n of new Set([...wt.index.keys(), ...tree.keys()])) {
            if (n !== f && !n.startsWith(`${f.replace(/\/$/, '')}/`)) continue;
            const v = tree.get(n);
            if (v === undefined) wt.index.delete(n);
            else wt.index.set(n, v);
          }
        return '';
      }
      const target = positional(rest)[0] ?? 'HEAD';
      const sha =
        resolve(repo, wt, target) ??
        fail(c.args, `fatal: ambiguous argument '${target}'`);
      const from = commitOf(c, 'HEAD')?.tree ?? null;
      moveHead(c, wt, sha);
      const tree = repo.commits.get(sha)!.tree;
      if (mode === '--hard') checkoutFiles(wt, from, tree);
      else if (mode === '--mixed') wt.index = new Map(tree);
      return '';
    }
    case 'check-ignore': {
      const wt = needWt(c);
      const dd = rest.indexOf('--');
      const files = (dd >= 0 ? rest.slice(dd + 1) : positional(rest)).map(
        literal,
      );
      const rules = ignoreRules(wt, repo);
      const hits = files.filter(
        (f) => !wt.index.has(f) && ignored(rules, f.replace(/\/$/, '')),
      );
      if (!hits.length) return fail(c.args, '', 1);
      return rest.includes('-q') ? '' : hits.map((h) => `${h}\n`).join('');
    }
    case 'merge': {
      const wt = needWt(c);
      const mi = rest.indexOf('-m');
      const other = positional(
        rest.filter((_, i) => mi < 0 || i !== mi + 1),
      )[0];
      const theirs =
        resolve(repo, wt, other) ??
        fail(c.args, `merge: ${other} - not something we can merge`);
      const ours = headSha(repo, wt)!;
      if (ancestors(repo, ours).has(theirs)) return 'Already up to date.\n';
      const mine = ancestors(repo, ours);
      const base = [...ancestors(repo, theirs)]
        .filter((x) => mine.has(x))
        .map((x) => repo.commits.get(x)!)
        .sort((x, y) => y.at - x.at)[0];
      if (!rest.includes('--no-ff') && base?.sha === ours) {
        const from = repo.commits.get(ours)!.tree;
        moveHead(c, wt, theirs);
        checkoutFiles(wt, from, repo.commits.get(theirs)!.tree);
        return '';
      }
      const b = base?.tree ?? new Map<string, string>();
      const o = repo.commits.get(ours)!.tree;
      const t = repo.commits.get(theirs)!.tree;
      const tree = new Map(o);
      for (const f of new Set([...o.keys(), ...t.keys()])) {
        if (t.get(f) === b.get(f) || t.get(f) === o.get(f)) continue;
        if (o.get(f) !== b.get(f)) throw new Unknown(`merge conflict in ${f}`);
        const v = t.get(f);
        if (v === undefined) tree.delete(f);
        else tree.set(f, v);
      }
      const k = makeCommit(c, tree, mi >= 0 ? rest[mi + 1] : `Merge ${other}`, [
        ours,
        theirs,
      ]);
      moveHead(c, wt, k.sha);
      checkoutFiles(wt, o, tree);
      return '';
    }
    case 'hash-object': {
      const files = rest.filter((a) => a !== '--');
      if (files.some((f) => f.startsWith('-')))
        throw new Unknown('hash-object form');
      return files
        .map(
          (f) => `${blobSha(readFileSync(path.resolve(c.cwd, f), 'utf8'))}\n`,
        )
        .join('');
    }
    case 'update-ref': {
      if (rest[0] === '-d') {
        setRef(repo, rest[1], null);
        return '';
      }
      const [ref, rev] = positional(rest);
      if (!ref || !rev || rest.length !== 2)
        throw new Unknown('update-ref form');
      setRef(
        repo,
        ref,
        resolve(repo, c.wt, rev) ??
          fail(c.args, `fatal: ${rev}: not a valid SHA1`),
      );
      return '';
    }
    case 'ls-tree': {
      const names = rest.includes('--name-only');
      const nl = rest.includes('-z') ? '\0' : '\n';
      const lsdd = rest.indexOf('--');
      if (
        (lsdd >= 0 ? rest.slice(0, lsdd) : rest).some(
          (a) => a.startsWith('-') && !['--name-only', '-z', '-r'].includes(a),
        )
      )
        throw new Unknown('ls-tree option');
      const tdd = rest.indexOf('--');
      const [rev, ...before] = positional(tdd >= 0 ? rest.slice(0, tdd) : rest);
      const specs = [...before, ...(tdd >= 0 ? rest.slice(tdd + 1) : [])].map(
        literal,
      );
      const k =
        commitOf(c, rev) ??
        fail(c.args, `fatal: Not a valid object name ${rev}`);
      const out = new Map<string, string>();
      const entry = (rel: string, file: boolean, text = '') =>
        names
          ? rel
          : `${file ? '100644 blob' : '040000 tree'} ${file ? blobSha(text) : newSha(rel)}\t${rel}`;
      const level = (dir: string) => {
        for (const [f, text] of k.tree) {
          if (dir && !f.startsWith(`${dir}/`)) continue;
          const tail = dir ? f.slice(dir.length + 1) : f;
          const cut = tail.indexOf('/');
          const rel = dir
            ? `${dir}/${cut < 0 ? tail : tail.slice(0, cut)}`
            : cut < 0
              ? tail
              : tail.slice(0, cut);
          out.set(rel, entry(rel, cut < 0, text));
        }
      };
      if (rest.includes('-r')) {
        for (const [f, text] of k.tree)
          if (!specs.length || specs.some((sp) => specMatches(f, sp)))
            out.set(f, entry(f, true, text));
        return [...out.keys()]
          .sort()
          .map((r) => `${out.get(r)}${nl}`)
          .join('');
      }
      if (!specs.length) level('');
      for (const sp of specs) {
        if (sp.endsWith('/')) level(sp.slice(0, -1));
        else if (k.tree.has(sp)) out.set(sp, entry(sp, true, k.tree.get(sp)));
        else if ([...k.tree.keys()].some((f) => f.startsWith(`${sp}/`)))
          out.set(sp, entry(sp, false));
      }
      return [...out.keys()]
        .sort()
        .map((r) => `${out.get(r)}${nl}`)
        .join('');
    }
    case 'rm': {
      const wt = needWt(c);
      const dd = rest.indexOf('--');
      const files = (dd >= 0 ? rest.slice(dd + 1) : positional(rest)).map(
        literal,
      );
      const known = new Set([
        '-q',
        '--cached',
        '--ignore-unmatch',
        '-f',
        '-r',
        '--',
      ]);
      if (
        rest
          .slice(0, dd < 0 ? rest.length : dd)
          .some((a) => a.startsWith('-') && !known.has(a))
      )
        throw new Unknown('rm option');
      for (const f of files) {
        const hit = [...wt.index.keys()].filter(
          (n) => n === f || n.startsWith(`${f.replace(/\/$/, '')}/`),
        );
        if (!hit.length && !rest.includes('--ignore-unmatch'))
          return fail(c.args, `fatal: pathspec '${f}' did not match any files`);
        for (const n of hit) {
          wt.index.delete(n);
          if (!rest.includes('--cached'))
            rmSync(path.join(wt.dir, n), { force: true });
        }
      }
      return '';
    }
    case '--version':
      return 'git version 2.50.0\n';
    case 'diff-tree': {
      const known = new Set([
        '-r',
        '-z',
        '--no-renames',
        '--no-commit-id',
        '--no-ext-diff',
        '--no-textconv',
        '--numstat',
        '--name-only',
      ]);
      if (
        rest.some((a) => a.startsWith('-') && !known.has(a)) ||
        !(rest.includes('--numstat') || rest.includes('--name-only')) ||
        !rest.includes('--no-commit-id')
      )
        throw new Unknown('diff-tree form');
      const k =
        commitOf(c, positional(rest)[0]) ?? fail(c.args, 'fatal: bad object');
      const before = k.parents.length
        ? repo.commits.get(k.parents[0])!.tree
        : new Map<string, string>();
      const z = rest.includes('-z') ? '\0' : '\n';
      return changed(before, k.tree)
        .map((f) => {
          if (rest.includes('--name-only')) return `${f}${z}`;
          const d = lineDiff(before.get(f), k.tree.get(f));
          return `${d.add}\t${d.del}\t${f}${z}`;
        })
        .join('');
    }
    case 'for-each-ref': {
      const fmt =
        rest.find((a) => a.startsWith('--format='))?.slice(9) ??
        '%(objectname) commit\t%(refname)';
      if (rest.some((a) => a.startsWith('-') && !a.startsWith('--format=')))
        throw new Unknown('for-each-ref option');
      const prefixes = positional(rest);
      return [...repo.refs]
        .filter(
          ([r]) =>
            !prefixes.length ||
            prefixes.some(
              (p) => r === p || r.startsWith(p.endsWith('/') ? p : `${p}/`),
            ),
        )
        .sort(([x], [y]) => (x < y ? -1 : 1))
        .map(([r, sha]) => {
          const out = fmt.replace(
            /%\((objectname|refname)\)/g,
            (_, f: string) => (f === 'objectname' ? sha : r),
          );
          if (/%\(/.test(out)) throw new Unknown(`for-each-ref format ${fmt}`);
          return `${out}\n`;
        })
        .join('');
    }
    case 'stash':
      if (rest[0] === 'list') return '';
      throw new Unknown('stash form');
    case 'cat-file': {
      // Blobs by their id, as its callers ask for them: in and out byte for byte (`latin1`).
      if (rest[0] === '--batch' && rest.length === 1) {
        const texts = new Map<string, string>();
        for (const k of c.repo.commits.values())
          for (const text of k.tree.values()) texts.set(blobSha(text), text);
        return (c.input ?? '')
          .split('\n')
          .filter(Boolean)
          .map((id) => {
            const text = texts.get(id);
            if (text === undefined) return `${id} missing\n`;
            const bytes = Buffer.from(text, 'utf8');
            return `${id} blob ${bytes.length}\n${bytes.toString('latin1')}\n`;
          })
          .join('');
      }
      if (rest[0] !== '-e') throw new Unknown('cat-file form');
      const [rev, file] = rest[1].split(':');
      const k = commitOf(c, rev || 'HEAD');
      if (!k) return fail(c.args, '', 128);
      return file === undefined || k.tree.has(file)
        ? ''
        : fail(c.args, '', 128);
    }
    case 'checkout': {
      const wt = needWt(c);
      const dd = rest.indexOf('--');
      if (dd >= 0) {
        const tree =
          commitOf(c, positional(rest.slice(0, dd))[0] ?? 'HEAD')?.tree ??
          fail(c.args, 'fatal: bad revision');
        for (const f of rest.slice(dd + 1)) {
          const v =
            tree.get(f) ??
            fail(
              c.args,
              `error: pathspec '${f}' did not match any file(s) known to git`,
              1,
            );
          writeFileSync(path.join(wt.dir, f), v);
          wt.index.set(f, v);
        }
        return '';
      }
      const bi = rest.indexOf('-b');
      if (bi >= 0) {
        const name = rest[bi + 1];
        if (repo.refs.has(`refs/heads/${name}`))
          return fail(c.args, `fatal: a branch named '${name}' already exists`);
        const start = rest[bi + 2] ?? 'HEAD';
        const sha =
          resolve(repo, wt, start) ??
          fail(c.args, `fatal: '${start}' is not a commit`);
        const from = commitOf(c, 'HEAD')?.tree ?? null;
        setRef(repo, `refs/heads/${name}`, sha);
        wt.head = { branch: name };
        writeHead(wt);
        checkoutFiles(wt, from, repo.commits.get(sha)!.tree);
        return '';
      }
      const target =
        positional(rest)[0] ?? (rest.includes('--detach') ? 'HEAD' : undefined);
      if (target === undefined) throw new Unknown('checkout form');
      const from = commitOf(c, 'HEAD')?.tree ?? null;
      if (rest.includes('--detach')) {
        wt.head = {
          sha:
            resolve(repo, wt, target) ??
            fail(c.args, `error: pathspec '${target}' did not match`, 1),
        };
      } else if (repo.refs.has(`refs/heads/${target}`)) {
        wt.head = { branch: target };
      } else {
        const sha =
          resolve(repo, wt, target) ??
          fail(c.args, `error: pathspec '${target}' did not match`, 1);
        wt.head = { sha };
      }
      writeHead(wt);
      checkoutFiles(wt, from, commitOf(c, 'HEAD')!.tree);
      return '';
    }
    default:
      throw new Unknown(cmd ?? '(none)');
  }
}

function worktreeCmd(c: Ctx, rest: string[]): string {
  const { repo } = c;
  const [sub, ...a] = rest;
  if (sub === 'prune') {
    repo.worktrees = repo.worktrees.filter((w, i) => {
      if (i === 0 && w.gitDir === repo.common) return true;
      if (existsSync(w.dir)) return true;
      rmSync(w.gitDir, { recursive: true, force: true });
      return false;
    });
    return '';
  }
  if (sub === 'list') {
    return repo.worktrees
      .map((w) => {
        const sha = headSha(repo, w);
        const b = branchOf(w);
        return `worktree ${slash(w.dir)}\nHEAD ${sha ?? '0'.repeat(40)}\n${b ? `branch refs/heads/${b}` : 'detached'}\n`;
      })
      .join('\n');
  }
  if (sub === 'remove') {
    const target = positional(a)[0];
    const at = real(path.resolve(c.cwd, target));
    const i = repo.worktrees.findIndex((w) => w.dir === at);
    if (i <= 0) return fail(c.args, `fatal: '${target}' is not a working tree`);
    const w = repo.worktrees[i];
    if (!a.includes('--force') && status({ ...c, wt: w }, false))
      return fail(
        c.args,
        `fatal: '${target}' contains modified or untracked files, use --force to delete it`,
      );
    try {
      rmSync(w.dir, { recursive: true, force: true });
    } catch (e) {
      // a folder a process holds (Windows): git says so and keeps the worktree registered
      const code = (e as NodeJS.ErrnoException).code;
      return fail(
        c.args,
        `error: failed to delete '${slash(w.dir)}': ${code === 'ENOTEMPTY' ? 'Directory not empty' : 'Permission denied'}`,
      );
    }
    rmSync(w.gitDir, { recursive: true, force: true });
    repo.worktrees.splice(i, 1);
    return '';
  }
  if (sub !== 'add') throw new Unknown(`worktree ${sub}`);
  const bi = a.indexOf('-b');
  const branch = bi >= 0 ? a[bi + 1] : null;
  const pos = positional(a.filter((_, i) => bi < 0 || i !== bi + 1));
  const [target, base] = pos;
  const dir = path.resolve(c.cwd, target);
  if (existsSync(dir) && readdirSync(dir).length)
    return fail(c.args, `fatal: '${target}' already exists`);
  let head: Worktree['head'];
  let sha: string;
  if (branch) {
    if (repo.refs.has(`refs/heads/${branch}`))
      return fail(c.args, `fatal: a branch named '${branch}' already exists`);
    sha =
      resolve(repo, c.wt, base ?? 'HEAD') ??
      fail(c.args, `fatal: invalid reference: ${base}`);
    setRef(repo, `refs/heads/${branch}`, sha);
    head = { branch };
  } else {
    const ref = base ?? path.basename(dir);
    if (repo.refs.has(`refs/heads/${ref}`)) {
      const user = repo.worktrees.find((w) => branchOf(w) === ref);
      if (user)
        return fail(
          c.args,
          `fatal: '${ref}' is already used by worktree at '${slash(user.dir)}'`,
        );
      sha = repo.refs.get(`refs/heads/${ref}`)!;
      head = { branch: ref };
    } else {
      sha =
        resolve(repo, c.wt, ref) ??
        fail(c.args, `fatal: invalid reference: ${ref}`);
      head = { sha };
    }
  }
  mkdirSync(dir, { recursive: true });
  const at = real(dir);
  let name = path.basename(at);
  for (let n = 1; existsSync(path.join(repo.common, 'worktrees', name)); n++)
    name = `${path.basename(at)}${n}`;
  const gitDir = path.join(repo.common, 'worktrees', name);
  mkdirSync(gitDir, { recursive: true });
  writeFileSync(
    path.join(gitDir, 'gitdir'),
    `${slash(path.join(at, '.git'))}\n`,
  );
  writeFileSync(path.join(gitDir, 'commondir'), '../..\n');
  writeFileSync(path.join(at, '.git'), `gitdir: ${slash(gitDir)}\n`);
  const wt: Worktree = { dir: at, gitDir, head, index: new Map() };
  writeHead(wt);
  repo.worktrees.push(wt);
  checkoutFiles(wt, null, repo.commits.get(sha)!.tree);
  return '';
}

/** Runs `args` against the fake repository `cwd` is in, as git would; throws a GitError where git fails. */
export function fakeGitSync(
  cwd: string,
  args: string[],
  input?: string,
): string {
  const clean: string[] = [];
  const cfg = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-c') {
      const kv = args[++i];
      const eq = kv.indexOf('=');
      cfg.set(
        eq < 0 ? kv : kv.slice(0, eq),
        eq < 0 ? 'true' : kv.slice(eq + 1),
      );
    } else if (
      args[i] === '--no-optional-locks' ||
      args[i] === '--literal-pathspecs'
    )
      continue;
    else if (args[i] === '-C') throw new Unknown('-C');
    else {
      clean.push(...args.slice(i));
      break;
    }
  }
  try {
    if (clean[0] === 'init') {
      const c = {
        cwd: path.resolve(cwd),
        repo: null as unknown as FakeRepo,
        wt: null,
        args: clean,
        input,
        cfg,
      };
      return run(c);
    }
    if (!existsSync(cwd))
      throw Object.assign(new Error(`spawn git ENOENT`), { code: 'ENOENT' });
    const found =
      fakeAt(cwd) ??
      fail(
        clean,
        'fatal: not a git repository (or any of the parent directories): .git',
      );
    return run({
      cwd,
      repo: found.repo,
      wt: found.wt,
      args: clean,
      input,
      cfg,
    });
  } catch (e) {
    if (e instanceof Unknown) {
      const what = `git ${clean.join(' ')} (${e.message})`;
      unknownCommands.push(what);
      throw new Error(`fake git does not know ${what}`);
    }
    throw e;
  }
}

/** The git command of `args`, after the options that go before it. */
function commandOf(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-c' || args[i] === '-C') i++;
    else if (!args[i].startsWith('-')) return args[i];
  }
  return undefined;
}

let installed = false;

const isGit = (command: string) =>
  /^git(\.exe)?$/i.test(path.basename(String(command)));

/** Refuses a git process the app starts itself (not through GitClient) in a fake repository: it would read nothing. */
function guardSpawn(command: string, args: readonly string[], cwd: unknown) {
  if (!isGit(command) || typeof cwd !== 'string') return;
  if (!fakeAt(cwd) && !inEndedFake(cwd)) return;
  const what = `git ${args.join(' ')} (started outside GitClient, in a fake repository)`;
  unknownCommands.push(what);
  throw new Error(`fake git cannot answer ${what}`);
}

/**
 * From now on in this test file, every GitClient (also one an app module makes for itself) runs its commands in a
 * fake repository against the fake, and everywhere else with real git. The fake sits where GitClient starts git
 * (`runGit`), so the kept answers of gitAnswers.ts stay in the way, as in the app. A git process started any other way
 * in a fake repository fails the test, and so does git in the fake repository of an ended test: it never goes to real
 * git by accident.
 */
export function installFakeGit() {
  if (installed) return;
  installed = true;
  const proto = GitClient.prototype as unknown as {
    runGit: (
      cwd: string,
      args: string[],
      opts: { input?: string },
    ) => Promise<string>;
  };
  const realRunGit = proto.runGit;
  proto.runGit = function (cwd, args, opts = {}) {
    if (fakeAt(cwd) || (fakeGitMode.on && commandOf(args) === 'init'))
      return Promise.resolve().then(() => fakeGitSync(cwd, args, opts.input));
    if (inEndedFake(cwd))
      return Promise.reject(
        new GitError(
          args,
          'fatal: the fake repository of a test that has ended',
          128,
        ),
      );
    return realRunGit.call(this, cwd, args, opts);
  };
  const cp = createRequire(import.meta.url)(
    'node:child_process',
  ) as typeof import('node:child_process');
  const optsOf = (a: unknown[]) =>
    a.find(
      (x): x is { cwd?: unknown } =>
        !!x && typeof x === 'object' && !Array.isArray(x),
    );
  for (const name of [
    'spawn',
    'execFile',
    'execFileSync',
    'spawnSync',
  ] as const) {
    const orig = cp[name] as (...a: unknown[]) => unknown;
    (cp as unknown as Record<string, unknown>)[name] = function (
      this: unknown,
      ...a: unknown[]
    ) {
      const args = Array.isArray(a[1]) ? (a[1] as string[]) : [];
      guardSpawn(a[0] as string, args, optsOf(a.slice(1))?.cwd);
      return orig.apply(this, a);
    };
  }
  // the named exports of `node:child_process` that modules imported are updated too
  syncBuiltinESMExports();
}

/** A fake repository like `makeRepo`'s: `<tmp>/<name>` on main, with README.md committed. */
export function fakeRepo(name = 'repo'): string {
  const root = real(mkdtempSync(path.join(os.tmpdir(), 'shellie-fake-git-')));
  const dir = path.join(root, name);
  const repo = fakeInit(dir);
  setConfig(repo, 'user.email', 'tests@shellie.local');
  setConfig(repo, 'user.name', 'Shellie tests');
  fakeCommitFile(dir, 'README.md', '# test\n');
  return dir;
}

function fakeCommitFile(
  dir: string,
  name: string,
  content: string,
  message = `add ${name}`,
) {
  mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  writeFileSync(path.join(dir, name), content);
  fakeGitSync(dir, ['add', name]);
  fakeGitSync(dir, ['commit', '-q', '-m', message]);
}
