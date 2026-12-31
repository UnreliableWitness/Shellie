import path from 'node:path';
import { z } from 'zod';
import { READ_FLAGS } from '../brain/share/gitUtil';
import { isInside, toRel } from '../paths';
import { GIT_MISSING } from '../services/gitBinary';
import {
  GitAbortedError,
  GitClient,
  GitError,
  GitTimeoutError,
} from '../services/GitClient';
import { CHARS_MAX, Refused, stopIf, tool, type Tool } from './fileTools';
import { closedOf, judge, realDisk, type FolderRules } from './folderRules';
import { gitFolderOf } from './gitFolder';

const TIME_MS = 30_000;
const WORDS_MAX = 500;
/** Windows takes about 32,000 characters for a whole command. */
const ALL_CHARS_MAX = 24_000;
const FORMAT_MAX = 500;
/** The same on Windows: git knows this name there too. */
const NOTHING = '/dev/null';

/** What the value of an option has to be, and the whole option as an example. */
type Value = { fits: RegExp; example: string; more?: string };
/** An option by its whole name; null when it takes no value. */
type Options = Record<string, Value | null>;

const number = (example: string): Value => ({ fits: /^\d{1,6}$/, example });
const day = (example: string): Value => ({
  fits: /^\d{4}-\d\d-\d\d$/,
  example,
});
/**
 * Placeholders that only tell of the commit. Those for a signature start a program. One `%` is needed at least: git
 * takes a text without it as the name of a format, and the settings of a repository can add names.
 */
const FORMAT =
  /^(?=[^]*%)(?:[^%\p{Cc}]|%(?:[HhPpsbBn%]|[ac][nedisIt]|[ac]r))+$/u;
const format = (example: string): Value => ({
  fits: FORMAT,
  example,
  more: 'At least one of these has to be in it, and no others: %H %h %P %p %an %ae %ad %as %ai %aI %at %ar, the same with %c for who committed (%cn %cd and so on), %s %b %B %n %%.',
});

const CHANGES: Options = {
  '--stat': null,
  '--shortstat': null,
  '--numstat': null,
  '--summary': null,
  '--name-only': null,
  '--name-status': null,
  '--patch': null,
  '-p': null,
  '--no-patch': null,
  '-s': null,
  '-U': { fits: /^\d{1,4}$/, example: '-U5' },
  '--unified': number('--unified=5'),
  '--no-renames': null,
  '--diff-filter': { fits: /^[ACDMRT]{1,6}$/, example: '--diff-filter=AD' },
};
const TEXT: Options = {
  '--oneline': null,
  '--format': format('--format=%h %ad %s'),
  '--pretty': format('--pretty=%h %ad %s'),
  '--date': {
    fits: /^(short|iso|iso-strict|relative|unix)$/,
    example: '--date=short',
    more: 'Also iso, iso-strict, relative and unix.',
  },
};
const LOG: Options = {
  '--reverse': null,
  '--merges': null,
  '--no-merges': null,
  '--first-parent': null,
  '-n': number('-n 5'),
  '-5': null,
  '--max-count': number('--max-count=5'),
  '--max-parents': number('--max-parents=0'),
  '--min-parents': number('--min-parents=2'),
  '--since': day('--since=2025-01-31'),
  '--until': day('--until=2025-01-31'),
};

type Command = {
  options: Options;
  /** How many commits it takes; for `diff`, `a..b` is two. */
  commits: { min: number; max: number };
  takesRange: boolean;
  takesPaths: boolean;
  /** Always added. */
  always: string[];
};

/** Nothing that a setting names is started, and a repository in this one is not looked into. */
const PLAIN_CHANGES = [
  '--no-ext-diff',
  '--no-textconv',
  '--submodule=short',
  '--no-color',
  // No file that puts the answer in an order of its own.
  `-O${NOTHING}`,
];
const PLAIN_COMMITS = [...PLAIN_CHANGES, '--no-mailmap', '--no-notes'];
/**
 * All that may be asked. `diff` needs two commits: to compare with the files as they are now, git runs the filters that
 * the settings name, and no option stops those. `status` is not here for the same reason.
 */
const COMMANDS = new Map<string, Command>([
  [
    'diff',
    {
      options: CHANGES,
      commits: { min: 2, max: 2 },
      takesRange: true,
      takesPaths: true,
      always: PLAIN_CHANGES,
    },
  ],
  [
    'log',
    {
      options: { ...CHANGES, ...TEXT, ...LOG },
      commits: { min: 0, max: 1 },
      takesRange: true,
      takesPaths: true,
      always: PLAIN_COMMITS,
    },
  ],
  [
    'show',
    {
      options: { ...CHANGES, ...TEXT },
      commits: { min: 0, max: 1 },
      takesRange: false,
      takesPaths: true,
      always: PLAIN_COMMITS,
    },
  ],
  [
    'rev-parse',
    {
      options: { '--short': null, '--verify': null },
      commits: { min: 1, max: 1 },
      takesRange: false,
      takesPaths: false,
      always: ['--verify'],
    },
  ],
]);

