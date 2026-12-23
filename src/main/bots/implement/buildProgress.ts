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

/** The program of a command and at most two plain words after it. The rest may hold a secret and is never told. */
function commandWords(command: string): string | null {
  const parts = command
    .split(/&&|\|\||[;|\n]/)
    .map((p) => p.trim().split(/\s+/))
    // Going to a folder and setting a variable is not what is run.
    .map((words) => {
      const at = words.findIndex((w) => !/^\w+=/.test(w));
      return at < 0 ? [] : words.slice(at);
    })
    .filter((w) => w[0] && !['cd', 'export', 'set', 'source'].includes(w[0]));
  const [first = '', ...rest] = parts[0] ?? [];
  const program = first.replace(/^.*[\\/]/, '');
  if (!/^[\w.-]{1,30}$/.test(program)) return null;
  if (!RUNNERS.test(program)) return program;
  const end = rest.slice(0, 2).findIndex((w) => !PLAIN.test(w));
  return [program, ...rest.slice(0, end < 0 ? 2 : end)].join(' ');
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
  if (!used) return null;
  const { tool, input } = used;
  const file = inWorktrees(input.file_path ?? input.notebook_path, worktrees);
  const say = (words: string) => clip(oneLine(words), STEP_MAX);
  switch (tool) {
    case 'read':
      return say(file ? `Reading ${file}` : 'Reading');
    case 'edit':
    case 'multiedit':
    case 'notebookedit':
    case 'write':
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
