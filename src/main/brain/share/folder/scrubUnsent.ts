/**
 * A scrub for a brain in a Teams folder: besides the files as they are now, every commit that was not sent yet is made
 * again without the value, one by one, so nothing else a person wrote is lost (the git way folds them into one). Sent
 * commits stay: the colleagues have them, and the value with them.
 */
import fs from 'node:fs/promises';
import { GitError, type GitClient } from '../../../services/GitClient';
import { diffStreamHits } from '../../../secrets/leakScan';
import { SCRUB_MESSAGE } from '../../brainCommits';
import { withBrainGit } from '../../gitMutex';
import { absPath } from '../../paths';
import {
  MAX_SCRUB_FILE,
  REDACTED,
  scrubBrainHeld,
  scrubsName,
  scrubsText,
  scrubValues,
  TEXT_SPECS,
} from '../../scrub';
import { headOf, lines, READ_FLAGS, withPrivateIndex } from '../gitUtil';
import { HEADS } from './changeFiles';
import { ASIDE, KEPT } from './exchange';
import { LINE_MERGER } from './layout';
import { beginScrub } from './scrubMarker';

export type ScrubResult = {
  files: number;
  skipped: number;
  /** The value is in commits that are in the Teams folder already (or that could not be told). */
  sentBefore?: true;
  /** Text files too large to scan in what waits to be sent: the brain stays held, as one can hold the value. */
  unscanned?: number;
};

/** What a scrub or a sync commits by itself. */
const COMMITTED = ['sources', 'wiki', 'reads', 'index.md', 'log.md', 'brain'];
/** Commit ids named in one `git grep`: far below Windows' 32k command line. */
const BATCH = 100;
/** Looking for the value in all that was sent gives up after this long. */
const SENT_MS = 120_000;

type Values = ReturnType<typeof scrubValues>;

type Commit = {
  id: string;
  tree: string;
  parents: string[];
  author: [name: string, email: string, date: string];
  committer: [name: string, email: string, date: string];
  message: string;
};

/** The text's UTF-8 bytes as a latin1 string: the form files are read in here, so no byte of theirs changes. */
const asBytes = (text: string) => Buffer.from(text, 'utf8').toString('latin1');
const replaceAll = (text: string, values: string[]) =>
  values.reduce((t, v) => t.split(v).join(REDACTED), text);

/**
 * Scrubs the brain's files (`scrubBrain`) and, in the same turn of its git queue so that no sync can send in between,
 * the commits that were not sent: those of a brain in a Teams folder (`folder`), and on every brain the ones set aside
 * when sharing stopped. A rewrite that fails leaves the brain as it was before it, and nothing is sent until the same
 * scrub was done again (`beginScrub`). Nor is anything while a text file too large to scan waits to be sent.
 */
export async function scrubWithUnsent(
  git: GitClient,
  dir: string,
  values: string[],
  o: { folder: boolean },
): Promise<ScrubResult> {
  const r = await withBrainGit(dir, async () => {
    const rewrite = new Rewrite(git, dir, values);
    const finish = await beginScrub(
      git,
      dir,
      values,
      o.folder && (await rewrite.waiting()),
    );
    const done = await scrubBrainHeld(git, dir, values);
    await rewrite.run(o.folder);
    const unscanned = o.folder ? await rewrite.tooLarge() : 0;
    if (!unscanned) await finish();
    return unscanned ? { ...done, unscanned } : done;
  });
  if (!o.folder) return r;
  // when it cannot be told, the warning is the safe answer
  const sent = await wasSent(git, dir, values).catch(() => true);
  return sent ? { ...r, sentBefore: true } : r;
}

/** Whether what was sent, the heads with all before them, holds a value in a text or a name. */
async function wasSent(
  git: GitClient,
  dir: string,
  values: string[],
): Promise<boolean> {
  const heads = await refsUnder(git, dir, HEADS);
  return heads.length > 0 && bringsIn(git, dir, heads, [], scrubValues(values));
}

