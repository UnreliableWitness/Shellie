/**
 * Who decided, from a mail: the capture skill ends a mail's capture with one JSON line naming each decision page it
 * wrote and the address of the sender of the message the decision is in. Shellie's own code reads that line, keeps
 * only entries whose page is an existing decision page and whose sender is one of the mail's own addresses, and keeps
 * them in `brain/mail-decisions.json`, committed as its own `Brain:` commit (never a job's subject). Step 2 credits
 * these to roles without reading the mail again.
 */
import { z } from 'zod';
import type { BrainJob } from '../../shared/brain';
import type { GitClient } from '../services/GitClient';
import { pathExists, readJson, writeJsonAtomic } from '../fsRetry';
import { MAIL_DECISIONS_MESSAGE } from './brainCommits';
import { withBrainGit } from './gitMutex';
import { commitPaths, readOrNull } from './ontology/hooks';
import { absPath, relUnder } from './paths';
import { parseSourceFrontmatter } from './sourceFile';

export const MAIL_DECISIONS_FILE = 'brain/mail-decisions.json';

const EntrySchema = z.object({
  page: z.string(),
  by: z.string(),
  source: z.string(),
  at: z.string(),
});
export type MailDecision = z.infer<typeof EntrySchema>;
export type MailDecisionsFile = { version: 1; decisions: MailDecision[] };

/** At most this many decisions are kept from one mail's line: a mail is not a register. */
const MAX_PER_MAIL = 100;
/** A decision page at the top of `wiki/`, by the schema's file name. */
const DECISION_PAGE = /^wiki\/decision-[^/\\]+\.md$/;

/** The file's value read leniently: a malformed entry is dropped, the rest kept. */
export function mailDecisionsOf(v: unknown): MailDecisionsFile {
  const rows =
    v &&
    typeof v === 'object' &&
    Array.isArray((v as { decisions?: unknown }).decisions)
      ? (v as { decisions: unknown[] }).decisions
      : [];
  return {
    version: 1,
    decisions: rows.flatMap((r) => {
      const p = EntrySchema.safeParse(r);
      return p.success ? [p.data] : [];
    }),
  };
}

/** brain/mail-decisions.json; a missing or unreadable file reads as empty, never throws. */
export async function readMailDecisions(
  dir: string,
): Promise<MailDecisionsFile> {
  return mailDecisionsOf(await readJson(absPath(dir, MAIL_DECISIONS_FILE)));
}

/**
 * The capture's `{"decisions": [...]}` line: the last line of the result that parses as a JSON object with a
 * `decisions` list (a line wrapped in backticks counts). Entries without a text `page` and `by` are dropped. Null when
 * there is no such line.
 */
export function decisionsLine(
  result: string | null | undefined,
): { page: string; by: string }[] | null {
  return splitDecisionsLine(result).decisions;
}

type Named = { page: string; by: string };

/**
 * The result split into the capture's decisions line (as `decisionsLine` reads it) and the rest: the text a person
 * is shown, without the line. `rest` is the result as it was when there is no such line.
 */
export function splitDecisionsLine(result: string | null | undefined): {
  decisions: Named[] | null;
  rest: string | null;
} {
  const none = { decisions: null, rest: result ?? null };
  const lines = (result ?? '').split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
      .trim()
      .replace(/^`+|`+$/g, '')
      .trim();
    if (!line.startsWith('{')) continue;
    let v: unknown;
    try {
      v = JSON.parse(line);
    } catch {
      continue;
    }
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const list = (v as { decisions?: unknown }).decisions;
    if (!Array.isArray(list)) continue;
    const decisions = list.flatMap((x) => {
      if (!x || typeof x !== 'object') return [];
      const { page, by } = x as Record<string, unknown>;
      return typeof page === 'string' && typeof by === 'string'
        ? [{ page: page.trim(), by: by.trim() }]
        : [];
    });
    let before = lines.slice(0, i);
    let after = lines.slice(i + 1);
    // A ```json fence left around nothing goes too.
    const fence = /^\s*(`{3,}|~{3,})\s*[\w-]*\s*$/;
    const open = before.length ? fence.exec(before[before.length - 1]) : null;
    const close = after.length ? /^\s*(`{3,}|~{3,})\s*$/.exec(after[0]) : null;
    if (open && close && close[1] === open[1]) {
      before = before.slice(0, -1);
      after = after.slice(1);
    }
    const rest = [...before, ...after].join('\n').trim();
    return { decisions, rest };
  }
  return none;
}

