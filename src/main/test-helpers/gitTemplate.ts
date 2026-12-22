/**
 * Git repositories built once per test file and copied for each test: starting git is most of the time of the tests
 * that use it (about 100 ms a process on the Windows runner), and copying a small repository is a few milliseconds.
 *
 * A template is a folder made by `build`. A copy gets the same files, commits and SHAs; every absolute path to the
 * template that git wrote (a remote's url, a worktree's gitdir, FETCH_HEAD) is rewritten to the copy, and a copy that
 * still names the template throws. So a test must not count on commits made in another test being different.
 */
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

type Template = { root: string; withPaths: string[]; worktrees: string[] };

const made = new Map<string, Template>();
const making = new Map<string, Promise<Template>>();

// Registered when a test file imports this module (the templates of a file go with it).
afterAll(() => {
  for (const t of made.values())
    rmSync(t.root, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    });
  made.clear();
  making.clear();
});

/** A path as git may write it: as is, with `/`, and escaped in a config file. */
const forms = (p: string): string[] => {
  const slash = p.replaceAll('\\', '/');
  const escaped = p.replaceAll('\\', '\\\\');
  // longest first, so a shorter form never matches inside a longer one
  return [...new Set([escaped, p, slash])].sort((x, y) => y.length - x.length);
};

/** Files under `root`, outside git's object store, whose text names `root`'s folder. */
function filesNaming(root: string): string[] {
  const mark = path.basename(root);
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'objects') walk(p);
      } else if (e.isFile() && statSync(p).size < 1024 * 1024) {
        if (readFileSync(p).includes(mark)) found.push(path.relative(root, p));
      }
    }
  };
  walk(root);
  return found;
}

const newRoot = (): string =>
  realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'shellie-tpl-')));

/** Folders under `root` with a git index of their own (a copy's index must be refreshed). */
function worktreesIn(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const p = path.join(dir, e.name);
      if (e.name === '.git') {
        if (existsSync(path.join(p, 'index')))
          found.push(path.relative(root, dir));
      } else walk(p);
    }
  };
  walk(root);
  return found;
}

function finish(root: string): Template {
  return { root, withPaths: filesNaming(root), worktrees: worktreesIn(root) };
}

/**
 * Copies the template to `dest` (made if missing; whatever is there stays) and points its paths at `dest`. `only`:
 * just these top folders of it.
 */
function copy(t: Template, dest: string, only?: string[]): void {
  mkdirSync(dest, { recursive: true });
  const under = (rel: string) =>
    !only || only.some((o) => rel === o || rel.startsWith(o + path.sep));
  if (only) {
    for (const o of only)
      if (existsSync(path.join(t.root, o)))
        cpSync(path.join(t.root, o), path.join(dest, o), { recursive: true });
  } else cpSync(t.root, dest, { recursive: true });
  const pairs = forms(t.root).map(
    (f) => [f, sameForm(t.root, f, dest)] as const,
  );
  const mark = path.basename(t.root);
  for (const rel of t.withPaths.filter(under)) {
    const file = path.join(dest, rel);
    let text = readFileSync(file, 'utf8');
    for (const [f, d] of pairs) text = text.replaceAll(f, d);
    if (text.includes(mark))
      throw new Error(`gitTemplate: ${rel} still names the template`);
    writeFileSync(file, text);
  }
  // A copied file is not the one the index saw (inode, ctime): git commands that do not refresh the index first
  // (`reset --keep`) would take it for an edit. One call per worktree, where building it took several.
  for (const rel of t.worktrees.filter(under))
    try {
      execFileSync('git', ['update-index', '-q', '--refresh'], {
        cwd: path.join(dest, rel),
        stdio: 'ignore',
      });
    } catch {
      // exit 1: a file differs, which only a test that built it so expects
    }
}

/** `dest` written as `form` writes `root`: escaped, with `/`, or as is. */
const sameForm = (root: string, form: string, dest: string): string =>
  form === root
    ? dest
    : form === root.replaceAll('\\', '\\\\')
      ? dest.replaceAll('\\', '\\\\')
      : dest.replaceAll('\\', '/');

/** The template `key` (built by the synchronous `build` the first time in this test file), copied to `dest`. */
export function copyTemplateSync(
  key: string,
  dest: string,
  build: (root: string) => void,
): void {
  let t = made.get(key);
  if (!t) {
    const root = newRoot();
    build(root);
    t = finish(root);
    made.set(key, t);
  }
  copy(t, dest);
}

/**
 * The template `key` (built by `build` the first time in this test file), copied to `dest`; `only`: just these top
 * folders of it.
 */
export async function copyTemplate(
  key: string,
  dest: string,
  build: (root: string) => Promise<void>,
  only?: string[],
): Promise<void> {
  let t = made.get(key);
  if (!t) {
    let p = making.get(key);
    if (!p) {
      const root = newRoot();
      p = build(root).then(() => {
        const done = finish(root);
        made.set(key, done);
        return done;
      });
      making.set(key, p);
      p.catch(() => making.delete(key));
    }
    t = await p;
  }
  copy(t, dest, only);
}
