import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BOT_KINDS, type BotPage } from '../../shared/bots';
import type { BotItem } from '../../shared/botTracker';
import { OUT_OF_USAGE } from '../brain/jobReason';
import { runWithInput } from '../agents/run';
import { CodexSessionReader, sessionRequests } from '../budget/codexSessions';
import { priceRecord } from '../ledger/price';
import { createPlatform } from '../platform';
import { priceBook } from '../pricing/priceBook';
import { KINDS } from '../pricing/requests';
import { GitClient } from '../services/GitClient';
import { realCodex } from '../test-helpers/codex';
import { agentCall } from './agentCall';
import { BotStore } from './BotStore';
import { prepareRun } from './prepare';
import { toolUseOf, type AgentLine } from './progress';
import { tryItem, type TriageDeps } from './triage';

/**
 * The same items triaged on Claude Code and on Codex, for a person to compare: real models on the person's own plans,
 * the engine as the app runs it, as tries. Nothing is posted: the tracker here only knows the item, and all that
 * writes throws. Never part of the suite:
 *
 *   SHELLIE_CODEX_TRIAL=<folder> npx vitest run src/main/bots/codexTrial.test.ts
 *   SHELLIE_CODEX_TRIAL_ISSUES=384,386   only these
 *   SHELLIE_CODEX_TRIAL_AGENT=codex      only this agent (`claude` or `codex`)
 *   SHELLIE_CODEX_TRIAL_ROUND=r2         put in the names of the results, before the run's number
 *
 * `<folder>/items.json` holds the items, each with the commit the code was at when it was written; the code comes
 * from this checkout. Each run leaves `<folder>/results/<issue>-<agent>-<n>.json` and, beside it, what the agent
 * printed. One run of each agent at a time. A plan at its limit ends the trial.
 *
 * Choose a folder outside the temporary folders and outside any repository, as the app's data folder is: a closed run of
 * Codex has a rule of its own for temporary folders.
 */
const ROOT = process.env.SHELLIE_CODEX_TRIAL ?? '';
const ONLY = (process.env.SHELLIE_CODEX_TRIAL_ISSUES ?? '')
  .split(',')
  .filter(Boolean)
  .map(Number);
const AGENT = process.env.SHELLIE_CODEX_TRIAL_AGENT;
const ROUND = process.env.SHELLIE_CODEX_TRIAL_ROUND;
const MODELS = {
  claude: 'claude-code:sonnet',
  codex: 'codex:gpt-6.3-astra',
} as const;
type Agent = keyof typeof MODELS;

const ItemsSchema = z.array(
  z.object({
    number: z.number(),
    title: z.string(),
    body: z.string(),
    createdAt: z.string(),
    commit: z.string(),
  }),
);
type Item = z.infer<typeof ItemsSchema>[number];

const PLACE = 'UnreliableWitness/Shellie';
const REPO = 'Shellie';
const urlOf = (n: number) => `https://github.com/${PLACE}/issues/${n}`;
const TOOLS = [
  'read_file',
  'list_files',
  'search_files',
  'write_file',
  'edit_file',
];

/** One page that is true for every item here; the prompt always sends the bot to a brain. */
function makeBrain(dir: string): string {
  fs.mkdirSync(path.join(dir, 'wiki'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'index.md'),
    '# Shellie\n\n- [What Shellie is](wiki/shellie.md)\n',
  );
  fs.writeFileSync(
    path.join(dir, 'wiki', 'shellie.md'),
    '---\ntitle: What Shellie is\n---\n\nShellie is a desktop app for teams that build software with AI agents. A task is a git worktree, a branch and terminals, tied to a work item. It is made with Electron, React and TypeScript, and is used on Windows and macOS.\n',
  );
  return dir;
}

/** A clone with nothing newer than the item's commit in it: later work is not even there as a loose object. */
async function cloneAt(
  git: GitClient,
  dir: string,
  item: Item,
): Promise<string> {
  const origin = path.join(dir, 'origin.git');
  const clone = path.join(dir, REPO);
  fs.mkdirSync(dir, { recursive: true });
  await git.run(dir, ['init', '-q', '--bare', '-b', 'main', origin]);
  const full = await git.run(process.cwd(), ['rev-parse', item.commit]);
  await git.run(origin, [
    'fetch',
    '-q',
    '--no-tags',
    process.cwd(),
    `${full.trim()}:refs/heads/main`,
  ]);
  await git.run(dir, ['clone', '-q', origin, clone]);
  const head = await git.run(clone, ['rev-parse', 'main']);
  expect(head.trim()).toBe(full.trim());
  const later = ['log', '--all', '--format=%H', `--since=${item.createdAt}`];
  expect((await git.run(clone, later)).trim()).toBe('');
  return clone;
}