/**
 * Whether a commit up to `tips` that `not` lacks brought a value in, by a file's text or its name: one pass over what
 * each commit changed. `only`: the files whose text counts (pathspecs), read as text whatever git takes them for.
 */
async function bringsIn(
  git: GitClient,
  dir: string,
  tips: string[],
  not: string[],
  { names, texts }: Values,
  only: string[] = [],
): Promise<boolean> {
  const range = [...tips, ...not.map((c) => `^${c}`)];
  const specs = names
    .filter((v) => !/[\r\n]/.test(v))
    // a class, not a backslash: git for Windows takes that for a folder separator
    .map((v) => `*${v.replace(/[*?[]/g, '[$&]').replaceAll('\\', '[\\\\]')}*`);
  // on stdin: a value is never on a command line, where other programs can read it
  if (specs.length) {
    const named = await git.run(
      dir,
      ['rev-list', '--full-history', '-n1', '--stdin'],
      { input: `${[...range, '--', ...specs].join('\n')}\n` },
    );
    if (named.trim()) return true;
  }
  const hits = await diffStreamHits(
    dir,
    [
      'log',
      '-p',
      '--root',
      '--diff-merges=dense-combined',
      '--format=',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '-U0',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      ...(only.length ? ['--text', '--full-history'] : []),
      ...range,
      '--',
      ...only,
    ],
    {
      match: (text) => texts.some((v) => text.includes(v)),
      timeoutMs: SENT_MS,
    },
  );
  return hits.length > 0;
}

const refsUnder = async (git: GitClient, dir: string, under: string) => [
  ...new Set(
    lines(
      await git.run(dir, ['for-each-ref', '--format=%(objectname)', under]),
    ),
  ),
];

class Rewrite {
  private readonly names: string[];
  private readonly texts: string[];
  /** Commits made again, old to new. */
  private readonly made = new Map<string, string>();
  private old = new Map<string, Commit>();
  /** Sent commits to the scrub made on top of them, or to themselves. */
  private readonly bases = new Map<string, string>();
  private readonly blobs = new Map<string, string>();
  /** Per commit the files that hold a value, and those that may name a commit that is made again. */
  private withValue = new Map<string, Set<string>>();
  private withId = new Map<string, Set<string>>();

  constructor(
    private readonly git: GitClient,
    private readonly dir: string,
    values: string[],
  ) {
    const v = scrubValues(values);
    this.names = v.names;
    this.texts = v.texts;
  }

  /** How many text files a scrub leaves alone for their size are in commits that were not sent, or wait to be committed. */
  async tooLarge(): Promise<number> {
    const { git, dir } = this;
    const found = new Set<string>();
    const tips = [await headOf(git, dir), ...(await refsUnder(git, dir, KEPT))];
    const sent = await refsUnder(git, dir, HEADS);
    // each line an object's id, and for a file or a folder its path
    const texts = lines(
      await git.run(
        dir,
        ['-c', 'core.quotePath=off', 'rev-list', '--objects', '--stdin'],
        { input: `${[...tips, ...sent.map((c) => `^${c}`)].join('\n')}\n` },
      ),
    )
      .map((l) => ({ id: l.split(' ', 1)[0], path: l.slice(41) }))
      .filter((f) => scrubsText(f.path));
    if (texts.length) {
      const sizes = lines(
        await git.run(
          dir,
          ['cat-file', '--batch-check=%(objecttype) %(objectsize)'],
          { input: `${texts.map((f) => f.id).join('\n')}\n` },
        ),
      );
      texts.forEach((f, i) => {
        const [type, size] = (sizes[i] ?? '').split(' ');
        if (type === 'blob' && Number(size) > MAX_SCRUB_FILE) found.add(f.path);
      });
    }
    const changed = await git.run(dir, [
      'status',
      '--porcelain',
      '-z',
      '--no-renames',
      '-uall',
      '--',
      ...COMMITTED,
    ]);
    for (const rel of changed.split('\0').map((r) => r.slice(3))) {
      if (!scrubsText(rel)) continue;
      const size = (await fs.stat(absPath(dir, rel)).catch(() => null))?.size;
      if (size && size > MAX_SCRUB_FILE) found.add(rel);
    }
    return found.size;
  }

