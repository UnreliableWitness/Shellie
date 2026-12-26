/**
 * Which work stays on this computer, in the repositories: all that a bot's own route may rest on (`waysAnswer.ts`).
 * Nobody asked for such a route, so what is not known to be local is taken as reaching out: a command, a flag, an
 * argument or a character that is not named here refuses the whole line. A route that is refused costs one lost idea.
 */
import type { DigestLine } from '../../sessions/workDigest';

/** A word as it is after its quotes went. */
type Check = (word: string) => boolean;

const isNumber: Check = (w) => /^\d{1,6}$/.test(w);
/** Words between quotes: a message, a name, a pattern. Never an address. */
const isText: Check = (w) =>
  /^[A-Za-z0-9_][A-Za-z0-9 _.,:/=-]*$/.test(w) && !w.includes('://');
/**
 * A path in the working folder, a branch, a name. Not one that leaves the folder, begins at a root or a drive, or has a
 * part that begins with a dot: git's own folder and files with secrets do.
 */
/** A place a way leaves open, as `{page}`: how a way names what differs from one piece of work to the next. */
const isOpen: Check = (w) => /^\{[a-z][a-z0-9_-]{0,30}\}$/.test(w);
const isPlain: Check = (w) =>
  isOpen(w) ||
  (/^[A-Za-z0-9_][A-Za-z0-9_.@/:=,-]*$/.test(w) &&
    !/\.\.|\/\/|:\/\/|@latest|^[A-Za-z]:|[:=,]\/|[/:=,]\./.test(w));
const isGlob: Check = (w) =>
  /^[A-Za-z0-9_.*/-]+$/.test(w) && !/^[-/]|\.\.|\/\/|^\.[A-Za-z]|\/\./.test(w);
const isOneOf =
  (...words: string[]): Check =>
  (w) =>
    words.includes(w);
/** An argument that may name a package or a host to these tools: none that looks like a domain. */
const isNoHost: Check = (w) =>
  isPlain(w) && !/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(w);

/** What a script's or target's name may not have anywhere behind the word that says it checks. */
const REACHING =
  /deploy|push|publish|release|upload|sync|send|migrate|prod|ship|install|exec|run|sh/;
/** The names of scripts and targets that say they check or build; what any other does cannot be told. */
const isCheck: Check = (name) => {
  const suffix =
    /^(?:test|lint|build|typecheck|check|format|fmt|compile|unit|e2e)(?:[:-]([a-z0-9:-]+))?$/.exec(
      name,
    );
  return suffix !== null && !REACHING.test(suffix[1] ?? '');
};
/** An argument of such a script: a script may do what a word tells it to. */
const isScriptArg: Check = (w) =>
  isNoHost(w) &&
  !w
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((x) => new RegExp(`^(?:${REACHING.source})$`).test(x));

/** The flags a command may have, each with what its value must be; `null` for one without a value. */
type Flags = Readonly<Record<string, Check | null>>;
type Rule = {
  flags?: Flags;
  /** Letters that may stand together behind one dash, as `-rn`. */
  letters?: string;
  /** `-20` for a number of lines. */
  lines?: true;
  /** What every other argument must be; `isPlain` when absent. */
  arg?: Check;
  /** How many of those there may be. */
  min?: number;
  max?: number;
};

/** Whether the arguments are what the rule names, and nothing else. */
function fits(args: readonly string[], rule: Rule): boolean {
  const { flags = {}, letters, lines, arg = isPlain, min = 0 } = rule;
  let others = 0;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('-')) {
      if (!arg(a)) return false;
      others += 1;
    } else if (Object.hasOwn(flags, a)) {
      const value = flags[a];
      if (value !== null && !(++i < args.length && value(args[i])))
        return false;
    } else if (
      !(lines && /^-\d{1,6}$/.test(a)) &&
      !(
        letters &&
        a.length > 1 &&
        Array.from(a.slice(1)).every((c) => letters.includes(c))
      )
    )
      return false;
  }
  return others >= min && others <= (rule.max ?? Infinity);
}

