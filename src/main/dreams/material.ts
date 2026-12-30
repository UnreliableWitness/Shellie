/**
 * The session material of a dream: which tasks have developer turns the dream has not covered yet, and the digest
 * files its agent reads. Session text is customer material: it is written only into the folder given, never logged.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DreamRepoState } from '../../shared/dreams';
import { sessionDigest } from '../sessions/sessionDigest';
import {
  CODE_TOTAL_MAX,
  renderCode,
  type TaskCode,
  type TaskMerge,
} from './taskCode';
import type { TurnAt } from '../sessions/claudeTranscript';

export type TaskSessions = {
  taskId: string;
  label: string;
  workItemId: number | null;
  createdAt: string;
  agents: ('claude' | 'opencode')[];
  sessions: TurnAt[][];
  /** Where the task merged into the repo's PR target; null when unmerged or the repo's brain tick is off. */
  merge: TaskMerge | null;
};
/** What a dream may change: the repo's rules, the project's brain, or both. */
export type DreamMode = 'both' | 'brain-only' | 'repo-only';
export type Material = {
  tasks: (TaskSessions & {
    /** The merged code, read for the picked tasks only (`readMaterialCode`); null until then or when unmerged. */
    code: TaskCode | null;
    newSince: number | null;
    /** Why the task is read: developer turns not seen before, a merge not seen before. */
    why: ('turns' | 'merged')[];
  })[];
  marks: Record<string, number>;
  mode: DreamMode;
  /** The merge commit per task the dream reads the code of; stored once the dream settles. */
  mergedMarks: Record<string, string>;
};

/** How a repo's material is picked: the merges already dreamt, whether the brain is read, and whether as a catch-up. */
export type PickOptions = {
  merged: Record<string, string>;
  brain: boolean;
  catchUp: boolean;
  /** At most this many tasks; `MAX_DREAM_TASKS` when left out. */
  max?: number;
};

export const MAX_DREAM_TASKS = 20;

/** How many tasks a dream reads after `overLimit` dreams in a row that the daily limit stopped: half as many each time. */
export const tasksWithin = (overLimit: number): number =>
  Math.max(1, Math.floor(MAX_DREAM_TASKS / 2 ** overLimit));

const at = (t: TurnAt): number => t.at ?? 0;

/** The time of the latest turn of the given kind across the sessions, or null when there is none. */
const latest = (
  sessions: TurnAt[][],
  developerOnly: boolean,
): number | null => {
  let best: number | null = null;
  for (const s of sessions)
    for (const t of s) {
      if (developerOnly && t.who !== 'Developer') continue;
      if (best === null || at(t) > best) best = at(t);
    }
  return best;
};

/** How many sessions the material holds. */
export const sessionCount = (m: Material): number =>
  m.tasks.reduce((n, t) => n + t.sessions.length, 0);

/**
 * Tasks with a developer turn after their covered mark and, with `brain`, tasks merged since the last dream
 * (`merged` holds the merge each was last dreamt at), newest activity first, at most 20. A catch-up (the first dream
 * of a brain) takes the newest tasks with any turn, covered or not.
 */
export function pickMaterial(
  all: TaskSessions[],
  covered: Record<string, number>,
  o: PickOptions,
): Material {
  const picked: {
    t: TaskSessions;
    last: number;
    why: ('turns' | 'merged')[];
  }[] = [];
  for (const t of all) {
    const lastDev = latest(t.sessions, true);
    const lastAny = latest(t.sessions, false);
    if (lastAny === null) continue;
    const mark = covered[t.taskId];
    const why: ('turns' | 'merged')[] = [];
    if (lastDev !== null && (mark === undefined || lastDev > mark))
      why.push('turns');
    if (
      o.brain &&
      (o.catchUp ||
        (t.merge !== null && o.merged[t.taskId] !== t.merge.mergeSha))
    )
      why.push('merged');
    if (why.length === 0) continue;
    picked.push({ t, last: lastAny, why });
  }
  picked.sort((a, b) => b.last - a.last);
  const top = picked.slice(0, o.max ?? MAX_DREAM_TASKS);
  const mode: DreamMode = !o.brain
    ? 'repo-only'
    : o.catchUp || !top.some((p) => p.why.includes('turns'))
      ? 'brain-only'
      : 'both';
  const marks: Record<string, number> = {};
  const mergedMarks: Record<string, string> = {};
  for (const p of top) {
    // A brain-only dream has not read the rules side: new turns stay material for a later repo dream.
    if (mode !== 'brain-only' || !p.why.includes('turns'))
      marks[p.t.taskId] = p.last;
    if (p.why.includes('merged') && p.t.merge)
      mergedMarks[p.t.taskId] = p.t.merge.mergeSha;
  }
  return {
    tasks: top.map((p) => ({
      ...p.t,
      code: null,
      newSince: covered[p.t.taskId] ?? null,
      why: p.why,
    })),
    marks,
    mode,
    mergedMarks,
  };
}

