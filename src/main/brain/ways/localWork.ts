/**
 * Which work stays on this computer, in the repositories: all that a bot's own route may rest on (`waysAnswer.ts`).
 * Nobody asked for such a route, so what is not known to be local is taken as reaching out.
 */
import type { DigestLine } from '../../sessions/workDigest';

/** Any arguments. */
const ANY = (): boolean => true;
const oneOf =
  (...names: string[]) =>
  (args: readonly string[]): boolean =>
    names.includes(args[0]);
/** The names of scripts and targets that say they check or build; what any other does cannot be told. */
const isCheck = (name = ''): boolean =>
  /^(test|lint|build|typecheck|check|format|fmt|compile|unit|e2e)([:-]|$)/.test(
    name,
  );
/** The project's own tests and such scripts, never a package of the registry. */
const SCRIPTS = (args: readonly string[]): boolean =>
  args[0] === 'test' || (args[0] === 'run' && isCheck(args[1]));

/**
 * The commands that are local work, each with what its arguments must be. Deliberately short: it is a list of what may
 * pass, as a list of what may not always leaks. A route that needs another command is lost, which costs little; add one
 * only when it can neither reach another system nor run what its arguments say.
 */
export const LOCAL_WORK: Readonly<
  Record<string, (args: readonly string[]) => boolean>
> = {
  npm: SCRIPTS,
  pnpm: SCRIPTS,
  yarn: SCRIPTS,
  npx: (args) =>
    oneOf(
      'vitest',
      'jest',
      'tsc',
      'eslint',
      'oxlint',
      'oxfmt',
      'prettier',
    )(args) ||
    (args[0] === 'playwright' && args[1] === 'test'),
  // A file of the project or its tests; not code in an argument, nor what is piped in.
  node: (args) => args[0] === '--test' || /^[^-]/.test(args[0] ?? ''),
  tsc: ANY,
  vitest: ANY,
  jest: ANY,
  pytest: ANY,
  python: (args) => args[0] === '-m' && args[1] === 'pytest',
  dotnet: oneOf('build', 'test'),
  cargo: oneOf('build', 'test', 'check'),
  go: oneOf('build', 'test', 'vet'),
  // Its targets alone: without one it makes whatever comes first, and a variable may name a program.
  make: (args) => args.length > 0 && args.every(isCheck),
  // To a folder in the working folder, named in full.
  cd: (args) =>
    args.length === 1 && staysInside(args[0]) && !args[0].includes('~'),
  // Some of these can open or run another program.
  git: (args) =>
    !args.some((a) => /^(-O|--(open|output|ext-diff))/.test(a)) &&
    (oneOf(
      'status',
      'diff',
      'log',
      'show',
      'add',
      'commit',
      'checkout',
      'switch',
      'branch',
      'restore',
      'blame',
      'grep',
      'ls-files',
      'rev-parse',
    )(args) ||
      (args[0] === 'stash' && args[1] === 'list')),
  ls: ANY,
  cat: ANY,
  head: ANY,
  tail: ANY,
  grep: ANY,
  // `--pre` runs a program.
  rg: (args) => !args.some((a) => a.startsWith('--pre')),
  find: (args) => !args.some((a) => /^-(exec|ok|delete|fprint|fls)/.test(a)),
  // Only to print lines: a script of sed can write files and run commands.
  sed: ([flag, script = '', ...files]) =>
    flag === '-n' &&
    /^(\d+|\$)?(,(\d+|\$))?p$|^\/[^/]+\/p$/.test(script) &&
    !files.some((a) => a.startsWith('-')),
  wc: ANY,
  sort: (args) => !args.some((a) => /^(-\w*o|--(output|compress))/.test(a)),
  uniq: ANY,
  diff: ANY,
  echo: ANY,
};

/** The tools of Claude Code and OpenCode that read, search or change files, as the digest names them. */
const FILE_TOOLS: ReadonlySet<string> = new Set([
  'read',
  'edit',
  'write',
  'grep',
  'glob',
]);

/** What runs or hides a command in any of its places: a substitution, an escaped quote, a cut. */
const HIDES = /`|\$\(|\\["']|:\/\/|(…|\[…\])\s*$/;

type Part = { words: string[]; redirects: string[] };

/** The commands of a line with their words and the targets of their redirections; null for what this does not read. */
function partsOf(command: string): Part[] | null {
  const parts: Part[] = [{ words: [], redirects: [] }];
  let word: string | null = null;
  let isTarget = false;
  const endWord = () => {
    if (word === null) return;
    const part = parts[parts.length - 1];
    (isTarget ? part.redirects : part.words).push(word);
    word = null;
    isTarget = false;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    const rest = command.slice(i);
    if (c === '"' || c === "'") {
      const end = command.indexOf(c, i + 1);
      if (end < 0) return null;
      word = (word ?? '') + command.slice(i + 1, end);
      i = end;
    } else if (/\s/.test(c)) endWord();
    else if (c === '(' || c === ')' || c === '<') return null;
    else if (c === '{') {
      // One short name, never a block of commands.
      const block = /^\{[^{}\s;|&<>()"']*\}/.exec(rest)?.[0];
      if (!block) return null;
      word = (word ?? '') + block;
      i += block.length - 1;
    } else if (c === '}') return null;
    else if (c === '>' || rest.startsWith('&>')) {
      // The number of a stream belongs to the redirection.
      if (word !== null && /^\d$/.test(word)) word = null;
      endWord();
      if (isTarget) return null;
      const [mark] = /^&?>{1,2}(&\d)?/.exec(rest)!;
      i += mark.length - 1;
      // Into another stream of the same command.
      if (mark.includes('>&')) parts[parts.length - 1].redirects.push('&');
      else isTarget = true;
    } else if (/[;|&]/.test(c)) {
      endWord();
      if (isTarget) return null;
      if (command[i + 1] === c) i++;
      parts.push({ words: [], redirects: [] });
    } else word = (word ?? '') + c;
  }
  endWord();
  if (isTarget) return null;
  // After a last `;` or `&` stands nothing.
  if (parts.length > 1 && !parts[parts.length - 1].words.length) parts.pop();
  return parts;
}

/** Whether a path stays in the working folder. */
const staysInside = (target: string): boolean =>
  /^[^/\\~$%&-]/.test(target) &&
  !target.includes(':') &&
  !target.includes('$') &&
  !target.split(/[\\/]/).includes('..');

/** Whether a redirection stays in the working folder, goes into another stream or goes nowhere. */
const isRedirectInside = (target: string): boolean =>
  target === '&' || target === '/dev/null' || staysInside(target);

/** Whether a shell command is local work whole: every command in it is of `LOCAL_WORK`. */
export function isLocalCommand(command: string): boolean {
  if (HIDES.test(command)) return false;
  const parts = partsOf(command);
  return (
    parts !== null &&
    parts.every(({ words, redirects }) => {
      // A variable set for the command alone, of one plain word: another value may name a program or an address.
      const at = words.findIndex((w) => !/^\w+=\w*$/.test(w));
      const [name, ...args] = at < 0 ? [] : words.slice(at);
      if (name === undefined || !Object.hasOwn(LOCAL_WORK, name)) return false;
      if (name === 'echo' && redirects.length) return false;
      return LOCAL_WORK[name](args) && redirects.every(isRedirectInside);
    })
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
