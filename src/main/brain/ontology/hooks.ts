import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { BrainJob } from '../../../shared/brain';
import { OWNED_KEYS, type OntologyRecord } from '../../../shared/brainOntology';
import type { GitClient } from '../../services/GitClient';
import { keptAtHead } from '../atHead';
import { listedPages, ONTOLOGY_RECORD_MESSAGE } from '../brainCommits';
import { withBrainGit } from '../gitMutex';
import { mayRename } from '../newCommits';
import { listPageFiles, splitFrontmatter } from '../pages';
import { absPath, JOB_OUTPUT } from '../paths';
import { shellieKindOf } from '../projectGuard';
import {
  PROPOSAL_FILE,
  readProposal,
  readRecord,
  RECORD_FILE,
  writeRecord,
} from './proposal';

type Git = Pick<GitClient, 'run'>;

const LOG = 'log.md';
/** Shellie's own header fields an apply may not change; `type` is what it writes. */
const KEPT_KEYS = OWNED_KEYS.filter((k) => k !== 'type');
/** What an apply job's result says when its agent's `UNSURE:` line could not be read. */
export const UNSURE_UNREAD =
  'Shellie could not read the list of pages the agent was unsure about.';

/** OpenCode's `--command` runs a backtick snippet in its argument and attaches an `@path`: such a page is never handed over. */
export const unsafePage = (p: string) => /[`@]/.test(p);
/** Why a page with such a name is left out of `/ontology apply`. */
export const UNSAFE_REASON = 'its file name cannot be passed to the agent';

/** The pages an apply job lists; a throw when its input is not a JSON array of page paths that may be handed over. */
export function applyPages(job: Pick<BrainJob, 'input'>): string[] {
  const pages = listedPages(job.input);
  if (!pages?.length || pages.some(unsafePage))
    throw new Error('The pages to tag could not be read.');
  return pages;
}

/** The wiki pages of a brain as brain-relative paths (`wiki/x.md`), without the wiki's own index. */
export async function wikiPages(dir: string): Promise<string[]> {
  return (await listPageFiles(dir))
    .filter((p) => p !== 'index.md')
    .map((p) => `wiki/${p}`);
}

/** A wiki page's path, matched as `listPageFiles` does (`.md` in any case). */
const isPagePath = (f: string) =>
  f.startsWith('wiki/') && f.toLowerCase().endsWith('.md');

/** The pages added found per brain folder, by the HEAD and time they were found for. */
const keptAdded = keptAtHead<ReadonlySet<string>>();

/**
 * Wiki pages first committed after `at` (the record's `acceptedAt`): a skill that already follows the module wrote
 * them, so they are not the back-fill's. Judged by the author time of the commit that added the file, so a sync that
 * rebases an older page does not make it new; `--since` (committer time, never earlier) only narrows the log. A page
 * renamed after the accept is followed, not new. A read: no git lock (as the History's reads).
 */
export async function pagesAddedSince(
  git: Git,
  dir: string,
  at: string | null,
): Promise<Set<string>> {
  const from = at ? Date.parse(at) : NaN;
  if (!Number.isFinite(from)) return new Set();
  const secs = Math.floor(from / 1000);
  return new Set(
    await keptAdded.get(
      git,
      dir,
      String(secs),
      (rev) => readPagesAddedSince(git, dir, secs, rev),
      (had, commits) =>
        commits.some((c) => mayRename(c, 'wiki'))
          ? undefined
          : new Set([
              ...had,
              ...commits.flatMap((c) =>
                c.atSecs > secs && c.committedSecs >= secs
                  ? c.files
                      .filter((f) => f.status === 'A' && isPagePath(f.path))
                      .map((f) => f.path)
                  : [],
              ),
            ]),
    ),
  );
}

async function readPagesAddedSince(
  git: Git,
  dir: string,
  secs: number,
  rev: string,
): Promise<Set<string>> {
  const out = await git.run(dir, [
    '-c',
    'core.quotePath=false',
    'log',
    '--diff-filter=A',
    '--find-renames',
    '--format=%x00%at',
    '--name-only',
    `--since=@${secs}`,
    rev,
    '--',
    'wiki',
  ]);
  const added = new Set<string>();
  for (const chunk of out.split('\0')) {
    const [time = '', ...files] = chunk.split('\n');
    if (!(Number(time) > secs)) continue;
    for (const f of files.map((x) => x.trim())) if (isPagePath(f)) added.add(f);
  }
  return added;
}

/**
 * What an ontology run may produce at all, and so what its checks judge and put back: a job's output paths and the
 * proposal. A change anywhere else while it runs (a source, SCHEMA.md) is left as it is. Under `ontology/`, a file the
 * run created, or one that was as the last commit has it before the run and differs now, is the run's and refuses it
 * (`runModules`); one that already had a change before the run is a person's work in progress and is not judged.
 */
const SCOPE = [...JOB_OUTPUT, PROPOSAL_FILE];
/** Whether a path is one of the scope's paths or under one of them. */
const within = (scope: readonly string[]) => (p: string) =>
  scope.some((e) => e === '.' || p === e || p.startsWith(`${e}/`));

/** The paths git sees changed in the working tree, untracked files one by one. */
export async function changedPaths(git: Git, dir: string): Promise<string[]> {
  return (
    await git.run(dir, [
      'status',
      '--porcelain',
      '-z',
      '--no-renames',
      '--untracked-files=all',
    ])
  )
    .split('\0')
    .filter((e) => e.length > 3)
    .map((e) => e.slice(3));
}

/** Every file under `ontology/`, brain-relative with forward slashes. */
async function moduleFiles(dir: string): Promise<Set<string>> {
  const found = new Set<string>();
  const walk = async (rel: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(absPath(dir, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const next = `${rel}/${e.name}`;
      if (e.isDirectory()) await walk(next);
      else found.add(next);
    }
  };
  await walk('ontology');
  return found;
}

export const readOrNull = (file: string): Promise<Buffer | null> =>
  fs.readFile(file).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });

const same = (a: Buffer | null, b: Buffer | null) =>
  a === null || b === null ? a === b : a.equals(b);

/** The working tree just before a run: what differed from the last commit, and the listed pages' text. */
export type Snapshot = {
  dir: string;
  /** Whether a path is in what the run may produce at all (its checks judge and put back only those). */
  inScope: (p: string) => boolean;
  /** Each path that differed from the last commit, with its content then (null: it was deleted). */
  dirty: Map<string, Buffer | null>;
  /** An apply's pages, with their text then (null: there was none). */
  pages: Map<string, string | null>;
  /** The files under `ontology/` then, with their bytes. */
  modules: ReadonlyMap<string, Buffer | null>;
  /** The files under `ontology/` that differed from the last commit then: a person's work in progress. */
  modulesEdited: ReadonlySet<string>;
};

const underOntology = (p: string) => p.startsWith('ontology/');

/** The tree before a run; `scope`: what the run may produce at all (an ontology job's, by default; `.`: every path). */
export async function snapshot(
  git: Git,
  dir: string,
  pages: string[],
  scope: readonly string[] = SCOPE,
): Promise<Snapshot> {
  const inScope = within(scope);
  const changed = await changedPaths(git, dir);
  const dirty = new Map<string, Buffer | null>();
  for (const p of changed.filter(inScope))
    dirty.set(p, await readOrNull(absPath(dir, p)));
  const texts = new Map<string, string | null>();
  for (const p of pages)
    texts.set(p, (await readOrNull(absPath(dir, p)))?.toString('utf8') ?? null);
  const modules = new Map<string, Buffer | null>();
  for (const p of await moduleFiles(dir))
    modules.set(p, await readOrNull(absPath(dir, p)));
  return {
    dir,
    inScope,
    dirty,
    pages: texts,
    modules,
    modulesEdited: new Set(changed.filter(underOntology)),
  };
}

/**
 * What the run changed: the paths in scope it wrote, deleted or created and the module files that are the run's
 * (sorted); `dirtyNow` holds those of them that differ from HEAD now.
 */
export type Touched = {
  paths: string[];
  dirtyNow: ReadonlySet<string>;
};

/**
 * The files under `ontology/` the run wrote: one it created (unless it is tracked and clean: it came by a commit), or
 * one that was as the last commit had it before the run and differs from HEAD now (changed or removed). A file that
 * already had a change before the run is a person's work in progress: never the run's.
 */
async function runModules(
  git: Git,
  s: Snapshot,
  changed: ReadonlySet<string>,
): Promise<string[]> {
  const tracked = new Set(
    (await git.run(s.dir, ['ls-files', '-z', '--', 'ontology']))
      .split('\0')
      .filter(Boolean),
  );
  const out: string[] = [];
  for (const p of new Set([
    ...(await moduleFiles(s.dir)),
    ...s.modules.keys(),
  ])) {
    if (s.modulesEdited.has(p)) continue;
    if (!s.modules.has(p)) {
      if (changed.has(p) || !tracked.has(p)) out.push(p);
    } else if (
      changed.has(p) &&
      !same(s.modules.get(p) ?? null, await readOrNull(absPath(s.dir, p)))
    )
      out.push(p);
  }
  return out;
}

export async function touchedPaths(git: Git, s: Snapshot): Promise<Touched> {
  const changed = await changedPaths(git, s.dir);
  const changedSet = new Set(changed);
  const modules = new Set(await runModules(git, s, changedSet));
  const dirtyNow = new Set(
    changed.filter((p) => s.inScope(p) || modules.has(p)),
  );
  const touched: string[] = [...modules];
  for (const p of new Set([...s.dirty.keys(), ...dirtyNow])) {
    if (modules.has(p)) continue;
    if (!s.dirty.has(p)) touched.push(p);
    else if (!same(s.dirty.get(p) ?? null, await readOrNull(absPath(s.dir, p))))
      touched.push(p);
  }
  return { paths: touched.sort(), dirtyNow };
}

/** Writes the bytes back, or removes the file when there were none. */
export async function putBytes(file: string, bytes: Buffer | null) {
  if (bytes === null) await fs.rm(file, { force: true });
  else {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes);
  }
}

/**
 * Puts each touched path back as it was before the run. What is on disk now is set aside first in the brain's git (a
 * stash, as a stopped job's output is), so nothing is discarded without a copy: a person's edit made meanwhile can
 * be got back. `drop` names paths that are purely the agent's output: put back with no copy kept.
 */
export async function restore(
  git: Git,
  s: Snapshot,
  t: Touched,
  drop: ReadonlySet<string> = new Set(),
  /** The stash's message: what the refused run was. */
  what = 'Shellie: what a refused ontology run wrote',
) {
  const kept = t.paths.filter((p) => !drop.has(p) && t.dirtyNow.has(p));
  if (kept.length)
    await git.run(s.dir, [
      '-c',
      'core.autocrlf=false',
      '--literal-pathspecs',
      'stash',
      'push',
      '--include-untracked',
      '-q',
      '-m',
      what,
      '--',
      ...kept,
    ]);
  for (const p of t.paths) {
    const file = absPath(s.dir, p);
    if (s.dirty.has(p)) await putBytes(file, s.dirty.get(p) ?? null);
    else if (drop.has(p)) {
      // As the last commit has it, or gone when it has none.
      const inHead = await git.run(s.dir, ['cat-file', '-e', `HEAD:${p}`]).then(
        () => true,
        () => false,
      );
      if (inHead)
        await git.run(s.dir, [
          '-c',
          'core.autocrlf=false',
          '--literal-pathspecs',
          'checkout',
          'HEAD',
          '--',
          p,
        ]);
      else await fs.rm(file, { force: true });
    }
    // A new module file git ignores is not in the stash: it stays where it is (the run is still refused).
  }
}

/**
 * Writes the record and commits it with the other paths; when the commit fails the record is put back as it was,
 * so no page counts as offered without its tags.
 */
export async function commitWithRecord(
  git: Git,
  dir: string,
  record: OntologyRecord,
  paths: string[],
  message: string,
) {
  const file = absPath(dir, RECORD_FILE);
  const was = await readOrNull(file);
  await writeRecord(dir, record);
  try {
    await commitPaths(git, dir, [...paths, RECORD_FILE], message);
  } catch (e) {
    await putBytes(file, was);
    throw e;
  }
}

/** Stages the paths (those on disk or tracked) and commits them alone when anything changed. */
export async function commitPaths(
  git: Git,
  dir: string,
  paths: string[],
  message: string,
) {
  const git2 = (args: string[]) =>
    git.run(dir, ['--literal-pathspecs', ...args]);
  const tracked = new Set(
    (await git2(['ls-files', '-z', '--', ...paths]))
      .split('\0')
      .filter(Boolean),
  );
  const stageable: string[] = [];
  for (const p of paths)
    if (tracked.has(p) || (await readOrNull(absPath(dir, p))) !== null)
      stageable.push(p);
  if (!stageable.length) return;
  await git2(['add', '-A', '--', ...stageable]);
  const staged = await git2([
    'diff',
    '--cached',
    '--quiet',
    '--',
    ...stageable,
  ]).then(
    () => false,
    () => true,
  );
  if (staged) await git2(['commit', '-q', '-m', message, '--', ...stageable]);
}

/** Changes `brain/ontology.json` and commits it alone (`Brain: ontology record`), under the brain's git lock. */
export function saveRecord(
  git: Git,
  dir: string,
  change: (r: OntologyRecord) => OntologyRecord,
): Promise<OntologyRecord> {
  return withBrainGit(dir, async () => {
    const next = change(await readRecord(dir));
    await commitWithRecord(git, dir, next, [], ONTOLOGY_RECORD_MESSAGE);
    return next;
  });
}

const UnsureLine = z.array(z.object({ page: z.string(), reason: z.string() }));

/** The agent's `UNSURE: [...]` last line, for the listed pages only; null when it is missing or cannot be read. */
export function unsureOf(
  result: string | null,
  pages: ReadonlySet<string>,
): { page: string; reason: string }[] | null {
  const last = (result ?? '').trimEnd().split('\n').at(-1)?.trim() ?? '';
  if (!last.startsWith('UNSURE:')) return null;
  let v: unknown;
  try {
    v = JSON.parse(last.slice('UNSURE:'.length));
  } catch {
    return null;
  }
  const r = UnsureLine.safeParse(v);
  if (!r.success) return null;
  // A page named without `wiki/` is the listed page of that name.
  return r.data.flatMap((u) =>
    pages.has(u.page)
      ? [u]
      : pages.has(`wiki/${u.page}`)
        ? [{ ...u, page: `wiki/${u.page}` }]
        : [],
  );
}

const LAST_UPDATED = 'last_updated';
/** The front matter block of a page: where its inner text starts and the text itself; null without one. */
const FRONT = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
/** A top-level `last_updated:` line (its line ending not included). */
const LAST_UPDATED_LINE = /^last_updated[ \t]*:.*$/m;

/**
 * `after` with its `last_updated` line as `before` had it (put back, replaced or removed), everything else of it
 * kept; null when the line cannot be put back by itself (no front matter, or a value over several lines).
 */
function withOldLastUpdated(before: string, after: string): string | null {
  const fb = FRONT.exec(before);
  const fa = FRONT.exec(after);
  if (!fb || !fa) return null;
  const old = LAST_UPDATED_LINE.exec(fb[1])?.[0] ?? null;
  const block = fa[1];
  const cur = LAST_UPDATED_LINE.exec(block);
  const eol = fa[0].includes('\r\n') ? '\r\n' : '\n';
  let next: string;
  if (cur && old !== null)
    next =
      block.slice(0, cur.index) + old + block.slice(cur.index + cur[0].length);
  else if (cur) {
    // Removed with its line ending: the one after it, or the one before when it is the last line.
    const end = cur.index + cur[0].length;
    const trail = /^\r?\n/.exec(block.slice(end))?.[0] ?? '';
    const lead = trail
      ? ''
      : (/\r?\n$/.exec(block.slice(0, cur.index))?.[0] ?? '');
    next =
      block.slice(0, cur.index - lead.length) + block.slice(end + trail.length);
  } else if (old !== null) next = `${block}${eol}${old}`;
  else return null;
  const start = fa.index + fa[0].indexOf(block);
  return after.slice(0, start) + next + after.slice(start + block.length);
}

const ownedChanged = (
  b: Record<string, unknown> | null,
  a: Record<string, unknown> | null,
) => KEPT_KEYS.filter((k) => !isDeepStrictEqual(b?.[k], a?.[k]));

/**
 * How an apply run left a listed page: an offence (it changed more than the front matter's tags: the run is
 * refused), or the text to keep. A run that only moved `last_updated` among the keys Shellie owns (the schema's
 * general rule to date a change) is kept with the old line put back: tagging changes no fact. `keep` is null when
 * the page stays as the agent left it.
 */
function pageCheck(
  page: string,
  before: string | null,
  after: string | null,
): { offence: string } | { keep: string | null } {
  if (before === null || after === null)
    return {
      offence: `The ontology run removed or created ${page}; nothing was kept.`,
    };
  // Shellie's own pages are not the tagging's: a run that touched one, or gave a page one of their types, is refused.
  if (shellieKindOf(before) || shellieKindOf(after))
    return {
      offence:
        'The ontology run changed the project page or a repository page, which only a person changes, in the Project view; nothing was kept.',
    };
  const b = splitFrontmatter(before);
  const a = splitFrontmatter(after);
  const owned = `The ontology run changed Shellie's own header fields of ${page}; nothing was kept.`;
  if (a.body !== b.body)
    return {
      offence: `The ontology run changed the text of ${page}; nothing was kept.`,
    };
  const changed = ownedChanged(b.data, a.data);
  if (!changed.length) return { keep: null };
  if (changed.length > 1 || changed[0] !== LAST_UPDATED)
    return { offence: owned };
  const fixed = withOldLastUpdated(before, after);
  if (fixed === null) return { offence: owned };
  // The line surgery must leave exactly the old keys and the same text, or the run is refused as before.
  const f = splitFrontmatter(fixed);
  if (
    f.body !== b.body ||
    ownedChanged(b.data, f.data).length ||
    !isDeepStrictEqual(
      { ...f.data, [LAST_UPDATED]: null },
      { ...a.data, [LAST_UPDATED]: null },
    )
  )
    return { offence: owned };
  return { keep: fixed };
}

