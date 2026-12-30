/**
 * Git's answers to questions that rarely change (a folder's remotes, its top folder, a branch's commit), kept with a
 * stamp of the files they come from. One git process costs about 100 ms on Windows, and the same few questions were
 * asked tens of thousands of times a week. An answer is given again only while every file it depends on is as it was
 * just before git was asked; anything out of the ordinary (a bare repository, a reftable, an unreadable file) has no
 * stamp, and git is asked every time.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { gitCommand } from './gitBinary';
import { gitHomes, homeDriveAnswers } from './gitHomes';

/** Answers kept at most; past it everything is forgotten and asked again. */
const MAX_KEPT = 2000;

type Place = { gitDir: string; commonDir: string; stamp: string };

const errorCode = (e: unknown) => (e as NodeJS.ErrnoException).code ?? '';
const GONE = new Set(['ENOENT', 'ENOTDIR']);

/** A file as it is now; `-` when there is none, null when that cannot be told. Git replaces files by a rename. */
async function fileStamp(file: string): Promise<string | null> {
  try {
    const s = await fs.stat(file, { bigint: true });
    return `${s.ino}:${s.mtimeNs}:${s.ctimeNs}:${s.size}`;
  } catch (e) {
    return GONE.has(errorCode(e)) ? '-' : null;
  }
}

/** A loose ref's text; `-` when there is none (a folder of refs is none either), null when that cannot be told. */
async function refText(file: string): Promise<string | null> {
  try {
    return (await fs.readFile(file, 'utf8')).trim();
  } catch (e) {
    const code = errorCode(e);
    return GONE.has(code) || code === 'EISDIR' ? '-' : null;
  }
}

/**
 * A ref file as it is now, by its text and its stamp: a ref that went elsewhere and came back while git ran (a rebase
 * leaves the branch and returns to it) has the same text, and git may have answered for the moment between. For a ref
 * that is not there, the folder it would be made in says whether it came and went.
 */
async function refStamp(file: string): Promise<string | null> {
  const stamp = await fileStamp(file);
  const text = await refText(file);
  if (stamp === null || text === null) return null;
  if (stamp !== '-' && text !== '-') return `${text} ${stamp}`;
  // Only under refs/: the git folder itself changes with every look at the index, and no ref is made there by name.
  if (!/[\\/]refs[\\/]/.test(file)) return '-';
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    const made = await fileStamp(dir);
    if (made !== '-') return made && `- ${made}`;
    if (path.dirname(dir) === dir) return null;
  }
}

/** The stamps as one; null when one of them is not known. */
const joined = (parts: (string | null)[]): string | null =>
  parts.includes(null) ? null : parts.join('\n');

const allOf = async (parts: Promise<string | null>[]) =>
  joined(await Promise.all(parts));

/** The repository `cwd` is in, found as git does; null when it is not a plain checkout or worktree. */
async function locate(cwd: string): Promise<Place | null> {
  // These move the repository or its settings away from where they are looked for here.
  const { env } = process;
  if (env.GIT_DIR || env.GIT_WORK_TREE || env.GIT_COMMON_DIR || env.GIT_CONFIG)
    return null;
  try {
    if (!(await fs.stat(cwd)).isDirectory()) return null;
    // Where the folder really is: git looks up from there, not from a link to it.
    for (let dir = await fs.realpath(cwd); ; dir = path.dirname(dir)) {
      const dotGit = path.join(dir, '.git');
      const st = await fs.stat(dotGit, { bigint: true }).catch((e: unknown) => {
        if (GONE.has(errorCode(e))) return null;
        throw e;
      });
      if (!st) {
        // Inside a git folder or a bare repository: left to git.
        if ((await fileStamp(path.join(dir, 'HEAD'))) !== '-') return null;
        if (path.dirname(dir) === dir) return null;
        continue;
      }
      let gitDir = dotGit;
      if (!st.isDirectory()) {
        const m = /^gitdir: (.+?)\s*$/.exec(await fs.readFile(dotGit, 'utf8'));
        if (!m) return null;
        gitDir = path.resolve(dir, m[1]);
      }
      const common = await refText(path.join(gitDir, 'commondir'));
      if (common === null) return null;
      const commonDir = common === '-' ? gitDir : path.resolve(gitDir, common);
      const [head, reftable] = await Promise.all([
        fileStamp(path.join(gitDir, 'HEAD')),
        fileStamp(path.join(commonDir, 'reftable')),
      ]);
      // Git walks on past a `.git` that is no repository, and a reftable has no ref files to look at.
      if (head === null || head === '-' || reftable !== '-') return null;
      return {
        gitDir,
        commonDir,
        stamp: [dotGit, st.ino, gitDir, commonDir].join('\n'),
      };
    }
  } catch {
    return null;
  }
}