/** Settings that start a program, look beyond what was asked, or give the answer another form than the usual one. */
const SETTINGS = [
  'core.fsmonitor=false',
  `core.hooksPath=${NOTHING}`,
  'log.follow=false',
  'format.pretty=medium',
  'core.quotePath=false',
  // On a Mac git would spell the names it is given another way than it has them.
  'core.precomposeUnicode=false',
  'core.abbrev=auto',
  'log.date=default',
  'log.decorate=no',
  'log.abbrevCommit=false',
  'log.showRoot=true',
  'diff.renames=true',
  'diff.algorithm=default',
  'diff.context=3',
  'diff.interHunkContext=0',
  'diff.indentHeuristic=true',
  'diff.suppressBlankEmpty=false',
  'diff.relative=false',
  'diff.noPrefix=false',
  'diff.mnemonicPrefix=false',
  'diff.srcPrefix=a/',
  'diff.dstPrefix=b/',
  'diff.statNameWidth=0',
  'diff.statGraphWidth=0',
].flatMap((setting) => ['-c', setting]);

/** A word of the model in an answer, kept short. */
const quoted = (word: string): string =>
  JSON.stringify(word.length > 60 ? `${word.slice(0, 60)}…` : word);

/** Checks one option, and gives it as git gets it. */
function optionOf(name: string, { options }: Command, asked: string): string {
  const has = (option: string) => Object.hasOwn(options, option);
  // The short ones have their value right behind them.
  const short = /^(-[Un])(.*)$/s.exec(asked);
  const long = /^(--[^=]*)=(.*)$/s.exec(asked);
  const [, option = asked, value] =
    (short && has(short[1]!) ? short : long) ?? [];
  if (has('-5') && /^-\d{1,6}$/.test(asked) && !asked.includes('\n'))
    return asked;
  if (!has(option) || option === '-5')
    throw new Refused(
      `git ${name} does not take ${quoted(asked)} here. It takes: ${Object.entries(
        options,
      )
        .map(([o, v]) => v?.example ?? o)
        .join(', ')}.`,
    );
  const wanted = options[option];
  if (!wanted) {
    if (value === undefined) return asked;
    throw new Refused(`git ${name} takes ${option} without a value.`);
  }
  if (
    value === undefined ||
    value.length > FORMAT_MAX ||
    /[\r\n]/.test(value) ||
    !wanted.fits.test(value)
  )
    throw new Refused(
      `git ${name} takes ${option} in this form: ${wanted.example}.${wanted.more ? ` ${wanted.more}` : ''}`,
    );
  return asked;
}

const COMMIT = /^(?:HEAD|[\da-f]{4,64})(?:[~^]\d{0,4}){0,10}$/;
/**
 * The commit as git gets it. A hash can also be that of one file or folder, which git would show without a path, so git
 * is told that it has to be a commit.
 */
const asCommit = (commit: string): string => `${commit}^{commit}`;

/** The commits in a word: one, or the two ends of a range. */
function endsOf(name: string, command: Command, word: string): string[] {
  const ends = word.split('..');
  if (
    ends.length > 2 ||
    ends.some((end) => !COMMIT.test(end) || end.includes('\n'))
  )
    throw new Refused(
      `${quoted(word)} is not a commit that can be asked for here. Give a hash (4 characters or more, lower case) or HEAD, also as HEAD~3${
        command.takesRange ? ' or a..b' : ''
      }. A path comes after --${name === 'show' ? ', or as HEAD:wiki/a.md for the file as it was' : ''}.`,
    );
  if (ends.length === 2 && !command.takesRange)
    throw new Refused(
      `git ${name} takes one commit here, and not a range such as a..b.`,
    );
  return ends;
}

/** The commits asked for, one item for each word. */
function commitsOf(
  name: string,
  command: Command,
  words: string[],
): string[][] {
  const commits = words.map((word) => endsOf(name, command, word));
  const { min, max } = command.commits;
  const count = name === 'diff' ? commits.flat().length : commits.length;
  if (count < min || count > max)
    throw new Refused(
      name === 'diff'
        ? 'git diff needs two commits here, such as HEAD~1 HEAD. To see a file as it is now, use read_file.'
        : `git ${name} takes one commit here.`,
    );
  // The same as git's own, but it says so in the same words when there is none.
  return commits.length === 0 ? [['HEAD']] : commits;
}

