import fs from 'node:fs/promises';
import path from 'node:path';
import { REPORT_LIMITS } from '../../shared/botComment';
import type { BotReport } from '../../shared/bots';
import { asRecord } from '../../shared/guards';

/** A report whose every line points at something the run could really read; `dropped` counts the lines that did not. */
export type CheckedReport = BotReport & { dropped: number };

/** What the run folder holds, as the check asks about it. */
export type ReportWorld = {
  /** The item being triaged; it is never "close to" itself. */
  itemId: number;
  hasPage: (page: string) => boolean;
  /** The file's line count; null when it is not a file inside that repo. */
  fileLines: (repo: string, file: string) => number | null;
  hasItem: (id: number) => boolean;
};

/** An object with keys, not a list; else null. */
export const obj = asRecord;
/** Text with something in it, trimmed; else null. */
export const text = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
const rows = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v)
    ? v.flatMap((x) => {
        const o = obj(x);
        return o ? [o] : [];
      })
    : [];

/** The first and last line an agent named, when a file of `count` lines has them. */
export const linesIn = (
  v: unknown,
  count: number,
): [number, number] | undefined =>
  Array.isArray(v) &&
  v.length === 2 &&
  Number.isInteger(v[0]) &&
  Number.isInteger(v[1]) &&
  v[0] >= 1 &&
  v[0] <= v[1] &&
  v[1] <= count
    ? [v[0], v[1]]
    : undefined;

/**
 * Checks what the agent handed back, line by line, and never trusts it as a whole: a model that was talked into
 * something by a work item's text still cannot name a page, file or item that is not there. Size and risk are the
 * one thing a triage cannot do without.
 */
export function checkReport(
  raw: unknown,
  world: ReportWorld,
): CheckedReport | { failed: string } {
  const r = obj(raw);
  if (!r) return { failed: 'no report' };
  const size = r.size;
  const risk = r.risk;
  if (
    (size !== 's' && size !== 'm' && size !== 'l') ||
    (risk !== 'low' && risk !== 'medium' && risk !== 'high')
  )
    return { failed: 'no valid size or risk' };
  const summary = text(r.summary);
  if (!summary) return { failed: 'no summary' };

  let dropped = 0;
  /** The first five lines that pass; every line that does not pass, or does not fit, is counted. */
  const keep = <T>(list: unknown[], pick: (x: unknown) => T | null): T[] => {
    const out: T[] = [];
    for (const x of list) {
      const v = pick(x);
      if (v !== null && out.length < REPORT_LIMITS.lines) out.push(v);
      else dropped += 1;
    }
    return out;
  };

  const brain = keep(rows(r.brain), (x) => {
    const b = x as Record<string, unknown>;
    const page = text(b.page);
    const says = text(b.says);
    return page && says && world.hasPage(page) ? { page, says } : null;
  });
  const code = keep(rows(r.code), (x) => {
    const c = x as Record<string, unknown>;
    const repo = text(c.repo);
    const file = text(c.file);
    const says = text(c.says);
    if (!repo || !file || !says) return null;
    const count = world.fileLines(repo, file);
    if (count === null) return null;
    const lines = linesIn(c.lines, count);
    return lines ? { repo, file, lines, says } : { repo, file, says };
  });
  const seen = new Set<number>();
  const closeTo = keep(rows(r.closeTo), (x) => {
    const c = x as Record<string, unknown>;
    const id = c.id;
    const why = text(c.why);
    if (
      typeof id !== 'number' ||
      !Number.isInteger(id) ||
      !why ||
      id === world.itemId ||
      seen.has(id) ||
      !world.hasItem(id)
    )
      return null;
    seen.add(id);
    return { id, why };
  });
  const missing = keep(Array.isArray(r.missing) ? r.missing : [], (x) =>
    text(x),
  );
  return { size, risk, summary, brain, code, closeTo, missing, dropped };
}

/** What the agent wrote to `<out>/report.json`; null when it wrote nothing readable. */
export async function readReport(outDir: string): Promise<unknown> {
  try {
    return JSON.parse(
      await fs.readFile(path.join(outDir, 'report.json'), 'utf8'),
    );
  } catch {
    return null;
  }
}

/** The text of one line an agent printed: OpenCode's text parts, Claude Code's messages and its result, Codex's messages. */
export function saidIn(line: string): string[] {
  let l: Record<string, unknown> | null;
  try {
    l = obj(JSON.parse(line));
  } catch {
    return [];
  }
  if (!l) return [];
  if (l.type === 'text') return [text(obj(l.part)?.text) ?? ''];
  if (l.type === 'item.completed') {
    const item = obj(l.item);
    return item?.type === 'agent_message' ? [text(item.text) ?? ''] : [];
  }
  if (l.type === 'result') return [text(l.result) ?? ''];
  if (l.type !== 'assistant') return [];
  const content = obj(l.message)?.content;
  return rows(content).map((c) =>
    c.type === 'text' ? (text(c.text) ?? '') : '',
  );
}

/**
 * The report when a printed line holds it as text: some models say the report in their last message and never write
 * the file (seen 2026-12-06 with a GLM model on OpenCode). It is checked like a written one, so it earns no more trust.
 * Null when the line holds no object that `is` a report (Triage's: one with a size and a risk).
 */
export function reportSaid(
  line: string,
  is: (r: Record<string, unknown>) => boolean = (r) =>
    'size' in r && 'risk' in r,
): unknown {
  for (const said of saidIn(line)) {
    const fenced = /```(?:json)?\s*\n([\s\S]*?)```/.exec(said)?.[1];
    const from = said.indexOf('{');
    const to = said.lastIndexOf('}');
    for (const candidate of [
      fenced,
      from >= 0 && to > from ? said.slice(from, to + 1) : undefined,
    ]) {
      if (!candidate) continue;
      try {
        const r = obj(JSON.parse(candidate));
        if (r && is(r)) return r;
      } catch {
        // Not JSON: the next candidate.
      }
    }
  }
  return null;
}