/** The git folder that the worktrees of a repository share, told without git; null when only git can tell. */
export const commonDirOf = async (cwd: string): Promise<string | null> =>
  (await locate(cwd))?.commonDir ?? null;

const uniq = (xs: (string | undefined)[]) => [
  ...new Set(xs.filter((x): x is string => !!x)),
];

/** The settings files of the user and of the computer, wherever git may read them; most do not exist. */
function sharedConfigs(): string[] {
  const { env } = process;
  const bin = path.dirname(gitCommand());
  return uniq([
    env.GIT_CONFIG_GLOBAL,
    env.GIT_CONFIG_SYSTEM,
    env.XDG_CONFIG_HOME && path.join(env.XDG_CONFIG_HOME, 'git', 'config'),
    ...gitHomes().flatMap((h) => [
      path.join(h, '.gitconfig'),
      path.join(h, '.config', 'git', 'config'),
    ]),
    ...(path.isAbsolute(bin)
      ? [
          path.join(bin, '..', 'etc', 'gitconfig'),
          path.join(bin, '..', '..', 'etc', 'gitconfig'),
        ]
      : []),
    ...(process.platform === 'win32'
      ? [env.ProgramData && path.join(env.ProgramData, 'Git', 'config')]
      : ['/etc/gitconfig']),
  ]);
}

/**
 * The files a settings file includes, whether or not their condition holds now; null when one cannot be told from
 * the text, or when a condition depends on more than the settings and the folder (`onbranch:`).
 */
