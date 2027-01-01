import { AGENTS } from '../../shared/agents';
import { CODEX_USED_UP, OUT_OF_USAGE } from '../brain/jobReason';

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
/** What Codex does itself with the servers there are; it calls that a tool of the server `codex`. */
const LISTS = ['list_mcp_resources', 'list_mcp_resource_templates'];
/**
 * How Codex begins when nobody is signed in, or no longer (0.180.0). Only its beginning counts: the rest can quote
 * what a server said of something else.
 */
const NOT_SIGNED_IN =
  /^(unexpected status 401\b|exceeded retry limit, last status: 401\b|not logged in|your access token could not be refreshed)/i;
const REASON_MAX = 300;

type CodexLine = {
  type?: unknown;
  thread_id?: unknown;
  message?: unknown;
  error?: { message?: unknown } | null;
  item?: {
    type?: unknown;
    text?: unknown;
    server?: unknown;
    tool?: unknown;
  } | null;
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

/** What an item says that a closed run may not do; null for all else. */
function brokenBy(
  item: NonNullable<CodexLine>['item'],
  hasTools: boolean,
): string | null {
  if (OWN_TOOLS.includes(String(item?.type)))
    return `${NAME} used a tool of its own, so Shellie stopped it`;
  // A computer can have settings for everyone on it, and those can name servers.
  if (
    item?.type === 'mcp_tool_call' &&
    !(item.server === 'shellie' && hasTools) &&
    !(item.server === 'codex' && LISTS.includes(String(item.tool)))
  )
    return `${NAME} used a tool that is not Shellie’s, so Shellie stopped it`;
  return null;
}

export type CodexListener = {
  take: (line: string) => void;
  readonly session: string | null;
  /** The last thing the agent said. */
  readonly text: string;
  /** Null when the turn completed. */
  readonly failed: string | null;
  /** It failed because the plan is used up. */
  readonly limit: boolean;
  /** The last it said is that it tries to connect again. */
  readonly isWaiting: boolean;
  /** It did something a closed run may not. */
  readonly broke: string | null;
};

/** Follows what `codex exec --json` prints, line by line. `hasTools`: the run was given Shellie's tools. */
export function codexListener(hasTools: boolean): CodexListener {
  let session: string | null = null;
  let text = '';
  let isDone = false;
  let problem = '';
  let isWaiting = false;
  let broke: string | null = null;
  const isLimit = () =>
    !isDone && (OUT_OF_USAGE.test(problem) || CODEX_USED_UP.test(problem));
  return {
    take(raw) {
      const e = lineOf(raw);
      if (!e) return;
      if (e.type === 'thread.started' && typeof e.thread_id === 'string')
        session = e.thread_id;
      broke ??= brokenBy(e.item, hasTools);
      // An item of type `error` is only a warning: the turn goes on after it.
      if (
        e.type === 'item.completed' &&
        e.item?.type === 'agent_message' &&
        typeof e.item.text === 'string'
      )
        text = e.item.text;
      if (e.type === 'turn.completed') isDone = true;
      // Said for a connection it tries again too: what comes after it tells that it is back.
      const isError = e.type === 'error' || e.type === 'turn.failed';
      const said = e.type === 'error' ? e.message : e.error?.message;
      if (!isError) problem = '';
      else if (typeof said === 'string') problem = said.trim();
      isWaiting = e.type === 'error' && problem.startsWith('Reconnecting...');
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
    get isWaiting() {
      return isWaiting;
    },
    get broke() {
      return broke;
    },
  };
}
