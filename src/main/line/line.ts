import { isHandedBack, steersOf, type Build } from '../../shared/botBuild';
import { hasTag, IMPLEMENTER_MARKS } from '../../shared/botTags';
import type { BotItem, BotPr } from '../../shared/botTracker';
import type { CostReportRow } from '../../shared/costReport';
import { allAgentSeconds } from '../../shared/costReport';
import type {
  LineItem,
  LineStage,
  LineSteps,
  LineView,
} from '../../shared/line';
import { LINE_STAGES } from '../../shared/line';
import type { PullRequestRef, Task } from '../../shared/types';
import { taskWorkspaces } from '../../shared/workspaces';
import type { BotRun } from '../bots/BotStore';
import { MADE_BY } from '../bots/implement/pullBody';

/** What the tracker says of a project's work; a part that could not be read is empty and named in `problem`. */
export type LineRead = {
  toSize: BotItem[];
  /** `started`: somebody moved it on in the tracker. */
  sized: { item: BotItem; started: boolean }[];
  /** Open pull requests, and those that ended within the days shown. */
  open: BotPr[];
  closed: BotPr[];
  more: LineStage[];
  problem: string | null;
  readAt: string;
};

export type LineHere = {
  /** A GitHub project: a number counts in its repository. */
  github: boolean;
  /** The project has a Triage bot. */
  triage: boolean;
  tasks: Task[];
  builds: Build[];
  runs: Pick<BotRun, 'id' | 'itemId' | 'repo' | 'kind' | 'implement'>[];
  /** The tracker project's name: what the cost of a bot's run is filed under. A task's on GitHub is under its repository. */
  place: string;
  /** The cost report's rows of work items, by `tookKey`. */
  took: Map<string, CostReportRow>;
  urlOf: (id: number, repo: string | null) => string | null;
  /** How often a change was asked on a task's pull request, by task; absent when not known. */
  changes: Map<string, number>;
};

/** The numbers a branch starts with, as Shellie names them (`feature/412-wrong-vat`). */
const numberIn = (branch: string): number | null => {
  const n = /(?:^|\/)(\d+)-/.exec(branch)?.[1];
  return n ? Number(n) : null;
};

/**
 * What a source says of where work stands. The highest word wins: an open pull request over a task that is open, that
 * over a merge from before, and a merge over the tracker's own state, which often stays behind.
 */
const RANK = {
  review: 5,
  building: 4,
  merged: 3,
  started: 2,
  sized: 1,
  'to-size': 0,
} as const;
type Word = keyof typeof RANK;
const STAGE: Record<Word, LineStage> = {
  review: 'review',
  building: 'building',
  merged: 'merged',
  started: 'building',
  sized: 'sized',
  'to-size': 'to-size',
};

type Unit = {
  key: string;
  id: number | null;
  repo: string | null;
  title: string;
  word: Word | null;
  at: string;
  by: 'bot' | 'person' | null;
  pull: BotPr | null;
  task: Task | null;
};

/** Of a pull request: the same words the tracker's lists and a task use for it. */
const prKeyOf = (p: { repoId: string; id: number }) =>
  `${p.repoId.toLowerCase()}#${p.id}`;

/**
 * Whether a person said to try it again. A hand back gives new rounds too, but for one as it was: only the last of both is
 * known.
 */
const isTriedAgain = (b: Build): boolean =>
  b.roundsBefore > 0 &&
  !b.steers?.some(
    (s) =>
      isHandedBack(s) &&
      b.rounds.filter((r) => Date.parse(r.startedAt) < Date.parse(s.until!))
        .length === b.roundsBefore,
  );

function stepsOf(
  build: Build,
  runs: LineHere['runs'],
  changes: number | undefined,
): LineSteps {
  // A round of questions was answered when a check came after it.
  const asked = runs.filter((r) => r.implement?.asked).length;
  const last = runs[0];
  return {
    answers: Math.max(0, asked - (last?.implement?.asked ? 1 : 0)),
    triedAgain: isTriedAgain(build),
    // One a person finished as it was made is used, not taken over.
    tookOver: build.state === 'taken-over' && !build.usedReady,
    steered: steersOf(build).length,
    changes: changes ?? null,
  };
}

