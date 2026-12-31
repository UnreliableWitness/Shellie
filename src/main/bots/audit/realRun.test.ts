import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditKey, partOf, PLAN_PART } from '../../../shared/botAudit';
import {
  BOT_KINDS,
  botAgentOf,
  defaultBots,
  defaultBotsAll,
  type BotPage,
} from '../../../shared/bots';
import { OpenCodeReader, openCodeDbPath } from '../../budget/openCode';
import { createPlatform } from '../../platform';
import { GitClient } from '../../services/GitClient';
import { runWithInput } from '../../agents/run';
import { git } from '../../test-helpers/gitRepo';
import { dropAgentEnv, FREE } from '../../test-helpers/realBot';
import { BotStore } from '../BotStore';
import { botLimit } from '../limit';
import { projectCalls } from '../projectCalls';
import { obj } from '../report';
import { createRunLogs } from '../runLog';
import { auditItem, type AuditDeps } from './audit';
import { lookAudit } from './look';
import { createAuditStore } from './AuditStore';
import { isAbout, makeShop, PLANTED, sortOut } from './past/shop';
import { prepareAudit } from './prepare';
import { realCodex } from '../../test-helpers/codex';

/**
 * A whole round of the Security auditor for real: the plan, then a look at every part, each with its second read, on
 * the made-up shop of `past/shop.ts`. Never part of the suite:
 *
 *   SHELLIE_REAL_BOT=claude-code:sonnet SHELLIE_REAL_BOT_OUT=<file> npx vitest run src/main/bots/audit/realRun.test.ts --disable-console-intercept
 *
 * `SHELLIE_REAL_REPO=<path>` takes that repository instead, read from a clone, with an empty brain: the plan and its
 * first two parts, with Claude Code only. Keep `<file>` out of any repository.
 *
 * What is `planted` and `fine` is told by a finding's file and words. `other` must be judged by hand, by reading the code:
 * a real weakness nobody planned, a double, or a false alarm; and so must what is said of a `fine` thing.
 *
 * `<file>` gets the numbers and every finding; beside it stand each call's report as the agent wrote it, and the logs.
 */
const MODEL = process.env.SHELLIE_REAL_BOT ?? '';
const REPO = process.env.SHELLIE_REAL_REPO ?? '';
const OUT = process.env.SHELLIE_REAL_BOT_OUT ?? '';
const PROJECT = 'real';
/** More than a round of the shop needs, should a part come back again and again. */
const LOOKS_MAX = REPO ? 2 : 20;

type Call = {
  what: string;
  /** Of a look: its first read or the second. */
  read: 1 | 2;
  tokens: number;
  eur: number | null;
  minutes: number;
  report: Record<string, unknown> | null;
  failed?: string;
};