function trackerOf(item: Item): TriageDeps['tracker'] {
  const no = (): never => {
    throw new Error('A trial writes nothing');
  };
  const bot: BotItem = {
    id: item.number,
    rev: 1,
    project: PLACE,
    repo: REPO,
    type: 'Issue',
    title: item.title,
    state: 'Open',
    tags: [],
    createdDate: item.createdAt,
    changedDate: item.createdAt,
    changedBy: null,
    closedDate: null,
  };
  return {
    items: {
      forBot: async () => bot,
      recent: async () => [bot],
      comments: async () => [],
      addComment: no,
      details: async () => ({
        title: item.title,
        place: PLACE,
        headline: [
          { label: 'Title', value: item.title },
          { label: 'Type', value: 'Issue' },
          { label: 'State', value: 'Open' },
        ],
        texts: [{ label: 'Description', text: item.body }],
        other: [],
        url: urlOf(item.number),
        links: [],
        comments: [],
      }),
    },
    marks: { updateItemTags: no },
  };
}

type Line = AgentLine & {
  item?: { id?: unknown };
  rate_limit_info?: { status?: unknown };
  usage?: unknown;
};

/** What an agent's lines tell of its tool calls. */
function follow() {
  const seen = new Set<string>();
  const calls: Record<string, number> = {};
  const byName: Record<string, number> = {};
  /** How often Codex printed each kind of item. */
  const items: Record<string, number> = {};
  const add = (into: Record<string, number>, k: string) => {
    into[k] = (into[k] ?? 0) + 1;
  };
  let steps = 0;
  let isFull = false;
  /** Codex's own count, which it prints when a turn ends. */
  let printed: unknown = null;
  return {
    take(raw: string) {
      let e: Line;
      try {
        e = JSON.parse(raw) as Line;
      } catch {
        return;
      }
      if (!e || typeof e !== 'object') return;
      if (e.type === 'rate_limit_event')
        isFull ||= e.rate_limit_info?.status === 'rejected';
      if (e.type === 'turn.completed') printed = e.usage;
      const content = e.message?.content;
      if (e.type === 'assistant' && Array.isArray(content))
        for (const c of content as { type?: unknown }[]) {
          // Each on a line of its own, so that every call counts.
          const use = toolUseOf({
            type: 'assistant',
            message: { content: [c] },
          });
          if (!use) continue;
          steps += 1;
          add(calls, use.tool);
        }
      // A call is printed when it starts and when it is done, the second time with all it gave back.
      const id = e.item?.id;
      if (typeof id !== 'string' || seen.has(id)) return;
      seen.add(id);
      add(items, String(e.item?.type));
      const use = toolUseOf(e);
      if (!use) return;
      steps += 1;
      add(calls, use.tool);
      add(byName, String(e.item?.tool));
    },
    get isFull() {
      return isFull;
    },
    said: () => ({ steps, calls, items, byName, printed }),
  };
}

/** What the ledger makes of the session: its own reader over the whole of Codex's folder, each request priced. */
async function inLedger(home: string, session: string, since: number) {
  const { records, limits } = await new CodexSessionReader(home, {
    since,
  }).read({});
  const own = records.filter(
    (r) => r.sessionId === session || r.parentSessionId === session,
  );
  const sum = (rows: Record<(typeof KINDS)[number], number>[]) =>
    Object.fromEntries(
      KINDS.map((k) => [k, rows.reduce((n, r) => n + r[k], 0)]),
    );
  const tokens = sum(own);
  const prices = own.map(
    (r) => priceRecord(priceBook.rates(), r.model, r.fast, r)?.costEur ?? null,
  );
  return {
    isFull: (limits ?? []).some((l) => l.until !== null),
    ledger: {
      requests: own.length,
      models: [...new Set(own.map((r) => r.model))],
      kinds: tokens,
      tokens: Object.values(tokens).reduce((a, b) => a + b, 0),
      eur: prices.includes(null)
        ? null
        : prices.reduce<number>((a, b) => a + (b ?? 0), 0),
      /** By the reading the bot itself does. */
      botKinds: sum((await sessionRequests(home, session)).map((r) => r.t)),
    },
  };
}

