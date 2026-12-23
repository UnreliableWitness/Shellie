import path from 'node:path';
import { COMMAND_MAX, SAID_MAX } from '../../../shared/buildLive';
import { clip, oneLine } from '../../../shared/text';
import { toolUseOf, type AgentLine } from '../progress';

/** What a page has room for. */
export const STEP_MAX = 120;

/** What an agent did or said, for the log of the build. */
export type AgentSaid = { kind: 'did' | 'said'; text: string };

/** The first line of a command, whole as far as there is room. The line comes masked; `hide` takes the folders out. */
export function shownCommand(
  command: string,
  hide: (text: string) => string = (t) => t,
): string {
  const lines = hide(command)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const first = oneLine(lines[0] ?? '');
  return clip(lines.length > 1 ? `${first} …` : first, COMMAND_MAX);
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

/** What a call of a tool does, in plain words; null for one that says nothing to a person. */
function stepWords(
  { tool, input }: { tool: string; input: Record<string, unknown> },
  worktrees: string[],
  hide: (text: string) => string,
): string | null {
  const at = input.file_path ?? input.filePath ?? input.notebook_path;
  const file = inWorktrees(at, worktrees);
  /** Such as its report, or the change it reviews: Shellie's own, beside the worktrees. */
  const other = typeof at === 'string' ? ' a file outside the worktrees' : '';
  const say = (words: string) => clip(oneLine(words), STEP_MAX);
  switch (tool) {
    case 'read':
      return say(file ? `Reading ${file}` : `Reading${other}`);
    case 'edit':
    case 'multiedit':
    case 'notebookedit':
    case 'write':
    case 'apply_patch':
      return say(file ? `Editing ${file}` : `Writing${other}`);
    case 'grep':
    case 'glob':
      return 'Searching the code';
    case 'bash':
    case 'powershell': {
      const command =
        typeof input.command === 'string'
          ? shownCommand(input.command, hide)
          : '';
      return command ? `Running ${command}` : 'Running a command';
    }
    case 'task':
    case 'agent':
      return 'Handing a part to a helper';
    default:
      return null;
  }
}

/** The report an agent says instead of writing it: nothing to read for a person, and the page shows what it holds. */
const isReport = (text: string): boolean => /^(```\w*\s*)?[{[]/.test(text);

/**
 * What a line of the builder's or the reviewer's output says it does, and its own words between that, for a page. The
 * line is masked already. Files are named by their path in the task's worktrees, any other place is not named, but in
 * a command, which is shown as it is but for the folders `hide` knows.
 */
export function agentSaid(
  line: string,
  worktrees: string[],
  hide: (text: string) => string = (t) => t,
): AgentSaid[] {
  let e: AgentLine & { part?: { text?: unknown } };
  try {
    e = JSON.parse(line) as typeof e;
  } catch {
    return [];
  }
  if (e === null || typeof e !== 'object') return [];
  const said = (text: unknown): AgentSaid[] => {
    const words = typeof text === 'string' ? text.trim() : '';
    return words === '' || isReport(words)
      ? []
      : [{ kind: 'said', text: clip(oneLine(hide(words)), SAID_MAX) }];
  };
  const did = (used: ReturnType<typeof toolUseOf>): AgentSaid[] => {
    const text = used && !used.done && stepWords(used, worktrees, hide);
    return text ? [{ kind: 'did', text }] : [];
  };
  if (e.type === 'text') return said(e.part?.text);
  if (e.type !== 'assistant') return did(toolUseOf(e));
  const { content } = e.message ?? {};
  if (!Array.isArray(content)) return [];
  // One message can hold words and several calls.
  return (content as ({ type?: unknown; text?: unknown } | null)[]).flatMap(
    (part) =>
      part?.type === 'text'
        ? said(part.text)
        : did(toolUseOf({ type: 'assistant', message: { content: [part] } })),
  );
}