  /** Whether anything that a sync would send could hold the value: a commit, or a file a scrub or a sync commits. */
  async waiting(): Promise<boolean> {
    const { git, dir } = this;
    const changed = await git.run(dir, [
      'status',
      '--porcelain',
      '--',
      ...COMMITTED,
    ]);
    if (changed.trim()) return true;
    const tips = [await headOf(git, dir), ...(await refsUnder(git, dir, KEPT))];
    const { todo } = await this.unsent(tips, await refsUnder(git, dir, HEADS));
    return todo.length > 0;
  }

  /**
   * The commits up to `tips` that were not sent, each after its parents; `sent` with the line's own merges, which are
   * of sent commits only. Every machine makes the same merge: another id would fork the line.
   */
  private async unsent(
    tips: string[],
    sent: string[],
  ): Promise<{ todo: Commit[]; sent: string[] }> {
    const todo = await this.commits(tips, sent);
    const line = todo.filter(
      (c) => c.parents.length > 1 && c.author[1] === LINE_MERGER.email,
    );
    if (!line.length) return { todo, sent };
    const all = [...sent, ...line.map((c) => c.id)];
    return { todo: await this.commits(tips, all), sent: all };
  }

  /**
   * Whether a set-aside commit, or one before it that was not sent, holds the value. Of a brain shared anew that is
   * its whole old history, so this looks at what each commit changed, never at every file of each.
   */
  private async holds(tip: string, sent: string[]): Promise<boolean> {
    const range = await this.unsent([tip], sent);
    const values = { names: this.names, texts: this.texts };
    // a value of several lines can come together over several commits
    if (this.texts.some((v) => /[\r\n]/.test(v))) return true;
    if (range.todo.some((c) => this.texts.some((v) => c.message.includes(v))))
      return true;
    // what it started from: held from before, so no commit brings it in
    const below = this.below(range.todo);
    if ((await this.grep(below, this.texts)).size) return true;
    for (const c of below) {
      const names = await this.git.run(this.dir, [
        'ls-tree',
        '-r',
        '-z',
        '--full-tree',
        '--name-only',
        c,
      ]);
      if (this.names.some((v) => names.includes(v))) return true;
    }
    return bringsIn(
      this.git,
      this.dir,
      [tip],
      range.sent,
      values,
      TEXT_SPECS,
    ).catch(() => true); // when it cannot be told, the rewrite finds out
  }

  /** The parents of `commits` that are not among them. */
  private below(commits: Commit[]): string[] {
    const ids = new Set(commits.map((c) => c.id));
    return [
      ...new Set(commits.flatMap((c) => c.parents).filter((p) => !ids.has(p))),
    ];
  }

  /**
   * Makes the unsent commits again, oldest first, and moves the branch and the refs at once. Everything up to that is
   * new objects only.
   */
  async run(folder: boolean): Promise<void> {
    const { git, dir } = this;
    const [kept, setAside] = await Promise.all([
      folder ? refsUnder(git, dir, KEPT) : [],
      refsUnder(git, dir, ASIDE),
    ]);
    if (!folder && !setAside.length) return;
    const head = await headOf(git, dir);
    // Not shared any more: what was sent is in the history, which a scrub leaves alone.
    const sent = folder ? await refsUnder(git, dir, HEADS) : [head];
    const aside: string[] = [];
    for (const c of setAside) if (await this.holds(c, sent)) aside.push(c);
    const tips = [...(folder ? [head] : []), ...kept, ...aside];
    if (!tips.length) return;
    const { todo } = await this.unsent(tips, sent);
    if (!todo.length) return;
    this.old = new Map(todo.map((c) => [c.id, c]));
    const ids = [...this.old.keys()];
    this.withValue = await this.grep([...ids, ...this.below(todo)], this.texts);
    this.withId = await this.grep(
      ids,
      ids.map((c) => c.slice(0, 7)),
      ['brain'],
    );
    for (const c of todo) await this.again(c);
    if (this.made.size) await this.move(folder ? head : null, kept, aside);
  }