export function includesOf(file: string, text: string): string[] | null {
  if (!/\[\s*include/i.test(text)) return [];
  const out: string[] = [];
  let including = false;
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    const header = /^\[([^\]]*)\]/.exec(line);
    if (header) {
      including = /^\s*include(if)?\b/i.test(header[1]);
      if (including && /onbranch:/i.test(header[1])) return null;
      line = line.slice(header[0].length).trim();
    }
    const m = including ? /^path\s*=\s*(.*)$/i.exec(line) : null;
    if (!m) continue;
    const value = m[1].replace(/^"(.*)"$/, '$1').replace(/\\\\/g, '/');
    if (!value || /["\\#;]|^%\(|^~[^/]/.test(value)) return null;
    if (value.startsWith('~/'))
      out.push(...gitHomes().map((h) => path.join(h, value.slice(2))));
    else out.push(path.resolve(path.dirname(file), value));
  }
  return out;
}

/** What each settings file includes, for the stamp it was read at. */
const included = new Map<string, { stamp: string; files: string[] | null }>();

async function configStamp(
  file: string,
  above: string[] = [],
): Promise<string | null> {
  if (above.includes(file)) return '';
  const stamp = await fileStamp(file);
  if (stamp === null || stamp === '-') return stamp;
  let known = included.get(file);
  if (known?.stamp !== stamp) {
    const text = await fs.readFile(file, 'utf8').catch(() => null);
    known = { stamp, files: text === null ? null : includesOf(file, text) };
    if (included.size > MAX_KEPT) included.clear();
    included.set(file, known);
  }
  if (known.files === null) return null;
  return allOf([
    Promise.resolve(stamp),
    ...known.files.map((f) => configStamp(f, [...above, file])),
  ]);
}

/** Every settings file git reads in the repository; null while the home drive does not answer. */
const configs = async (p: Place) =>
  (await homeDriveAnswers())
    ? allOf(
        [
          path.join(p.commonDir, 'config'),
          path.join(p.gitDir, 'config.worktree'),
          ...sharedConfigs(),
        ].map((f) => configStamp(f)),
      )
    : null;

const packed = (p: Place) => fileStamp(path.join(p.commonDir, 'packed-refs'));

/** What a ref's own file says; null for one that points at another ref. */
const plainRef = async (file: string) => {
  const stamp = await refStamp(file);
  return stamp?.startsWith('ref:') ? null : stamp;
};

/** `loose` and then packed-refs: packing writes that one first, so a ref just gone from its own file is seen in it. */
const thenPacked = async (p: Place, loose: Promise<string | null>) => {
  const own = await loose;
  return joined([own, await packed(p)]);
};

/** A full ref name (`refs/heads/x`). */
const fullRef = (p: Place, ref: string) =>
  thenPacked(p, plainRef(path.join(p.commonDir, ref)));

/** HEAD, and the commit of the branch it is on. */
async function headStamp(p: Place): Promise<string | null> {
  const file = path.join(p.gitDir, 'HEAD');
  const stamp = await fileStamp(file);
  const head = await refText(file);
  if (stamp === null || head === null || head === '-') return null;
  const on = /^ref: (refs\/heads\/.+)$/.exec(head)?.[1];
  if (!on) return head.startsWith('ref:') ? null : `${head} ${stamp}`;
  return allOf([Promise.resolve(`${head} ${stamp}`), fullRef(p, on)]);
}

/** Whatever git may take the short name `name` (`origin/main`, `main`) for. */
const shortRef = (p: Place, name: string) =>
  thenPacked(
    p,
    allOf([
      plainRef(path.join(p.gitDir, name)),
      ...['', 'tags/', 'heads/', 'remotes/'].map((k) =>
        plainRef(path.join(p.commonDir, 'refs', k, name)),
      ),
      plainRef(path.join(p.commonDir, 'refs', 'remotes', name, 'HEAD')),
    ]),
  );

/**
 * That a commit is still there: git only drops one by rewriting the packs or emptying the folder its loose file is
 * in. Not told for a clone that borrows another one's objects.
 */
async function objectStamp(p: Place, sha: string): Promise<string | null> {
  const objects = path.join(p.commonDir, 'objects');
  const borrowed = await fileStamp(path.join(objects, 'info', 'alternates'));
  if (borrowed !== '-') return null;
  return allOf([
    fileStamp(path.join(objects, 'pack')),
    fileStamp(path.join(objects, sha.slice(0, 2).toLowerCase())),
  ]);
}

/** Refs each worktree has of its own, not in the common folder. */
const OWN_REFS = /^refs\/(worktree|bisect|rewritten)(\/|$)/;

/**
 * Every loose ref at `file` (one ref, or a folder of them at any depth), by name, text and stamp, with the stamps of
 * the folders; null when one cannot be told or points at another ref. Git writes a ref by a rename into its folder,
 * which changes the folder's stamp too.
 */
async function refTree(file: string): Promise<string | null> {
  let st;
  try {
    st = await fs.stat(file, { bigint: true });
  } catch (e) {
    return GONE.has(errorCode(e)) ? plainRef(file) : null;
  }
  if (!st.isDirectory()) return plainRef(file);
  const names = await fs.readdir(file).catch(() => null);
  if (!names) return null;
  const parts = await Promise.all(
    names.sort().map(async (n) => {
      const inner = await refTree(path.join(file, n));
      return inner && `${n}\n${inner}`;
    }),
  );
  return joined([`d ${st.ino}:${st.mtimeNs}:${st.ctimeNs}`, ...parts]);
}

/** A `for-each-ref` format that names only refs and commits, never anything that depends on more (HEAD, upstream). */
const PLAIN_FORMAT = /^--format=(?:[^%]|%\((?:objectname|refname)\))*$/;

/** A `for-each-ref` pattern that is only a name in the common folder: no glob. */
const plainPattern = (p: string) =>
  p.startsWith('refs/') &&
  !OWN_REFS.test(p) &&
  isName(p.replace(/\/$/, '')) &&
  p.split('/').length > 2;

/** These move where git keeps an index, objects or more, away from what `--git-path` says without them. */
const PATH_ENV = [
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_GRAFT_FILE',
  'GIT_SHALLOW_FILE',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
];

/** A name that is only a name: no `~1`, `@{u}` or `:path`. HEAD and what ends in it points at another ref. */
const isName = (ref: string) =>
  /^[\w][\w./+-]*$/.test(ref) && !ref.includes('..') && !ref.endsWith('HEAD');

type Question = {
  stamp: (p: Place) => Promise<string | null>;
  /** The exit code (or words) of a "no" that is an answer too, not git failing. */
  no?: number | RegExp;
};

const WHERE = new Set([
  '--show-toplevel',
  '--git-common-dir',
  '--absolute-git-dir',
  '--git-dir',
  '--path-format=absolute --git-common-dir',
]);

/** What the answer to a git command depends on; null for a command that is always run. */
function questionOf(args: readonly string[]): Question | null {
  const [cmd, a, b, c] = args;
  const n = args.length;
  if (cmd === 'remote') {
    if (n === 1) return { stamp: configs };
    if (n === 3 && a === 'get-url' && !b.startsWith('-'))
      return { stamp: configs, no: 2 };
    return null;
  }
  if (cmd === 'config') {
    // a value read (`config [--local] [--bool|--int] [--get] <key>`), or 1 for none; never a write or anything else
    let i = 1;
    while (['--local', '--bool', '--int'].includes(args[i])) i++;
    if (args[i] === '--get') i++;
    const get = i === n - 1 && /^[\w-]+(\.[^=\s]*)?\.[\w-]+$/.test(args[i]);
    return get ? { stamp: configs, no: 1 } : null;
  }
  if (cmd === 'for-each-ref') {
    const patterns = args.slice(2);
    if (!PLAIN_FORMAT.test(a ?? '') || !patterns.length) return null;
    if (!patterns.every(plainPattern)) return null;
    return {
      stamp: (p) =>
        thenPacked(
          p,
          allOf(patterns.map((x) => refTree(path.join(p.commonDir, x)))),
        ),
    };
  }
  if (cmd === 'branch')
    return n === 2 && a === '--show-current'
      ? { stamp: (p) => refStamp(path.join(p.gitDir, 'HEAD')) }
      : null;
  if (cmd === 'rev-parse') {
    if (WHERE.has(args.slice(1).join(' '))) return { stamp: configs };
    // where a file of the git folder is: the folders and the settings (core.hooksPath), unless moved by the environment
    if (n === 3 && a === '--git-path' && /^[\w][\w./-]*$/.test(b))
      return {
        stamp: async (p) =>
          PATH_ENV.some((k) => process.env[k]) ? null : configs(p),
      };
    if (n === 2 && a === 'HEAD') return { stamp: headStamp };
    if (n !== 4 || a !== '--verify' || b !== '--quiet') return null;
    const ref = c.replace(/\^\{commit\}$/, '');
    if (/^[0-9a-f]{40}$/i.test(ref))
      return ref === c ? null : { stamp: (p) => objectStamp(p, ref) };
    return ref.startsWith('refs/') && isName(ref)
      ? { stamp: (p) => fullRef(p, ref), no: 1 }
      : null;
  }
  if (cmd === 'symbolic-ref' && n === 3 && a === '--short') {
    if (!/^refs\/remotes\/[\w.-]+\/HEAD$/.test(b)) return null;
    return {
      no: /is not a symbolic ref/i,
      stamp: async (p) => {
        const file = path.join(p.commonDir, b);
        const stamp = await refStamp(file);
        const text = await refText(file);
        const to = text && /^ref: refs\/remotes\/(.+)$/.exec(text)?.[1];
        // How short the name may be depends on what else has it.
        return to
          ? allOf([Promise.resolve(stamp), shortRef(p, to), configs(p)])
          : stamp;
      },
    };
  }
  if (cmd === 'rev-list' && n === 3 && a === '--count') {
    const base = /^(.+)\.\.HEAD$/.exec(b)?.[1];
    if (!base || !isName(base)) return null;
    return {
      stamp: (p) =>
        allOf([
          headStamp(p),
          shortRef(p, base),
          fileStamp(path.join(p.commonDir, 'shallow')),
        ]),
    };
  }
  return null;
}

const isNo = (q: Question, e: unknown): boolean => {
  const { code, stderr } = e as { code?: unknown; stderr?: unknown };
  return typeof q.no === 'number'
    ? code === q.no
    : q.no !== undefined && q.no.test(String(stderr));
};

type Kept = { stamp: string; answer: Promise<string>; settled: boolean };

export class GitAnswers {
  private readonly kept = new Map<string, Kept>();

  /**
   * `ask`'s answer to `git <args>` in `cwd`, or the kept one while nothing it depends on changed. Askers of one moment
   * share one git, unless `alone` (a call with its own time limit or signal, which must only stop its own).
   */
  async get(
    cwd: string,
    args: readonly string[],
    ask: () => Promise<string>,
    alone = false,
  ): Promise<string> {
    const q = questionOf(args);
    const place = q && (await locate(cwd));
    // Before git is asked: a change while it runs makes the next stamp differ.
    const own = place && (await q.stamp(place));
    if (!q || !place || own === null) return ask();
    const stamp = `${place.stamp}\n${own}`;
    const key = [path.resolve(cwd), ...args].join('\0');
    const had = this.kept.get(key);
    if (had?.stamp === stamp && (had.settled || !alone)) return had.answer;
    const made: Kept = { stamp, answer: ask(), settled: false };
    const keep = () => {
      if (this.kept.size >= MAX_KEPT) this.kept.clear();
      this.kept.set(key, made);
    };
    if (!alone) keep();
    made.answer.then(
      () => {
        made.settled = true;
        if (alone) keep();
      },
      (e: unknown) => {
        made.settled = true;
        if (!isNo(q, e)) {
          if (this.kept.get(key) === made) this.kept.delete(key);
        } else if (alone) keep();
      },
    );
    return made.answer;
  }
}

/**
 * What a worktree's `git status --branch` depends on besides its files: its branch, the base, the upstream and the
 * settings. Null when that cannot be told.
 */
export async function statusStamp(
  worktree: string,
  o: { branch: string; baseRef: string; upstream: string | null },
): Promise<string | null> {
  if (!isName(o.baseRef) || (o.upstream !== null && !isName(o.upstream)))
    return null;
  const p = await locate(worktree);
  if (!p) return null;
  return allOf([
    Promise.resolve(`${p.stamp}\n${o.branch}`),
    headStamp(p),
    shortRef(p, o.baseRef),
    o.upstream === null ? Promise.resolve('') : shortRef(p, o.upstream),
    fileStamp(path.join(p.commonDir, 'shallow')),
    fileStamp(path.join(p.commonDir, 'info', 'exclude')),
    configs(p),
  ]);
}

/**
 * What a worktree's lists of tracked, untracked and ignored files depend on besides the files themselves: its index
 * and the settings. Null when that cannot be told.
 */
export async function indexStamp(worktree: string): Promise<string | null> {
  if (process.env.GIT_INDEX_FILE) return null;
  const p = await locate(worktree);
  if (!p) return null;
  return allOf([
    Promise.resolve(p.stamp),
    fileStamp(path.join(p.gitDir, 'index')),
    fileStamp(path.join(p.commonDir, 'info', 'exclude')),
    configs(p),
  ]);
}