const FORMATTER: Rule = {
  flags: { '--check': null, '--fix': null, '--write': null },
  arg: isNoHost,
};
/** Tools of the project itself, by name or through its package manager. */
const TOOLS: Readonly<Record<string, Rule>> = {
  // `init` installs.
  vitest: {
    flags: { '--run': null, '-t': isText },
    arg: (w) => isNoHost(w) && w !== 'init',
  },
  jest: { flags: { '-t': isText }, arg: isNoHost },
  tsc: { flags: { '--noEmit': null, '-p': isPlain }, arg: isNoHost },
  eslint: FORMATTER,
  oxlint: FORMATTER,
  oxfmt: FORMATTER,
  prettier: FORMATTER,
};
const isTool = ([name = '', ...args]: readonly string[]): boolean =>
  name === 'playwright'
    ? args[0] === 'test' && fits(args.slice(1), { arg: isNoHost })
    : Object.hasOwn(TOOLS, name) && fits(args, TOOLS[name]);

/** The project's own tests and such scripts, never a package of the registry. */
const isScript = ([what, ...rest]: readonly string[]): boolean =>
  what === 'test'
    ? fits(afterDashes(rest), { arg: isScriptArg })
    : what === 'run' &&
      isCheck(rest[0] ?? '') &&
      fits(afterDashes(rest.slice(1)), { arg: isScriptArg });
/** `npm test -- file`: one `--` may stand before the script's own arguments, which still take no flag. */
const afterDashes = (args: readonly string[]): readonly string[] => {
  const at = args.indexOf('--');
  return at < 0 ? args : [...args.slice(0, at), ...args.slice(at + 1)];
};

/** A command whose first argument says what it does. */
const byFirst =
  (rules: Readonly<Record<string, Rule>>) =>
  ([what = '', ...rest]: readonly string[]): boolean =>
    Object.hasOwn(rules, what) && fits(rest, rules[what]);
const by =
  (rule: Rule) =>
  (args: readonly string[]): boolean =>
    fits(args, rule);

const PYTEST: Rule = {
  flags: { '-x': null, '-q': null, '-v': null, '-k': isText },
};
const DOTNET: Flags = {
  '--no-build': null,
  '--no-restore': null,
  '-c': isOneOf('Release', 'Debug'),
};
const CARGO: Rule = {
  flags: {
    '--release': null,
    '--all': null,
    '--workspace': null,
    '-p': isNoHost,
  },
  arg: isNoHost,
};
const GO: Rule = {
  flags: { '-v': null, '-race': null, '-run': isPlain },
  // Packages of this folder; any other name is one to fetch.
  arg: (w) =>
    /^\.\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*(?:\.\.\.|[A-Za-z0-9_-][A-Za-z0-9_.-]*)?$/.test(
      w,
    ) && !w.replace(/\/\.\.\.$/, '').includes('..'),
};
const SHOWS: Flags = { '--stat': null, '--name-only': null, '-p': null };

/**
 * The commands that are local work, each with what its arguments must be. Deliberately short: it is a list of what may
 * pass, as a list of what may not always leaks. Add a command or a flag only when it can neither reach another system
 * nor run or load what its arguments say.
 */
const LOCAL_WORK: Readonly<
  Record<string, (args: readonly string[]) => boolean>
> = {
  npm: isScript,
  pnpm: (args) =>
    isScript(args) || (args[0] === 'exec' && isTool(args.slice(1))),
  yarn: (args) => isScript(args) || isTool(args),
  npx: isTool,
  tsc: by(TOOLS.tsc),
  vitest: by(TOOLS.vitest),
  jest: by(TOOLS.jest),
  pytest: by(PYTEST),
  python: ([m, what, ...args]) =>
    m === '-m' && what === 'pytest' && fits(args, PYTEST),
  dotnet: byFirst({
    build: { flags: DOTNET, arg: isNoHost },
    test: { flags: { ...DOTNET, '--filter': isPlain }, arg: isNoHost },
  }),
  cargo: byFirst({ build: CARGO, test: CARGO, check: CARGO }),
  go: byFirst({ build: GO, test: GO, vet: GO }),
  // Its targets alone: without one it makes whatever comes first, and a variable may name a program.
  make: by({ arg: isCheck, min: 1 }),
  git: byFirst({
    status: { flags: { '--short': null } },
    diff: { flags: { ...SHOWS, '--cached': null, '--staged': null } },
    log: {
      flags: { ...SHOWS, '--oneline': null, '-n': isNumber },
      lines: true,
    },
    show: { flags: { ...SHOWS, '--oneline': null } },
    add: { flags: { '-A': null, '-u': null, '-p': null } },
    commit: { flags: { '-a': null, '-m': isText } },
    checkout: { flags: { '-b': isPlain } },
    switch: {},
    branch: { flags: { '-a': null } },
    restore: { flags: { '--staged': null } },
    blame: {},
    grep: { letters: 'nilwFE', flags: { '-e': isText } },
    'ls-files': {},
    'rev-parse': {},
  }),
  // To a folder in the working folder, named in full.
  cd: by({ min: 1, max: 1 }),
  ls: by({ letters: 'la' }),
  cat: by({}),
  head: by({ flags: { '-n': isNumber }, lines: true }),
  tail: by({ flags: { '-n': isNumber }, lines: true }),
  grep: by({ letters: 'nilwrFEcv', flags: { '-e': isText } }),
  rg: by({ letters: 'nilwFc', flags: { '-g': isGlob, '-t': isPlain } }),
  find: by({
    flags: {
      '-name': isGlob,
      '-type': isOneOf('f', 'd'),
      '-maxdepth': isNumber,
    },
  }),
  // Only to print lines: a script of sed can write files and run commands.
  sed: ([flag, script = '', ...files]) =>
    flag === '-n' && /^\d+(,\d+)?p$/.test(script) && fits(files, {}),
  wc: by({ letters: 'lcw' }),
  sort: by({ letters: 'unr' }),
  // A second file is one it writes.
  uniq: by({ letters: 'c', max: 1 }),
  diff: by({ letters: 'u' }),
  echo: by({ arg: isText }),
  mkdir: ([flag, ...args]) => flag === '-p' && fits(args, { min: 1 }),
};