describe.skipIf(!ROOT)('Triage on Claude Code and on Codex', () => {
  const stop = new AbortController();
  afterAll(() => stop.abort());

  async function trial(item: Item, agent: Agent): Promise<string> {
    const results = path.join(ROOT, 'results');
    fs.mkdirSync(results, { recursive: true });
    let n = 1;
    const id = () =>
      [item.number, agent, ...(ROUND ? [ROUND] : []), n].join('-');
    const base = () => path.join(results, id());
    while (fs.existsSync(`${base()}.json`)) n += 1;
    const dir = path.join(ROOT, 'runs', id());
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    const git = new GitClient();
    const clone = await cloneAt(git, path.join(dir, 'from'), item);
    const brain = makeBrain(path.join(dir, 'brain'));
    const store = new BotStore(path.join(dir, 'data'));
    await store.load();
    fs.writeFileSync(`${base()}.jsonl`, '');

    const codex = realCodex();
    const heard = follow();
    let used: { tokens: number; eur: number | null } | null = null;
    const bot: BotPage = {
      id: 'triage',
      name: 'Triage',
      kind: 'triage',
      since: item.createdAt,
      job: BOT_KINDS.triage.defaultJob,
    };
    const began = Date.now();
    const result = await tryItem(
      {
        tracker: trackerOf(item),
        store,
        prepare: (o) =>
          prepareRun(
            { git, baseBranch: async () => 'main' },
            {
              // As in the app: in its data folder, by the connection.
              root: path.join(dir, 'data', 'bots', 'trial'),
              brainDir: brain,
              repos: [{ name: REPO, path: clone }],
              ...o,
            },
          ),
        call: (o) =>
          agentCall(
            {
              platform: createPlatform(),
              run: runWithInput,
              codex,
              sessionModels: () => [],
              onUsed: (u) => {
                used = u;
              },
            },
            { project: 'trial', ...o },
          ),
        usage: () => {
          if (!used) throw new Error('The agent did not say what it used');
          return used;
        },
        workItemUrl: urlOf,
        wait: async () => undefined,
        random: () => 0,
        now: Date.now,
        newId: id,
        onLine: (_id, line) => {
          fs.appendFileSync(`${base()}.jsonl`, `${line}\n`);
          heard.take(line);
          if (heard.isFull) stop.abort();
        },
      },
      {
        project: 'trial',
        place: PLACE,
        bot,
        itemId: item.number,
        repo: REPO,
        model: MODELS[agent],
        signal: stop.signal,
      },
    );
    const run = store.run('trial', result.runId ?? '');
    const session = run?.sessionId ?? null;
    const counted =
      agent === 'codex' && session
        ? await inLedger(codex.home, session, began)
        : null;
    const isFull =
      heard.isFull ||
      counted?.isFull === true ||
      OUT_OF_USAGE.test(result.reason ?? '');
    if (isFull) stop.abort();
    const { byName, printed, ...said } = heard.said();
    fs.writeFileSync(
      `${base()}.json`,
      JSON.stringify(
        {
          issue: item.number,
          model: MODELS[agent],
          outcome: result.outcome,
          comment: run?.comment ?? null,
          size: run?.report?.size ?? null,
          risk: run?.report?.risk ?? null,
          notes: run?.notes ?? [],
          dropped: run?.report?.dropped ?? null,
          reason: result.reason ?? null,
          tokens: run?.tokens ?? null,
          eur: run?.eur ?? null,
          seconds: run?.endedAt
            ? (Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 1000
            : null,
          session,
          ...said,
          isPlanFull: isFull,
          report: run?.report ?? null,
          ...(agent === 'codex'
            ? {
                shellieTools: Object.entries(byName)
                  .filter(([tool]) => TOOLS.includes(tool))
                  .reduce((sum, [, times]) => sum + times, 0),
                byName,
                printed,
                ledger: counted?.ledger ?? null,
              }
            : {}),
        },
        null,
        2,
      ),
    );
    return `${item.number} ${agent}: ${result.outcome}${result.reason ? ` (${result.reason})` : ''}`;
  }

  it(
    'tries every item once on each',
    async () => {
      const items = ItemsSchema.parse(
        JSON.parse(fs.readFileSync(path.join(ROOT, 'items.json'), 'utf8')),
      ).filter((i) => ONLY.length === 0 || ONLY.includes(i.number));
      expect(items.length).toBeGreaterThan(0);
      const lane = async (agent: Agent) => {
        for (const item of items) {
          if (stop.signal.aborted) return;
          console.log(await trial(item, agent));
        }
      };
      const agents = (Object.keys(MODELS) as Agent[]).filter(
        (a) => !AGENT || a === AGENT,
      );
      const ended = await Promise.allSettled(agents.map(lane));
      expect(ended.filter((e) => e.status === 'rejected')).toEqual([]);
      expect(stop.signal.aborted, 'a plan is at its limit').toBe(false);
    },
    4 * 60 * 60_000,
  );
});