  /** The commits up to `tips` that `not` lacks, each after its parents. */
  private async commits(tips: string[], not: string[]): Promise<Commit[]> {
    const out = await this.git.run(
      this.dir,
      [
        ...READ_FLAGS,
        'log',
        '--topo-order',
        '--reverse',
        '--date=raw',
        '-z',
        '--format=%H%x00%T%x00%P%x00%an%x00%ae%x00%ad%x00%cn%x00%ce%x00%cd%x00%B',
        '--stdin',
      ],
      { input: `${[...tips, ...not.map((c) => `^${c}`)].join('\n')}\n` },
    );
    const f = out.split('\0');
    const all: Commit[] = [];
    for (let i = 0; i + 9 < f.length; i += 10)
      all.push({
        id: f[i].trim(),
        tree: f[i + 1],
        parents: f[i + 2].split(' ').filter(Boolean),
        author: [f[i + 3], f[i + 4], f[i + 5]],
        committer: [f[i + 6], f[i + 7], f[i + 8]],
        message: f[i + 9],
      });
    return all;
  }

  /** Per commit the files with one of `texts` in them (of several lines: with one of the lines). */
  private async grep(
    commits: string[],
    texts: string[],
    under: string[] = [],
  ): Promise<Map<string, Set<string>>> {
    const out = new Map<string, Set<string>>();
    for (let i = 0; i < commits.length; i += BATCH) {
      const found = await this.git
        .run(
          this.dir,
          [
            'grep',
            '-l',
            '-z',
            '-a',
            '-F',
            '-f',
            '-',
            ...commits.slice(i, i + BATCH),
            '--',
            ...under,
          ],
          { input: `${texts.join('\n')}\n` },
        )
        .catch((e: unknown) => {
          // git says "found nothing" with code 1
          if (e instanceof GitError && e.code === 1) return '';
          throw e;
        });
      for (const hit of found.split('\0').filter(Boolean)) {
        const at = hit.indexOf(':');
        const commit = hit.slice(0, at);
        out.set(commit, (out.get(commit) ?? new Set()).add(hit.slice(at + 1)));
      }
    }
    return out;
  }

  /** Makes `c` again when its parents, files or message change; its author, committer and dates stay. */
  private async again(c: Commit): Promise<void> {
    const parents: string[] = [];
    for (const p of c.parents)
      parents.push(
        this.old.has(p)
          ? (this.made.get(p) ?? p)
          : // a scrub takes the value out by itself
            c.message.trim() === SCRUB_MESSAGE
            ? p
            : await this.base(p),
      );
    const tree = await this.tree(c.id, c.tree);
    const message = this.renamed(replaceAll(c.message, this.texts));
    if (
      tree === c.tree &&
      message === c.message &&
      parents.every((p, i) => p === c.parents[i])
    )
      return;
    const [an, ae, ad] = c.author;
    const [cn, ce, cd] = c.committer;
    this.made.set(
      c.id,
      await this.commit(tree, parents, message, {
        GIT_AUTHOR_NAME: an,
        GIT_AUTHOR_EMAIL: ae,
        GIT_AUTHOR_DATE: `@${ad}`,
        GIT_COMMITTER_NAME: cn,
        GIT_COMMITTER_EMAIL: ce,
        GIT_COMMITTER_DATE: `@${cd}`,
      }),
    );
  }

