import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AgentToolSchema, type AgentTool } from '../../shared/agentTools';
import type { Interval } from '../../shared/time';
import { writeAtomic } from '../fsRetry';
import type { AgentRunOf, runWithInput } from '../services/prSummary';

const AgentRunSchema = z.object({
  id: z.string(),
  tool: AgentToolSchema,
  /** The agent's session: what the run cost is found by it, and so whose hours these are. */
  session: z.string(),
  /** When the agent worked, in epoch ms: more than one stretch when the computer slept in between. */
  at: z.array(z.tuple([z.number(), z.number()])).min(1),
  /** The build of the Implementer it worked on. Its task's own agent time holds these hours too. */
  build: z
    .object({
      id: z.string(),
      bot: z.string(),
      project: z.string(),
      taskId: z.string(),
    })
    .optional(),
  /** A person waited for its answer. */
  asked: z.boolean().optional(),
});
/** One run of an agent that Shellie started without a tab, written when it ended. */
export type AgentRun = z.infer<typeof AgentRunSchema>;

const FILE = /^runs-\d{4}-\d{2}\.jsonl$/;

/** Every such run, a line each in a file per month, never trimmed: it is what a company invoices from. */
export class AgentRunStore {
  private runs: AgentRun[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly dir: string,
    private readonly changed: () => void = () => {},
  ) {}

  /** Not waited for at a launch: what is added meanwhile is kept after it. */
  load(): Promise<void> {
    const done = this.read();
    this.queue = done.catch(() => undefined);
    return done;
  }

  private async read(): Promise<void> {
    const names = await fs.readdir(this.dir).catch((e: unknown) => {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    });
    const found: AgentRun[] = [];
    for (const name of names.filter((f) => FILE.test(f)).sort()) {
      const file = path.join(this.dir, name);
      const text = await fs.readFile(file, 'utf8');
      const lines = text.split('\n').filter((l) => l.trim() !== '');
      for (const line of lines)
        try {
          found.push(AgentRunSchema.parse(JSON.parse(line)));
        } catch {
          // A line cut by a crash; the rest of the file still counts.
        }
      // So that the next line starts on its own.
      if (text !== '' && !text.endsWith('\n'))
        await writeAtomic(file, `${lines.join('\n')}\n`);
    }
    this.runs = [...found, ...this.runs];
    if (found.length > 0) this.changed();
  }

  all(): readonly AgentRun[] {
    return this.runs;
  }

  add(run: AgentRun): Promise<void> {
    this.runs.push(run);
    const month = new Date(run.at[0]![0]).toISOString().slice(0, 7);
    const write = async () => {
      await fs.mkdir(this.dir, { recursive: true });
      await fs.appendFile(
        path.join(this.dir, `runs-${month}.jsonl`),
        `${JSON.stringify(run)}\n`,
      );
    };
    const done = this.queue.then(write, write);
    this.queue = done.catch(() => undefined);
    this.changed();
    return done;
  }
}

const BEAT_MS = 30_000;
/** This long without a beat: the computer slept, and so did the agent. */
const SLEPT_MS = 5 * 60_000;

/** Claude Code's and OpenCode's name for it, in the events they print. Inside a text the quotes would be escaped. */
const SESSION = /"(?:session_id|sessionID)":\s?"([^"\\]+)"/;

type Run = typeof runWithInput;

/** Starts agents as `run` does, and has `add` write down the time of each that says whose it is (`o.agent`). */
export function agentClock(d: {
  run: Run;
  add: (run: AgentRun) => void;
  now?: () => number;
}): {
  run: Run;
  /** Shellie quits: what still runs ends with it, and counts until now. */
  close: () => void;
} {
  const now = d.now ?? Date.now;
  const open = new Set<() => void>();

  const begin = (of: AgentRunOf) => {
    let heard: string | null = null;
    let from = now();
    let last = from;
    const at: Interval[] = [];
    const beat = () => {
      const t = now();
      // A clock can be put back too.
      if (t - last >= SLEPT_MS || t < last) {
        if (last > from) at.push([from, last]);
        from = t;
      }
      last = t;
    };
    const timer = setInterval(beat, BEAT_MS);
    const end = () => {
      if (!open.delete(end)) return;
      clearInterval(timer);
      beat();
      if (last > from) at.push([from, last]);
      const session = heard ?? of.session?.() ?? null;
      // Without a session it made no request: it cost nothing and is nobody's.
      if (session === null || at.length === 0) return;
      d.add({
        id: randomUUID(),
        tool: of.tool,
        session,
        at,
        ...(of.build && { build: of.build }),
        ...(of.asked && { asked: true }),
      });
    };
    open.add(end);
    return {
      end,
      hear: (text: string) => {
        heard ??= SESSION.exec(text)?.[1] ?? null;
      },
    };
  };

  return {
    run: async (cmd, o) => {
      if (!o.agent || o.signal?.aborted) return d.run(cmd, o);
      const clock = begin(o.agent);
      try {
        return await d.run(cmd, {
          ...o,
          onLine: (line) => {
            clock.hear(line);
            o.onLine?.(line);
          },
        });
      } finally {
        clock.end();
      }
    },
    close: () => {
      for (const end of open) end();
    },
  };
}

/** `list` without the time that is in `out`. */
export function without(list: Interval[], out: Interval[]): Interval[] {
  let left = list;
  for (const [from, to] of out)
    left = left.flatMap(([s, e]): Interval[] =>
      e <= from || s >= to
        ? [[s, e]]
        : [
            ...(s < from ? [[s, from] as Interval] : []),
            ...(e > to ? [[to, e] as Interval] : []),
          ],
    );
  return left;
}

/** A task's agent time without that of its builds, which are the bot's hours. */
export const withoutBuilds = (
  time: Record<AgentTool, Interval[]>,
  taskId: string,
  runs: readonly AgentRun[],
): Record<AgentTool, Interval[]> => {
  const built = runs.flatMap((r) => (r.build?.taskId === taskId ? r.at : []));
  return built.length === 0
    ? time
    : {
        'claude-code': without(time['claude-code'], built),
        'copilot-cli': without(time['copilot-cli'], built),
        opencode: without(time.opencode, built),
      };
};
