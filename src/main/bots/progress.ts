/**
 * What a line of a bot run's output says the agent is doing, for the person who watches: plain words, and the brain
 * page or file it opened. The run's folder holds `item.md`, `items.md`, `brain/` and `repos/` (see `prepareRun`).
 */
type BotStep = { step: string; read: string | null };

/** The path inside the run's folder; null for anything outside it. */
function inWork(p: unknown): string | null {
  if (typeof p !== 'string' || p === '') return null;
  const s = p.replaceAll('\\', '/');
  const at = s.lastIndexOf('/work/');
  if (at >= 0) return s.slice(at + '/work/'.length);
  return s.startsWith('/') || /^\w:\//.test(s) ? null : s.replace(/^\.\//, '');
}

const where = (rel: string | null): 'brain' | 'code' | 'items' | null =>
  rel === null
    ? null
    : rel.startsWith('brain')
      ? 'brain'
      : rel.startsWith('repos')
        ? 'code'
        : rel.startsWith('items.md')
          ? 'items'
          : null;

export type AgentLine = {
  type?: unknown;
  /** OpenCode: one tool call a line. */
  part?: {
    tool?: unknown;
    state?: { status?: unknown; input?: Record<string, unknown> };
  };
  /** Claude Code: a message whose content holds the tool calls. */
  message?: { content?: unknown };
  /** Codex: a call of one of Shellie's tools, when it starts and when it is done. */
  item?: {
    type?: unknown;
    server?: unknown;
    tool?: unknown;
    arguments?: unknown;
  };
};

/** Shellie's file tools, which Codex has, by the name the other agents have for the same. */
const SAME_TOOL: Record<string, string> = {
  read_file: 'read',
  list_files: 'glob',
  search_files: 'grep',
  write_file: 'write',
  edit_file: 'edit',
};

/** The tool call of a line, whichever agent printed it: the tool's name in lower case and what it was given. */
export function toolUseOf(e: AgentLine): {
  tool: string;
  input: Record<string, unknown>;
  /** The line came when the tool was done, as OpenCode's own lines do. */
  done?: boolean;
} | null {
  if (e.type === 'tool_use' && typeof e.part?.tool === 'string')
    return {
      tool: e.part.tool,
      input: e.part.state?.input ?? {},
      done: ['completed', 'error'].includes(String(e.part.state?.status)),
    };
  if (e.item?.type === 'mcp_tool_call' && e.item.server === 'shellie') {
    const tool = String(e.item.tool);
    return {
      tool: SAME_TOOL[tool] ?? tool,
      input: (e.item.arguments ?? {}) as Record<string, unknown>,
      done: e.type === 'item.completed',
    };
  }
  if (e.type !== 'assistant' || !Array.isArray(e.message?.content)) return null;
  const calls = (
    e.message.content as { type?: unknown; name?: unknown; input?: unknown }[]
  ).filter((c) => c?.type === 'tool_use' && typeof c.name === 'string');
  const last = calls.at(-1);
  return last
    ? {
        tool: (last.name as string).toLowerCase(),
        input: (last.input ?? {}) as Record<string, unknown>,
      }
    : null;
}

export function stepOf(line: string): BotStep | null {
  let e: AgentLine;
  try {
    e = JSON.parse(line) as typeof e;
  } catch {
    return null;
  }
  const used = toolUseOf(e);
  if (!used) return null;
  const { tool, input } = used;
  const rel = inWork(
    input.filePath ?? input.file_path ?? input.path ?? input.folder,
  );
  switch (tool) {
    case 'read': {
      if (rel === null) return null;
      if (rel === 'item.md')
        return { step: 'Reading the work item', read: null };
      if (rel === 'items.md')
        return { step: 'Looking for similar items', read: null };
      if (rel.startsWith('brain/'))
        return {
          step: `Reading the brain: ${rel.slice('brain/'.length)}`,
          read: rel,
        };
      if (rel.startsWith('repos/'))
        return { step: `Reading ${rel.slice('repos/'.length)}`, read: rel };
      return null;
    }
    case 'grep':
    case 'glob':
    case 'list': {
      const w = where(rel);
      return {
        step:
          w === 'brain'
            ? 'Searching the brain'
            : w === 'items'
              ? 'Looking for similar items'
              : 'Searching the code',
        read: null,
      };
    }
    case 'write':
    case 'edit':
      return { step: 'Writing what it found', read: null };
    default:
      return null;
  }
}