  /**
   * What the first unsent commit goes on top of: the sent commit, or when that holds the value a scrub of it. A merge
   * reads what was taken out of a page from the scrub's own commit, to keep a colleague's change from bringing it back;
   * taken out by a job's commit it would not know.
   */
  private async base(sent: string): Promise<string> {
    const known = this.bases.get(sent);
    if (known) return known;
    const was = (
      await this.git.run(this.dir, ['rev-parse', `${sent}^{tree}`])
    ).trim();
    const tree = await this.tree(sent, was);
    const on =
      tree === was ? sent : await this.commit(tree, [sent], SCRUB_MESSAGE);
    this.bases.set(sent, on);
    return on;
  }

  private async commit(
    tree: string,
    parents: string[],
    message: string,
    env: Record<string, string> = {},
  ): Promise<string> {
    const out = await this.git.run(
      this.dir,
      [
        '-c',
        'i18n.commitEncoding=UTF-8',
        'commit-tree',
        tree,
        ...parents.flatMap((p) => ['-p', p]),
        '-F',
        '-',
      ],
      { env, input: message },
    );
    return out.trim();
  }

  /** The commit's files without the value, in texts and names, and with the commits they name as they are now. */
  private async tree(commit: string, was: string): Promise<string> {
    const { git, dir } = this;
    const files = (
      await git.run(dir, ['ls-tree', '-r', '-z', '--full-tree', commit])
    )
      .split('\0')
      .filter(Boolean)
      .map((e) => {
        const tab = e.indexOf('\t');
        const [mode, , id] = e.slice(0, tab).split(' ');
        return { mode, id, path: e.slice(tab + 1) };
      });
    const taken = new Set(files.map((f) => f.path.toLowerCase()));
    const gone: string[] = [];
    const put: { mode: string; id: string; path: string }[] = [];
    for (const f of files) {
      const id = f.mode.startsWith('100')
        ? await this.blob(commit, f.path, f.id)
        : f.id;
      const to = this.freeName(f.path, taken);
      if (to !== f.path) gone.push(f.path);
      if (to !== f.path || id !== f.id)
        put.push({ mode: f.mode, id, path: to });
    }
    if (!put.length) return was;
    const none = '0'.repeat(was.length);
    const next = await withPrivateIndex(
      git,
      dir,
      'shellie-scrub-index',
      commit,
      async (env) => {
        await git.run(dir, ['update-index', '-z', '--index-info'], {
          env,
          input: [
            ...gone.map((p) => `0 ${none}\t${p}\0`),
            ...put.map((p) => `${p.mode} ${p.id}\t${p.path}\0`),
          ].join(''),
        });
      },
    );
    // a name that is a file here and a folder there would push one of them out
    const count = async (tree: string) =>
      (await git.run(dir, ['ls-tree', '-r', '-z', '--name-only', tree])).split(
        '\0',
      ).length;
    if (gone.length && (await count(next)) !== files.length + 1)
      throw new Error('A file would be lost by the scrub of its name');
    return next;
  }

  /** The path with each value in a name replaced, as the scrub of the files does; `-2`, `-3`… when it is taken. */
  private freeName(p: string, taken: Set<string>): string {
    if (!scrubsName(p)) return p;
    const [top, ...rest] = p.split('/');
    const to = [top, ...rest.map((s) => replaceAll(s, this.names))].join('/');
    if (to === p) return p;
    const dot = to.lastIndexOf('.');
    const cut = dot > to.lastIndexOf('/') ? dot : to.length;
    let free = to;
    for (let n = 2; taken.has(free.toLowerCase()); n++)
      free = `${to.slice(0, cut)}-${n}${to.slice(cut)}`;
    taken.add(free.toLowerCase());
    return free;
  }