/** The address in `Name <address>` or a bare address, in lower case; null when it holds none. */
export function addressOf(text: string): string | null {
  const angled = /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(text);
  const a = angled ? angled[1] : text.trim();
  return /^[^\s@<>]+@[^\s@<>]+$/.test(a) ? a.toLowerCase() : null;
}

/**
 * Notes the decisions a done capture of a mail named (its line, taken from its result by `take`), under the brain's git queue: the entries kept, merged into the
 * file (one per page, the newer replaces) and committed. Returns how many were kept; 0 for a job that is no mail's
 * capture, or a line that is missing, malformed or kept nothing.
 */
export async function noteMailDecisions(
  git: Pick<GitClient, 'run'>,
  dir: string,
  job: Pick<BrainJob, 'kind' | 'status' | 'source'>,
  line: Named[] | null,
  at: string,
): Promise<number> {
  if (job.kind !== 'capture' || job.status !== 'done' || !job.source) return 0;
  const source = relUnder(job.source, 'sources');
  if (!source) return 0;
  if (!line?.length) return 0;
  return withBrainGit(dir, async () => {
    const text = (await readOrNull(absPath(dir, source)))?.toString('utf8');
    const fm = text === undefined ? null : parseSourceFrontmatter(text);
    if (fm?.content_type !== 'mail') return 0;
    const addresses = new Set(
      [fm.from ?? '', ...(fm.to ?? []), ...(fm.cc ?? [])].flatMap((a) => {
        const x = addressOf(a);
        return x ? [x] : [];
      }),
    );
    const kept = new Map<string, MailDecision>();
    for (const { page, by } of line.slice(0, MAX_PER_MAIL)) {
      const address = addressOf(by);
      if (!address || !addresses.has(address)) continue;
      if (!DECISION_PAGE.test(page) || !(await pathExists(absPath(dir, page))))
        continue;
      kept.set(page, { page, by: address, source, at });
    }
    if (!kept.size) return 0;
    const f = await readMailDecisions(dir);
    const decisions = [
      ...f.decisions.filter((d) => !kept.has(d.page)),
      ...kept.values(),
    ].sort((a, b) => (a.page < b.page ? -1 : a.page > b.page ? 1 : 0));
    await writeJsonAtomic(absPath(dir, MAIL_DECISIONS_FILE), {
      version: 1,
      decisions,
    });
    await commitPaths(git, dir, [MAIL_DECISIONS_FILE], MAIL_DECISIONS_MESSAGE);
    return kept.size;
  });
}

/**
 * The hooks main calls for a capture. `take`, in the job's commit (before its result is first sent to a window or
 * saved), takes the decisions line out of the result and keeps it; `afterJob`, when the job ends, notes a done mail
 * capture's decisions from it. `afterJob` never throws (a failure is logged: the capture itself stays done).
 */
export function createMailDecisionsHooks(d: {
  git: Pick<GitClient, 'run'>;
  brainDir: (brainId: string) => string | null;
  /** The brain's files changed: main broadcasts `brain:changed`. */
  changed?: (brainId: string) => void;
  now?: () => Date;
}) {
  const now = d.now ?? (() => new Date());
  // job id -> the decisions line taken out of its result.
  const taken = new Map<string, Named[]>();
  return {
    /** Takes the decisions line out of a capture's result (any capture's: the line is never for a person to read). */
    take: (job: BrainJob): void => {
      if (job.kind !== 'capture') return;
      const { decisions, rest } = splitDecisionsLine(job.result);
      if (decisions === null) return;
      job.result = rest;
      taken.set(job.id, decisions);
    },
    afterJob: async (job: BrainJob): Promise<number> => {
      const line = taken.get(job.id) ?? null;
      taken.delete(job.id);
      if (job.kind !== 'capture' || job.status !== 'done') return 0;
      let dir: string | null;
      try {
        dir = d.brainDir(job.brainId);
      } catch {
        return 0;
      }
      if (!dir) return 0;
      try {
        const n = await noteMailDecisions(
          d.git,
          dir,
          job,
          line,
          now().toISOString(),
        );
        if (n) d.changed?.(job.brainId);
        return n;
      } catch (e) {
        console.error('[brain] mail decisions', e);
        return 0;
      }
    },
  };
}