/**
 * Reads the merged code of the picked tasks (at most `MAX_DREAM_TASKS`), not of every task looked at. A task whose
 * code cannot be read is written without it, and its merge is not marked as dreamt.
 */
export async function readMaterialCode(
  m: Material,
  read: (merge: TaskMerge) => Promise<TaskCode>,
): Promise<void> {
  for (const t of m.tasks) {
    if (!t.merge) continue;
    t.code = await read(t.merge).catch(() => null);
    if (!t.code) delete m.mergedMarks[t.taskId];
  }
}

/** Names Windows reserves, with or without an extension. */
const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A file name from letters, digits, `-` and `_`; ids that needed changing get a hash so two never collide. */
function fileNames(ids: string[]): string[] {
  const used = new Set<string>();
  return ids.map((id) => {
    const safe = id.replace(/[^A-Za-z0-9_-]/g, '_');
    let name =
      safe === id && safe !== '' && !DEVICE_NAME.test(safe)
        ? safe
        : `${safe}_${createHash('sha256').update(id).digest('hex').slice(0, 8)}`;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${safe}_${n}`;
    used.add(name.toLowerCase());
    return `tasks/${name}.md`;
  });
}

const day = (iso: string): string => iso.slice(0, 10);
/** At most this many rejections, the newest, go to the model. */
const PROMPT_REJECTIONS = 30;

/** Writes `index.md` and `tasks/<taskId>.md` into `dir`; returns the file names. */
export async function writeMaterial(
  dir: string,
  m: Material,
  memory: Pick<DreamRepoState, 'sightings' | 'rejections'>,
): Promise<string[]> {
  await fs.mkdir(path.join(dir, 'tasks'), { recursive: true });
  const names = fileNames(m.tasks.map((t) => t.taskId));
  const lines: string[] = ['# Sessions to read', ''];
  const written = ['index.md'];
  // The newest task first: the code of an older one is cut when the night's room is used up.
  let room = CODE_TOTAL_MAX;
  for (const [i, t] of m.tasks.entries()) {
    const body =
      sessionDigest(t.label, t.sessions) ?? `# Session of task: ${t.label}\n`;
    await fs.writeFile(path.join(dir, names[i]), body, 'utf8');
    written.push(names[i]);
    let codeNote = ', code: not merged';
    if (t.code) {
      const file = names[i].replace(/\.md$/, '.code.md');
      const r = renderCode(t.label, t.code, room);
      room -= r.used;
      await fs.writeFile(path.join(dir, file), r.text, 'utf8');
      written.push(file);
      codeNote = `, code: merged (${t.code.commits.length} commits, ${file})`;
    }
    lines.push(
      `- ${t.label} (${names[i]}): work item ${t.workItemId ?? 'none'}, created ${day(t.createdAt)}, ` +
        `agents ${t.agents.join(', ')}, ` +
        (t.newSince === null
          ? 'not seen before'
          : `new since ${new Date(t.newSince).toISOString()}`) +
        codeNote,
    );
  }
  lines.push('');
  if (memory.sightings.length) {
    lines.push('## Seen once before', '');
    for (const s of memory.sightings)
      lines.push(`- ${day(s.at)} (task ${s.taskId}): ${s.note} "${s.quote}"`);
    lines.push('');
  }
  if (memory.rejections.length) {
    lines.push('## Rejected before', '');
    // The newest only: the list grows with every dropped or discarded proposal.
    for (const r of memory.rejections.slice(-PROMPT_REJECTIONS))
      lines.push(`- ${day(r.at)} ${r.title}: ${r.why}`);
    lines.push('');
  }
  await fs.writeFile(path.join(dir, 'index.md'), lines.join('\n'), 'utf8');
  return written;
}