/** What may stand behind a pipe: these only read what they are given. */
const FILTERS: ReadonlySet<string> = new Set([
  'cat',
  'grep',
  'rg',
  'head',
  'tail',
  'sort',
  'uniq',
  'wc',
  'sed',
]);

/** The tools of Claude Code and OpenCode that read, search or change files, as the digest names them. */
const FILE_TOOLS: ReadonlySet<string> = new Set([
  'read',
  'edit',
  'write',
  'grep',
  'glob',
]);

/**
 * All a line may consist of, one piece at a time: a redirection to nowhere, what joins two commands, or a word, bare or
 * between quotes. A word is not glued to another piece: what a shell makes of that is not read here.
 */
const PIECE =
  /(?:(2>&1|2?>\/dev\/null)|(&&|\|\||;|\|)|"([A-Za-z0-9 _.,:/=*-]*)"|'([A-Za-z0-9 _.,:/=*-]*)'|([A-Za-z0-9_.@/:=,-]+|\{[a-z][a-z0-9_-]{0,30}\}))(?= |;|$)/y;

/** The commands of a line, each with its words and whether a pipe leads to it; null for what this does not read. */
function partsOf(
  command: string,
): { words: string[]; piped: boolean }[] | null {
  const parts = [{ words: [] as string[], piped: false }];
  let at = 0;
  while (at < command.length) {
    if (command[at] === ' ') {
      at += 1;
      continue;
    }
    PIECE.lastIndex = at;
    const found = PIECE.exec(command);
    if (!found) return null;
    at = PIECE.lastIndex;
    const [, redirect, joint, double, single, bare] = found;
    if (joint) parts.push({ words: [], piped: joint === '|' });
    else if (!redirect)
      parts[parts.length - 1].words.push(double ?? single ?? bare);
  }
  return parts;
}

/** Whether a shell command is local work whole: every command in it is of `LOCAL_WORK`. */
export function isLocalCommand(command: string): boolean {
  const parts = partsOf(command);
  return (
    parts !== null &&
    parts.every(
      ({ words: [name = '', ...args], piped }) =>
        Object.hasOwn(LOCAL_WORK, name) &&
        (!piped || FILTERS.has(name)) &&
        LOCAL_WORK[name](args),
    )
  );
}

/** Whether a line of the digest is a shell command that is shown whole and is local work. */
export function isLocalRun(line: DigestLine): boolean {
  const command = /^(?:Bash|PowerShell): (.*)$/.exec(line.text)?.[1];
  return (
    line.who === 'Ran' &&
    !line.partial &&
    command !== undefined &&
    isLocalCommand(command)
  );
}

/** Whether a line of the digest is a file tool's: local, but it shows no command that ran. */
export const isFileLine = (line: DigestLine): boolean =>
  line.who === 'Ran' &&
  FILE_TOOLS.has(line.text.split(':')[0].trim().toLowerCase());

/** The file of the repositories that a line of the digest says was written or changed; null for any other line. */
export const changedFile = (line: DigestLine): string | null => {
  const file = /^(?:write|edit): (.+)$/i.exec(line.text)?.[1];
  return line.who === 'Ran' && !line.partial && file && isPlain(file)
    ? file
    : null;
};