const EXCLUDE = ':(exclude)';
/** A path to leave out only makes the answer smaller, so it has to be a plain one and nothing more. */
function excluded(asked: string): string {
  const pattern = asked.slice(EXCLUDE.length);
  if (
    pattern === '' ||
    /[\\\p{Cc}]/u.test(pattern) ||
    pattern.startsWith('/') ||
    pattern.split('/').includes('..')
  )
    throw new Refused(
      `${quoted(asked)} cannot be used. What is left out is a path from the start folder, with / between names: ":(exclude)sources/azure/".`,
    );
  return asked;
}

const nameOfOption = (option: string): string => option.replace(/=.*$/s, '');
const isText = (option: string): boolean =>
  Object.hasOwn(TEXT, nameOfOption(option));
/** The options that only choose commits. */
const isChoice = (option: string): boolean =>
  !isText(option) &&
  !Object.hasOwn(CHANGES, nameOfOption(option)) &&
  !option.startsWith('-U');
const isCount = (option: string): boolean =>
  /^(-n?\d+|--max-count=.*)$/.test(option);
/** Room for the names of all files in a long history. */
const NAMES_MAX = 16 * 1024 * 1024;
const ROUNDS_MAX = 10;

/** `closed` with a folder in place of its files when all that git named in it is closed, so that there are few. */
function byFolder(closed: ReadonlySet<string>, open: Iterable<string>) {
  const foldersOf = (file: string) =>
    [...file.matchAll(/\//g)].map((m) => file.slice(0, m.index));
  const hasOpen = new Set([...open].flatMap(foldersOf));
  return new Set(
    [...closed].map((f) => foldersOf(f).find((d) => !hasOpen.has(d)) ?? f),
  );
}

/** How to ask for less, when an answer was cut. */
function whenCut(name: string, options: string[]): string {
  const isShort = ['--stat', '--name-only', '--name-status', '--numstat'].some(
    (o) => options.includes(o),
  );
  if (!isShort) return 'Ask for fewer files, or use --stat first.';
  return `Ask for one folder, or use --shortstat or --diff-filter=D${name === 'log' ? ', or fewer commits with -n 5' : ''}.`;
}

/** What went wrong, without git's own text: that names real paths. */
function whyOf(e: unknown): unknown {
  if (e instanceof GitTimeoutError)
    return new Refused(
      `Stopped after ${TIME_MS / 1000} seconds. Ask for fewer files or commits.`,
    );
  if (e instanceof GitAbortedError)
    return new Refused('Stopped before it was done.');
  if (!(e instanceof GitError)) return e;
  if (e.stderr === GIT_MISSING) return new Refused(GIT_MISSING);
  if (/not a git repository/i.test(e.stderr))
    return new Refused('This folder has no git history.');
  return new Refused('Git could not do that.');
}
const isUnknown = (e: unknown): boolean =>
  e instanceof GitError &&
  /bad revision|unknown revision|single revision|bad object/i.test(e.stderr);

/**
 * Reads the history of the run's start folder. The words come from a model that may have read hostile text, and nobody
 * else holds this tool to the rules: only what is known here is passed on.
 */
export function gitTool(rules: FolderRules): Tool {
  const closed = closedOf(rules);
  const hasClosed = rules.closed?.some((c) => (c.read?.length ?? 0) > 0);
  const git = new GitClient();

  const allowed = async (asked: string, isFile = false): Promise<string> => {
    // What is closed in a folder, or is a file that git shows, is left out below.
    const j = isFile
      ? await judge(rules, 'read', asked, realDisk, closed)
      : await judge(
          { ...rules, isClosed: undefined },
          'read',
          asked,
          realDisk,
          [],
        );
    if (!j.ok) throw new Refused(j.why);
    return j.file;
  };
  /** The path from the start folder, with / between names. It is a name, and never a pattern. */
  const included = async (
    asked: string,
    base: string,
    isFile?: boolean,
  ): Promise<string> => {
    if (asked.startsWith(':') || asked.includes('*'))
      throw new Refused(
        `${quoted(asked)} cannot be used. Give a plain path or folder. Only what is left out can have a *: ":(exclude)wiki/old-*".`,
      );
    await allowed(asked, isFile);
    const whole = path.resolve(rules.base, asked);
    const from = [rules.base, base].find((folder) => isInside(folder, whole));
    if (from === undefined)
      throw new Refused('That is not in the folder whose history this is.');
    return toRel(from, whole) || '.';
  };

  /** One git command in the start folder, that reads its own repository and starts nothing else. */
  const run = (
    base: string,
    gitDir: string,
    args: string[],
    signal: AbortSignal | undefined,
    // A character takes at most 3 bytes.
    outputMax = 3 * CHARS_MAX + 3,
  ): Promise<string> =>
    git.run(base, ['--no-pager', ...READ_FLAGS, ...SETTINGS, ...args], {
      timeoutMs: TIME_MS,
      outputMax,
      signal,
      // What a model asks wrongly is no failure of Shellie.
      timed: false,
      withoutGitEnv: true,
      env: {
        // Named outright, so git does not look for a repository in the folders above.
        GIT_DIR: gitDir,
        GIT_WORK_TREE: base,
        GIT_CONFIG_GLOBAL: NOTHING,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_OPTIONAL_LOCKS: '0',
        GIT_NO_LAZY_FETCH: '1',
        // For a git that does not know the line above: there is no such protocol.
        GIT_ALLOW_PROTOCOL: 'none',
        // Its errors are told apart by their words.
        LC_ALL: 'C',
        LANGUAGE: '',
      },
    });

  return tool(
    'git_read',
    [
      'Reads the git history of the start folder. It changes nothing.',
      'args are the words after "git", each on its own and without shell quotes: ["diff", "--stat", "3f2a9c1", "HEAD", "--", "wiki/", ":(exclude)sources/azure/"].',
      'It takes diff (always two commits), log, show (one commit, or a file as it was: ["show", "3f2a9c1:wiki/a.md"]) and rev-parse.',
      'A commit is a hash or HEAD, also as HEAD~3 or a..b. Paths come after --.',
      `An answer is at most ${CHARS_MAX} characters: use --stat first when much may have changed. --stat shortens long paths; --name-only gives them whole.`,
    ].join(' '),
    z.strictObject({
      args: z
        .array(z.string())
        .max(WORDS_MAX)
        .describe('For example ["log", "--format=%h %s", "3f2a9c1..HEAD"].'),
    }),
    async ({ args }, signal) => {
      stopIf(signal);
      if (args.reduce((sum, a) => sum + a.length + 3, 0) > ALL_CHARS_MAX)
        throw new Refused('That is too long. Ask for fewer paths at a time.');
      const [name = '', ...rest] = args;
      const command = COMMANDS.get(name);
      if (!command)
        throw new Refused(
          `The first word has to be one of: ${[...COMMANDS.keys()].join(', ')}.`,
        );
      const end = rest.indexOf('--');
      const words = end < 0 ? rest : rest.slice(0, end);
      const paths = end < 0 ? [] : rest.slice(end + 1);
      const options: string[] = [];
      const others: string[] = [];
      for (let i = 0; i < words.length; i++) {
        const word = words[i]!;
        if (!word.startsWith('-')) others.push(word);
        // The one option whose value may be a word of its own.
        else if (word === '-n' && /^\d+$/.test(words[i + 1] ?? ''))
          options.push(optionOf(name, command, `-n${words[++i]}`));
        else options.push(optionOf(name, command, word));
      }
      /** A file as it was, `<commit>:<path>`. */
      const file =
        name === 'show' ? others.find((w) => w.includes(':')) : undefined;
      if (file !== undefined && (end >= 0 || words.length > 1))
        throw new Refused(
          'git show takes a file as it was alone, without options or paths: ["show", "HEAD~1:wiki/a.md"].',
        );
      const colon = file?.indexOf(':') ?? -1;
      const commits = commitsOf(
        name,
        command,
        file === undefined ? others : [file.slice(0, colon)],
      );
      if (end >= 0 && !command.takesPaths)
        throw new Refused(`git ${name} takes no paths here.`);

      const base = await allowed('.');
      const wanted: string[] = [];
      for (const p of paths)
        wanted.push(
          p.startsWith(EXCLUDE)
            ? excluded(p)
            : `:(literal)${await included(p, base)}`,
        );
      let asked = commits.map((ends) => ends.map(asCommit).join('..'));
      const fileName =
        file === undefined
          ? null
          : await included(file.slice(colon + 1), base, true);
      if (fileName === '.') throw new Refused('Give the path of a file.');
      const found = await gitFolderOf(base);
      if ('why' in found) throw new Refused(found.why);
      const { gitDir } = found;

      /** The full hash of a commit; null when there is none. */
      const hashOf = (commit: string): Promise<string | null> =>
        run(
          base,
          gitDir,
          ['rev-parse', '--verify', asCommit(commit)],
          signal,
        ).then(
          (hash) => hash.trim(),
          (e: unknown) => {
            if (isUnknown(e)) return null;
            throw whyOf(e);
          },
        );
      /** Git says the same for each of these. */
      const sayWhatIsMissing = async (): Promise<void> => {
        if (!(await hashOf('HEAD')))
          throw new Refused(
            'There are no commits yet, or the current branch cannot be read.',
          );
        for (const commit of commits.flat())
          if (!(await hashOf(commit)))
            throw new Refused(`There is no such commit here: ${commit}.`);
      };
      if (fileName !== null) {
        // Behind a plain hash the name is only a name, also when it ends like something that git knows.
        const hash = await hashOf(commits[0]![0]!);
        if (hash === null) await sayWhatIsMissing();
        asked = [`${hash}:${fileName}`];
      }
      const fail = async (e: unknown): Promise<never> => {
        if (!isUnknown(e)) throw whyOf(e);
        await sayWhatIsMissing();
        throw file === undefined
          ? whyOf(e)
          : new Refused('There is no such file at that commit.');
      };
      /**
       * What is closed among the files that the answer would show, as paths to leave out. Git tells which files those are
       * and `judge` says of each whether it is closed, until git names none: git's own patterns do not know look-alike
       * letters, and a name can be a file in one commit and a folder in another.
       */
      const closedFiles = async (): Promise<string[]> => {
        const isShown = new Map<string, boolean>();
        const shut = new Set<string>();
        for (let round = 0; round < ROUNDS_MAX; round++) {
          const out = [
            ...byFolder(
              shut,
              [...isShown].flatMap(([f, yes]) => (yes ? [f] : [])),
            ),
          ].map((f) => `:(exclude,literal)${f}`);
          if (out.join('').length > ALL_CHARS_MAX / 2)
            throw new Refused(
              'Too many files here are closed. Ask for one folder.',
            );
          const names = await run(
            base,
            gitDir,
            [
              name,
              ...command.always,
              // Without a file another commit comes in its place, so then all of them count.
              ...options.filter((o) => isChoice(o) && !(round && isCount(o))),
              ...(name === 'diff' ? [] : ['--format=', '-m']),
              '--no-renames',
              '--name-only',
              '-z',
              ...asked,
              '--',
              ...wanted,
              ...out,
            ],
            signal,
            NAMES_MAX,
          ).catch(fail);
          if (names.length >= NAMES_MAX / 3)
            throw new Refused('That is too much. Ask for fewer commits.');
          const leftOut = new Set(shut);
          let isNew = false;
          for (const f of names.split('\0')) {
            // Git has the name in a form that it cannot be told, such as one that is not valid text.
            if (leftOut.has(f))
              throw new Refused(
                'A closed file here has a name that git cannot leave out. Ask for other files or folders.',
              );
            if (f === '' || isShown.has(f)) continue;
            const { ok } = await judge(rules, 'read', f, realDisk, closed);
            isShown.set(f, ok);
            if (ok) continue;
            shut.add(f);
            isNew = true;
          }
          if (!isNew) return out;
        }
        throw new Refused(
          'Too many files here are closed. Ask for one folder.',
        );
      };
      const showsFiles =
        fileName === null &&
        command.takesPaths &&
        (name !== 'log' || options.some((o) => !isChoice(o) && !isText(o)));
      const out =
        showsFiles && (hasClosed || rules.isClosed) ? await closedFiles() : [];
      const said = await run(
        base,
        gitDir,
        [
          name,
          ...command.always,
          ...options,
          ...asked,
          // Without it git may take a word for a file.
          ...(command.takesPaths ? ['--', ...wanted, ...out] : []),
        ],
        signal,
      ).catch(fail);
      // Of a folder it would list the names.
      if (fileName !== null) {
        const kind = await run(
          base,
          gitDir,
          ['cat-file', '-t', ...asked],
          signal,
        ).catch(fail);
        if (kind.trim() !== 'blob')
          throw new Refused('Give the path of a file.');
      }
      const less =
        out.length > 0
          ? '\n\nSome files are closed to you and are left out.'
          : '';
      if (file !== undefined && said.includes('\0'))
        throw new Refused('That file is not text.');
      if (said === '')
        return {
          text: `${
            file === undefined
              ? 'Git has nothing to tell: no commit or change fits this.'
              : 'The file is empty.'
          }${less}`,
        };
      if (said.length <= CHARS_MAX) return { text: said + less };
      const how =
        file === undefined
          ? `. ${whenCut(name, options)}`
          : ': the file is longer.';
      return {
        text: `${said.slice(0, CHARS_MAX)}\n\nCut after ${CHARS_MAX} characters${how}${less}`,
      };
    },
  );
}