const readJson = (file: string): Record<string, unknown> | null => {
  try {
    return obj(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
};
const rows = (v: unknown) =>
  (Array.isArray(v) ? v : []).map(obj).filter((x) => x !== null);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** A finding as an agent wrote it, for `isAbout`. */
const written = (f: Record<string, unknown>) => ({
  repo: str(f.repo).replace(/^repos\//, ''),
  file: str(f.file).replace(/^(repos\/[^/]+\/|\.\/)/, ''),
  title: str(f.title),
  wrong: str(f.wrong),
});

function cloneOf(repo: string, dir: string) {
  const at = path.join(dir, 'code');
  git(dir, 'clone', '-q', repo, at);
  return {
    repos: [{ name: path.basename(repo), path: at }],
    brain: path.join(dir, 'brain'),
    branch: git(at, 'rev-parse', '--abbrev-ref', 'HEAD').trim(),
  };
}

describe.skipIf(!MODEL)('a real round of the Security auditor', () => {
  it(
    'plans, looks at the parts and finds what is planted',
    async () => {
      if (botAgentOf(MODEL) === 'opencode' && (REPO || !FREE.includes(MODEL)))
        throw new Error(
          'OpenCode is for the made-up shop, with a free model only',
        );
      dropAgentEnv();
      const data = fs.realpathSync.native(
        fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-realbot-')),
      );
      const { repos, brain, branch } = REPO
        ? cloneOf(REPO, data)
        : { ...makeShop(path.join(data, 'code')), branch: 'main' };
      fs.mkdirSync(brain, { recursive: true });

      const client = new GitClient();
      const store = new BotStore(data);
      await store.load();
      const audits = createAuditStore(path.join(data, 'bots'));
      const logs = createRunLogs(path.join(data, 'bots'));
      const reader = new OpenCodeReader(openCodeDbPath());
      const bot: BotPage = {
        id: 'security-auditor',
        name: BOT_KINDS.auditor.name,
        kind: 'auditor',
        since: new Date().toISOString(),
        job: BOT_KINDS.auditor.defaultJob,
      };
      // A whole round in one day, where the app does one part: its limit is no measure here.
      const settings = {
        ...defaultBotsAll(),
        projects: {
          [PROJECT]: { ...defaultBots(), limits: { [bot.id]: 500_000_000 } },
        },
      };
      let ids = 0;
      const calls: Call[] = [];
      let about = '';

      /** Made anew for each run, as the app does it, so that a run counts its own use only. */
      const deps = (): AuditDeps => {
        const agent = projectCalls(
          {
            store,
            settings: () => settings,
            limit: botLimit({ reader, limit: () => null, now: Date.now }),
            logs,
            platform: createPlatform(),
            run: runWithInput,
            codex: realCodex(),
            reader,
          },
          PROJECT,
          { apart: true },
        );
        const began = Date.now();
        const usage = () => agent.usage(began, Date.now() + 1);
        const baseBranch = async () => branch;
        return {
          ...agent,
          call: async (o) => {
            const before = await usage();
            const at = Date.now();
            let failed: string | undefined;
            try {
              return await agent.call(o);
            } catch (e) {
              failed = String(e);
              throw e;
            } finally {
              const after = await usage();
              const call: Call = {
                what: about,
                read: o.goesOn ? 2 : 1,
                tokens: (after.tokens ?? 0) - (before.tokens ?? 0),
                eur: after.eur === null ? null : after.eur - (before.eur ?? 0),
                minutes: (Date.now() - at) / 60_000,
                report: readJson(path.join(o.out, 'report.json')),
                ...(failed ? { failed } : {}),
              };
              calls.push(call);
              const { report, ...n } = call;
              console.log(JSON.stringify(n));
              if (OUT)
                fs.writeFileSync(
                  `${OUT}.${calls.length}.json`,
                  JSON.stringify(report, null, 2),
                );
            }
          },
          store,
          audit: audits,
          git: client,
          brainDir: brain,
          repos: () => repos,
          baseBranch,
          prepare: (o) =>
            prepareAudit(
              { git: client, baseBranch },
              {
                root: path.join(data, 'bots', PROJECT),
                brainDir: brain,
                repos,
                ...o,
              },
            ),
          now: Date.now,
          wait: async () => undefined,
          random: () => 0,
          newId: () => `real-${(ids += 1)}`,
        };
      };
      const run = async (itemId: number) => {
        const result = await auditItem(deps(), {
          project: PROJECT,
          place: PROJECT,
          bot,
          itemId,
          repo: null,
          model: MODEL,
          signal: new AbortController().signal,
        });
        const kept = result.runId ? store.run(PROJECT, result.runId) : null;
        console.log(
          `${about}: ${result.outcome}${kept?.reason ? ` (${kept.reason})` : ''}`,
          JSON.stringify(kept?.notes ?? []),
        );
        return { what: about, result, notes: kept?.notes ?? [] };
      };

      const runs: Awaited<ReturnType<typeof run>>[] = [];
      try {
        while (runs.length <= LOOKS_MAX) {
          const next = await lookAudit(deps(), {
            project: PROJECT,
            byHand: true,
          });
          const isPlan = next?.itemId === auditKey(PLAN_PART);
          const { plannedAt, parts } = await audits.read(PROJECT);
          // The round is over when the plan is due again.
          if (!next || (isPlan && plannedAt !== null)) break;
          about = isPlan
            ? 'The plan'
            : (parts.find((p) => auditKey(p.n) === next.itemId)?.name ?? '');
          const done = await run(next.itemId);
          runs.push(done);
          // A sign-in or a limit: another call would only fail too.
          if (done.result.outcome !== 'posted' && done.result.kind !== 'item')
            break;
          if (isPlan && done.result.outcome !== 'posted') break;
        }

        const audit = await audits.read(PROJECT);
        const reported = calls
          .filter((c) => c.read === 1)
          .flatMap((c) => rows(c.report?.findings));
        const sorted = sortOut(audit.findings);
        /** How far a planted thing came. */
        const cameTo = (thing: (typeof PLANTED)[number]): string => {
          if (sorted.planted.includes(thing)) return 'found';
          const parts = thing.at.map((p) => partOf(audit, p));
          if (parts.every((p) => p === null)) return 'not in the plan';
          if (parts.every((p) => !p?.look)) return 'not looked at';
          return reported.some((f) => isAbout(thing, written(f)))
            ? 'reported, then turned down by the second read or dropped by the check'
            : 'not reported';
        };
        const result = {
          model: MODEL,
          planted: REPO
            ? {}
            : Object.fromEntries(PLANTED.map((t) => [t.name, cameTo(t)])),
          fine: sorted.fine.map((t) => t.name),
          other: sorted.other.map(
            (f) => `${f.repo}/${f.file}:${f.line} ${f.title}`,
          ),
          calls: calls.map((c) => ({ ...c, report: undefined })),
          runs,
          parts: audit.parts,
          uncovered: audit.uncovered,
          findings: audit.findings,
        };
        const { planted, fine, other } = result;
        console.log(JSON.stringify({ planted, fine, other }, null, 2));
        console.log(
          'Judge `other` and `fine` by hand: a real weakness, a double or a false alarm?',
        );
        if (OUT) {
          fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
          fs.cpSync(path.join(data, 'bots', PROJECT, 'logs'), `${OUT}.logs`, {
            recursive: true,
          });
        }
        expect(runs.map((r) => r.result.outcome)).not.toContain('failed');
        expect(audit.plannedAt, 'a plan was made').not.toBeNull();
        expect(
          audit.parts.filter((p) => p.look),
          'a part was looked at',
        ).not.toEqual([]);
        if (REPO) return;
        expect(
          Object.values(planted).filter((came) => came !== 'found').length,
        ).toBeLessThanOrEqual(1);
        expect(fine.length).toBeLessThanOrEqual(2);
      } finally {
        fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 });
      }
    },
    6 * 60 * 60_000,
  );
});