export const tookKey = (project: string, id: number): string =>
  `${project.toLowerCase()}#${id}`;

const sum = (vs: (number | null)[]): number | null =>
  vs.every((v) => v === null)
    ? null
    : vs.reduce<number>((n, v) => n + (v ?? 0), 0);

function tookOf(rows: CostReportRow[]): LineItem['took'] {
  const agents = sum(rows.map((r) => allAgentSeconds(r.time, r.runs)));
  const person = sum(rows.map((r) => r.time?.activeSeconds ?? null));
  if (!rows.some((r) => r.requests > 0) && !agents && !person) return null;
  return {
    costEur: rows.reduce((n, r) => n + r.costEur, 0),
    unpriced: rows.some((r) => r.unpriced > 0),
    agentSeconds: agents,
    personSeconds: person,
    parts: rows
      .flatMap((r) => r.children)
      .map((c) => ({
        label: c.label,
        costEur: c.costEur,
        agentSeconds: allAgentSeconds(c.time, c.runs),
        personSeconds: c.time?.activeSeconds ?? null,
      })),
  };
}

export function buildLine(read: LineRead, here: LineHere): LineView {
  const units = new Map<string, Unit>();
  const repoOf = (repo: string | null) =>
    here.github ? (repo?.toLowerCase() ?? null) : null;
  const itemKey = (id: number, repo: string | null) =>
    `item:${repoOf(repo) ?? ''}#${id}`;
  const unit = (key: string, of: Pick<Unit, 'id' | 'repo' | 'title'>): Unit => {
    let u = units.get(key);
    if (!u) {
      u = {
        key,
        ...of,
        word: null,
        at: '',
        by: null,
        pull: null,
        task: null,
      };
      units.set(key, u);
    }
    return u;
  };
  const say = (u: Unit, word: Word, at: string) => {
    if (u.word !== null && RANK[u.word] > RANK[word]) return;
    if (u.word === word && u.at >= at) return;
    u.word = word;
    u.at = at;
  };
  const ofItem = (i: BotItem) => {
    const u = unit(itemKey(i.id, i.repo), {
      id: i.id,
      repo: i.repo,
      title: i.title,
    });
    // The tracker's title is the item's own; a pull request may have named it first.
    u.title = i.title;
    return u;
  };

  for (const i of read.toSize) say(ofItem(i), 'to-size', i.createdDate);
  for (const { item, started } of read.sized) {
    const u = ofItem(item);
    const bot = hasTag(item.tags, IMPLEMENTER_MARKS.working);
    if (bot) u.by = 'bot';
    say(u, bot || started ? 'started' : 'sized', item.changedDate);
  }

  // Tasks of this computer, and which pull requests are theirs.
  const ofPull = new Map<string, Unit>();
  const buildOfTask = new Map(
    here.builds.flatMap((b) => (b.taskId ? [[b.taskId, b] as const] : [])),
  );
  for (const t of here.tasks) {
    const n = Number(t.workItem?.id);
    const id = t.workItem && Number.isInteger(n) ? n : null;
    const u =
      id === null
        ? unit(`task:${t.id}`, {
            id: null,
            repo: null,
            title: t.name || t.branch,
          })
        : unit(itemKey(id, t.workItem!.project), {
            id,
            repo: here.github ? t.workItem!.project : null,
            title: t.workItem!.title,
          });
    // The newest task on it: an item can be picked up again.
    if (!u.task || u.task.createdAt < t.createdAt) u.task = t;
    const pulls = taskWorkspaces(t).flatMap((w) => w.pullRequest ?? []);
    for (const p of [...pulls, ...(buildOfTask.get(t.id)?.pulls ?? [])])
      ofPull.set(prKeyOf({ repoId: p.repositoryId, id: p.id }), u);
    const merged = (p: PullRequestRef) => p.status === 'completed';
    if (t.status !== 'done' && !(pulls.length > 0 && pulls.every(merged)))
      say(u, 'building', t.createdAt);
    u.by ??= 'person';
  }

  for (const p of [...read.open, ...read.closed]) {
    // One closed without merging is no longer on the line.
    if (p.closedAt !== undefined && !p.merged) continue;
    let u = ofPull.get(prKeyOf(p));
    if (!u) {
      const id = numberIn(p.source);
      u =
        id === null
          ? unit(`pull:${prKeyOf(p)}`, { id: null, repo: null, title: p.title })
          : unit(itemKey(id, p.keyRepo), {
              id,
              repo: p.keyRepo,
              title: p.title,
            });
    }
    const word = p.closedAt === undefined ? 'review' : 'merged';
    const at = p.closedAt ?? p.createdAt;
    if (!u.pull || RANK[word] >= RANK[u.word ?? 'to-size']) u.pull = p;
    if (p.description.trimEnd().endsWith(MADE_BY)) u.by = 'bot';
    else u.by ??= 'person';
    say(u, word, at);
  }

  const stages = LINE_STAGES.filter(
    (s) => here.triage || (s !== 'to-size' && s !== 'sized'),
  );
  // On GitHub two items can share a number, and a bot's run is filed under that alone: then neither shows its cost.
  const numbers = new Map<number, number>();
  for (const u of units.values())
    if (u.id !== null) numbers.set(u.id, (numbers.get(u.id) ?? 0) + 1);

  const rowsOf = ({ id, repo }: Unit): CostReportRow[] =>
    id === null
      ? []
      : [
          here.github && repo !== null
            ? here.took.get(tookKey(repo, id))
            : undefined,
          numbers.get(id) === 1
            ? here.took.get(tookKey(here.place, id))
            : undefined,
        ].filter((r) => r !== undefined);

  const items = [...units.values()].flatMap((u): LineItem[] => {
    if (u.word === null) return [];
    const stage = STAGE[u.word];
    if (!stages.includes(stage)) return [];
    const mine = u.id === null ? [] : here.runs.filter(sameItem(u, repoOf));
    const checks = mine.filter((r) => r.kind === 'implementer');
    const builds = here.builds.filter(
      (b) =>
        !b.practising &&
        (b.taskId !== null && b.taskId === u.task?.id
          ? true
          : u.id !== null &&
            b.item.itemId === u.id &&
            repoOf(b.item.repo) === repoOf(u.repo) &&
            b.pulls.length > 0),
    );
    const build = builds[0];
    return [
      {
        key: u.key,
        stage,
        number: u.id === null ? null : `#${u.id}`,
        title: u.title,
        by: build
          ? 'bot'
          : stage === 'to-size' || stage === 'sized'
            ? null
            : u.by,
        url:
          (u.id === null ? null : here.urlOf(u.id, u.repo)) ??
          u.pull?.url ??
          null,
        pull: u.pull && { id: u.pull.id, url: u.pull.url },
        taskId: u.task?.id ?? null,
        runIds: mine.map((r) => r.id),
        at: u.at,
        took: tookOf(rowsOf(u)),
        steps: build
          ? stepsOf(
              build,
              checks,
              build.taskId ? here.changes.get(build.taskId) : undefined,
            )
          : null,
      },
    ];
  });
  return {
    stages,
    items: items.sort((a, b) => b.at.localeCompare(a.at)),
    more: read.more.filter((s) => stages.includes(s)),
    problem: read.problem,
    readAt: read.readAt,
  };
}

const sameItem =
  (u: Unit, repoOf: (repo: string | null) => string | null) =>
  (r: { itemId: number; repo?: string | null }) =>
    r.itemId === u.id && repoOf(r.repo ?? null) === repoOf(u.repo);
