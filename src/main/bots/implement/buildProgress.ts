import path from 'node:path';
import { clip, oneLine } from '../../../shared/text';
import { toolUseOf } from '../progress';

/** What a page has room for. */
export const STEP_MAX = 120;

/** Programs whose next words say what they do; of any other only the name is told. */
const RUNNERS =
  /^(npm|npx|pnpm|yarn|bun|node|git|dotnet|cargo|go|make|mvn|mvnw|gradle|gradlew|python3?|ruby|bundle|composer|docker|shellie)$/;
/** A word of a subcommand or a script's name. A value looks otherwise nearly always: it has digits, signs or capitals. */
const PLAIN = /^[a-z][a-z:-]{0,29}$/;

/** Commands that only prepare the next one. */
const BEFORE = ['cd', 'export', 'set', 'source', '.'];

type Word = { text: string; quoted: boolean };

/**
 * The words of the first command at `from`, and where the next one begins. `end` is null from where it cannot be told
 * without being a shell: an open quote, an escape, a command within a command, text for a command on the next lines.
 */
function wordsAt(
  s: string,
  from: number,
): { words: Word[]; end: number | null } {
  const words: Word[] = [];
  let word: Word | null = null;
  const close = () => {
    if (word) words.push(word);
    word = null;
  };
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    // `2>&1` is one word.
    if (/[;|\n]/.test(c) || (c === '&' && s[i - 1] !== '>')) {
      close();
      while (/[;|&\s]/.test(s[i] ?? '')) i++;
      return { words, end: i };
    }
    if (/\s/.test(c)) {
      close();
      continue;
    }
    // In `$'…'` a quote can be escaped.
    if (/[\\`(){}]/.test(c) || /^(<<|\$['"])/.test(s.slice(i, i + 2)))
      return { words, end: null };
    word ??= { text: '', quoted: false };
    if (c === '"' || c === "'") {
      const to = s.indexOf(c, i + 1);
      const inside = to < 0 ? null : s.slice(i + 1, to);
      if (inside === null || (c === '"' && /[\\`]|\$\(/.test(inside)))
        return { words, end: null };
      word.quoted = true;
      word.text += inside;
      i = to;
    } else word.text += c;
  }
  close();
  return { words, end: s.length };
}

/**
 * The program of a command and at most two plain words after it; null when that is not sure. The rest may hold a secret
 * and is never told.
 */
function commandWords(command: string): string | null {
  let at = 0;
  while (at < command.length) {
    const { words, end } = wordsAt(command, at);
    const first = words.findIndex((w) => !/^\w+\+?=/.test(w.text));
    // `KEY= value` is a slip for `KEY=value` as often as it is meant.
    if (words.some((w, i) => (first < 0 || i < first) && w.text.endsWith('=')))
      return null;
    if (first < 0 || BEFORE.includes(words[first].text)) {
      if (end === null) return null;
      at = end;
      continue;
    }
    const [{ text, quoted }, ...rest] = words.slice(first);
    const program = text.replace(/^.*\//, '');
    if (quoted || !/^[a-z][\w.-]{0,29}$/i.test(program)) return null;
    if (!RUNNERS.test(program)) return program;
    const next = rest.slice(0, 2);
    const stop = next.findIndex((w) => w.quoted || !PLAIN.test(w.text));
    return [
      program,
      ...(stop < 0 ? next : next.slice(0, stop)).map((w) => w.text),
    ].join(' ');
  }
  return null;
}

/** The file as a page names it: inside one of the worktrees, else null. */
function inWorktrees(file: unknown, worktrees: string[]): string | null {
  if (typeof file !== 'string') return null;
  const at = file.replaceAll('\\', '/');
  for (const w of worktrees) {
    const root = `${w.replaceAll('\\', '/').replace(/\/+$/, '')}/`;
    if (at.startsWith(root)) {
      const rel = path.posix.normalize(at.slice(root.length));
      return rel.startsWith('..') ? null : rel;
    }
  }
  return null;
}

/**
 * What a line of the builder's or the reviewer's output says it is doing, in plain words for a page; null when the line
 * starts nothing. Files are named by their path in the task's worktrees, any other place is not named.
 */
export function buildStepOf(line: string, worktrees: string[]): string | null {
  let used: ReturnType<typeof toolUseOf>;
  try {
    used = toolUseOf(JSON.parse(line));
  } catch {
    return null;
  }
  if (!used || used.done) return null;
  const { tool, input } = used;
  const file = inWorktrees(
    input.file_path ?? input.filePath ?? input.notebook_path,
    worktrees,
  );
  const say = (words: string) => clip(oneLine(words), STEP_MAX);
  switch (tool) {
    case 'read':
      return say(file ? `Reading ${file}` : 'Reading');
    case 'edit':
    case 'multiedit':
    case 'notebookedit':
    case 'write':
    case 'apply_patch':
      return say(file ? `Editing ${file}` : 'Writing');
    case 'grep':
    case 'glob':
      return 'Searching the code';
    case 'bash':
    case 'powershell': {
      const words =
        typeof input.command === 'string' ? commandWords(input.command) : null;
      return say(words ? `Running ${words}` : 'Running a command');
    }
    case 'task':
    case 'agent':
      return 'Handing a part to a helper';
    default:
      return null;
  }
}