  /** The file's content as the new commit holds it: an id git has. */
  private async blob(commit: string, p: string, id: string): Promise<string> {
    const value =
      scrubsText(p) && (this.withValue.get(commit)?.has(p) ?? false);
    const names =
      this.isRecord(p) && (this.withId.get(commit)?.has(p) ?? false);
    if (!value && !names) return id;
    const known = names ? undefined : this.blobs.get(id);
    if (known) return known;
    const { git, dir } = this;
    // left alone by the scrub of the files too, which counts it as skipped
    if (
      Number((await git.run(dir, ['cat-file', '-s', id])).trim()) >
      MAX_SCRUB_FILE
    )
      return id;
    const text = await git.run(dir, ['cat-file', 'blob', id], {
      encoding: 'latin1',
    });
    let next = value ? replaceAll(text, this.texts.map(asBytes)) : text;
    if (names) next = this.renamedIn(next);
    const made =
      next === text
        ? id
        : (
            await git.run(dir, ['hash-object', '-w', '--stdin'], {
              encoding: 'latin1',
              input: next,
            })
          ).trim();
    if (!names) this.blobs.set(id, made);
    return made;
  }

  /** The brain's own records, which name commits (`lastSyncCommit`, what a long read was written from). */
  private isRecord = (p: string) => /^brain\/[^/]+\.json$/.test(p);

  /** `text` with the full ids of commits made again replaced. */
  private renamed = (text: string) =>
    text.replace(/\b[0-9a-f]{40}\b/g, (c) => this.made.get(c) ?? c);

  /** A record's JSON with the commits it names as they are now; an agent may have written one short. */
  private renamedIn = (json: string) =>
    json.replace(/"([0-9a-f]{7,40})"/g, (was, c: string) => {
      const id =
        this.made.get(c) ??
        [...this.made].find(([old]) => old.startsWith(c))?.[1];
      return id ? `"${id}"` : was;
    });

  /**
   * Puts the branch (from `head`; null: it stays) and the refs on the new commits, all or none, with the records on
   * disk. The brain's files are as the last commit has them, but for those records.
   */
  private async move(
    head: string | null,
    kept: string[],
    aside: string[],
  ): Promise<void> {
    const { git, dir } = this;
    const now = head && this.made.get(head);
    const pairs: [ref: string, old: string][] = [
      ...kept.map((c): [string, string] => [KEPT, c]),
      ...aside.map((c): [string, string] => [ASIDE, c]),
    ];
    const refs = (from: (c: string) => string, to: (c: string) => string) =>
      [
        ...(now ? [`update HEAD ${to(head)} ${from(head)}`] : []),
        ...pairs
          .filter(([, c]) => this.made.has(c))
          .flatMap(([under, c]) => [
            `update ${under}${to(c)} ${to(c)}`,
            `delete ${under}${from(c)} ${from(c)}`,
          ]),
      ].join('\n') + '\n';
    const was = (c: string) => c;
    const is = (c: string) => this.made.get(c) ?? c;
    const update = (input: string) =>
      git.run(dir, ['update-ref', '-m', SCRUB_MESSAGE, '--stdin'], { input });

    const changed = now
      ? (
          await git.run(dir, [
            'diff-tree',
            '-r',
            '-z',
            '--name-only',
            '--no-renames',
            head,
            now,
          ])
        )
          .split('\0')
          .filter(Boolean)
      : [];
    const undo: (() => Promise<unknown>)[] = [];
    try {
      for (const p of changed.filter(this.isRecord)) {
        const file = absPath(dir, p);
        const text = await fs.readFile(file, 'latin1').catch(() => null);
        const next = text && this.renamedIn(text);
        if (!next || next === text) continue;
        undo.push(() => fs.writeFile(file, text, 'latin1'));
        await fs.writeFile(file, next, 'latin1');
      }
      await update(refs(was, is));
      undo.push(() => update(refs(is, was)));
      // the index follows for those files only: what a person staged stays
      if (changed.length)
        await git.run(
          dir,
          [
            '--literal-pathspecs',
            'reset',
            '-q',
            '--pathspec-from-file=-',
            '--pathspec-file-nul',
          ],
          { input: changed.join('\0') },
        );
    } catch (e) {
      for (const back of undo.reverse())
        await back().catch((r: unknown) =>
          console.error(
            '[brain] a scrub could not be put back',
            r instanceof Error ? r.name : '',
          ),
        );
      throw e;
    }
  }
}