/**
 * The ontology job's hooks. `promptFor` notes the job's output paths before the run (the prompt stays the runner's);
 * `commit` replaces the runner's commit for the job: it refuses a run that did more than it may there (every file it
 * touched put back, nothing committed, the job failed with one sentence), then commits the proposal or the tagged
 * pages with `brain/ontology.json`. `discard` puts back what a stopped or failed run wrote. Changes outside the job's
 * output paths are never judged, put back or committed.
 */
export function createOntologyHooks(d: {
  git: Git;
  brainDir: (brainId: string) => string;
  now?: () => Date;
}) {
  const now = d.now ?? (() => new Date());
  // job id -> the working tree before its run.
  const before = new Map<string, Snapshot>();
  // brain id -> its ontology job being run (one job at a time per brain).
  const current = new Map<string, string>();

  const proposeCommit = async (s: Snapshot, message: string) => {
    const touched = await touchedPaths(d.git, s);
    const off = touched.paths.find((p) => p !== PROPOSAL_FILE && p !== LOG);
    if (off) {
      await restore(d.git, s, touched);
      throw new Error(
        `The ontology proposal changed ${off}, which it may not; nothing was kept.`,
      );
    }
    const read = await readProposal(s.dir);
    if (read.status === 'invalid') {
      // The proposal is purely the agent's output: put back with no copy kept. The log, like the rest, is set aside
      // first (a person may have added to it meanwhile).
      await restore(d.git, s, touched, new Set([PROPOSAL_FILE]));
      throw new Error(read.detail);
    }
    // Nothing found to add: nothing is shown.
    if (
      read.status === 'ok' &&
      !read.proposal.candidates.length &&
      !read.proposal.relations.length
    )
      await fs.rm(absPath(s.dir, PROPOSAL_FILE), { force: true });
    const pages = (await wikiPages(s.dir)).length;
    const record = await readRecord(s.dir);
    await commitWithRecord(
      d.git,
      s.dir,
      {
        ...record,
        lastProposalAt: now().toISOString(),
        pagesAtLastProposal: pages,
        failedAt: null,
        proposeFailures: 0,
      },
      [PROPOSAL_FILE, LOG],
      message,
    );
  };

  const applyCommit = async (job: BrainJob, s: Snapshot, message: string) => {
    const pages = [...s.pages.keys()];
    const listed = new Set(pages);
    const touched = await touchedPaths(d.git, s);
    const outside = touched.paths.find((p) => !listed.has(p) && p !== LOG);
    let offence = outside
      ? `The ontology run changed ${outside}, which was not in its list; nothing was kept.`
      : null;
    const fixes = new Map<string, string>();
    for (const p of pages) {
      if (offence) break;
      if (!touched.paths.includes(p)) continue;
      const c = pageCheck(
        p,
        s.pages.get(p) ?? null,
        (await readOrNull(absPath(s.dir, p)))?.toString('utf8') ?? null,
      );
      if ('offence' in c) offence = c.offence;
      else if (c.keep !== null) fixes.set(p, c.keep);
    }
    if (offence) {
      await restore(d.git, s, touched);
      throw new Error(offence);
    }
    // `last_updated` as it was before the run, the agent's tags kept.
    for (const [p, text] of fixes)
      await fs.writeFile(absPath(s.dir, p), text, 'utf8');
    const unsure = unsureOf(job.result, listed);
    // A missing list does not undo good work: the pages count as offered.
    if (!unsure) job.result = `${job.result ?? ''}\n\n${UNSURE_UNREAD}`.trim();
    const record = await readRecord(s.dir);
    await commitWithRecord(
      d.git,
      s.dir,
      {
        ...record,
        offered: [...new Set([...record.offered, ...pages])],
        unsure: [
          ...record.unsure.filter((u) => !listed.has(u.page)),
          ...(unsure ?? []),
        ],
        failed: record.failed.filter((p) => !listed.has(p)),
        failedAt: null,
      },
      [...pages, LOG],
      message,
    );
  };

  return {
    /** Notes the tree before an ontology job's run; undefined keeps the runner's prompt. A bad apply list fails it. */
    promptFor: async (job: BrainJob): Promise<undefined> => {
      if (job.kind !== 'ontology') return undefined;
      const dir = d.brainDir(job.brainId);
      const pages = job.target === 'apply' ? applyPages(job) : [];
      const s = await withBrainGit(dir, () => snapshot(d.git, dir, pages));
      before.set(job.id, s);
      current.set(job.brainId, job.id);
      return undefined;
    },

    /** The ontology job's commit, with its checks; a throw fails the job (what it touched was put back). */
    commit: (job: BrainJob, message: string): Promise<void> => {
      const s = before.get(job.id);
      if (!s)
        return Promise.reject(new Error('The ontology run was not prepared.'));
      return withBrainGit(s.dir, async () => {
        try {
          if (job.target === 'apply') await applyCommit(job, s, message);
          else await proposeCommit(s, message);
        } finally {
          before.delete(job.id);
        }
      });
    },

    /** Puts back what the brain's ontology run being executed wrote (it was stopped or failed); nothing otherwise. */
    discard: async (brainId: string): Promise<void> => {
      const id = current.get(brainId);
      const s = id ? before.get(id) : undefined;
      if (!id || !s) return;
      before.delete(id);
      await withBrainGit(s.dir, async () =>
        restore(d.git, s, await touchedPaths(d.git, s)),
      );
    },

    afterJob: (job: BrainJob): void => {
      if (job.kind !== 'ontology') return;
      before.delete(job.id);
      if (current.get(job.brainId) === job.id) current.delete(job.brainId);
    },
  };
}
