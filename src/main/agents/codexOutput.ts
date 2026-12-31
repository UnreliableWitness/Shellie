import { AGENTS } from '../../shared/agents';
import { NOT_SIGNED_IN, OUT_OF_USAGE } from '../brain/jobReason';

const NAME = AGENTS.codex.tab;

/**
 * What a closed run has no tool for: a command, an edit of Codex's own, the web, a helper. Seeing one means that a
 * limit did not hold.
 */
const OWN_TOOLS = [
  'command_execution',
  'file_change',
  'web_search',
  'collab_tool_call',
];
const REASON_MAX = 300;

type CodexLine = {
  type?: unknown;
  thread_id?: unknown;
  message?: unknown;
  error?: { message?: unknown } | null;
  item?: { type?: unknown; text?: unknown } | null;
} | null;

const lineOf = (raw: string): CodexLine => {
  // A login shell's profile may print too.
  if (!raw.trimStart().startsWith('{')) return null;
  try {
    return JSON.parse(raw) as CodexLine;
  } catch {
    return null;
  }
};

export type CodexListener = {
  take: (line: string) => void;
  readonly session: string | null;
  /** The last thing the agent said. */
  readonly text: string;
  /** Null when the turn completed. */
  readonly failed: string | null;
  /** It failed because the plan is used up. */
  readonly limit: boolean;
  /** It did something a closed run may not. */
  readonly broke: string | null;
};

/** Follows what `codex exec --json` prints, line by line. */
export function codexListener(): CodexListener {
  let session: string | null = null;
  let text = '';
  let isDone = false;
  let problem = '';
  let broke: string | null = null;
  const isLimit = () => !isDone && OUT_OF_USAGE.test(problem);
  return {
    take(raw) {
      const e = lineOf(raw);
      if (!e) return;
      if (e.type === 'thread.started' && typeof e.thread_id === 'string')
        session = e.thread_id;
      if (OWN_TOOLS.includes(String(e.item?.type)))
        broke = `${NAME} used a tool of its own, so Shellie stopped it`;
      // An item of type `error` is only a warning: the turn goes on after it.
      if (
        e.type === 'item.completed' &&
        e.item?.type === 'agent_message' &&
        typeof e.item.text === 'string'
      )
        text = e.item.text;
      if (e.type === 'turn.completed') isDone = true;
      // Said for a connection it tries again too, so only the end of the turn tells whether it failed.
      const said = e.type === 'turn.failed' ? e.error?.message : e.message;
      if (
        (e.type === 'turn.failed' || e.type === 'error') &&
        typeof said === 'string'
      )
        problem = said.trim();
    },
    get session() {
      return session;
    },
    get text() {
      return text;
    },
    get failed() {
      if (isDone) return null;
      if (!isLimit() && NOT_SIGNED_IN.test(problem))
        return `${NAME} is not signed in on this computer`;
      return `${NAME} stopped${problem && `: ${problem.slice(0, REASON_MAX)}`}`;
    },
    get limit() {
      return isLimit();
    },
    get broke() {
      return broke;
    },
  };
}
