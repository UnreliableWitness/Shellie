import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { personHas, type Build } from '../../shared/botBuild';
import type { BotPr } from '../../shared/botTracker';
import {
  LIVE,
  type LiveBranch,
  type LiveFacts,
  type LivePull,
  type LiveRepo,
  type LiveWho,
} from '../../shared/liveView';
import { plural } from '../../shared/text';
import type { Repo, Task } from '../../shared/types';
import { activeWorkspaces } from '../../shared/workspaces';
import { mapLimit } from '../async';
import { MADE_BY } from '../bots/implement/pullBody';
import type { GitClient } from '../services/GitClient';
import type { BuildsPart, PullsPart, ReposPart } from '../trackers/Tracker';
import { readBranch, readLines, type Look, type Seen } from './branches';
import {
  isBotName,
  readChanges,
  readCode,
  readTags,
  textReader,
  type Code,
} from './readCode';

const DAY = 86_400;
/** How long what the tracker said is kept. */
const KEEP_MS = 5 * 60_000;
/** Tasks of people are looked at less often than the one a bot builds in. */
const SLOW_MS = 12_000;
/** More worktrees than this at once would be a crowd nobody can read, and a git for each. */
const BRANCHES = 24;
/** A repository that could not be read is tried again after this, in seconds: one that is too large costs a lot to try. */
const AGAIN = 600;

type Place = {
  id: string;
  /** The project's name in the tracker. */
  project: string;
  repos: Repo[];
};
export type LiveDeps = {
  git: Pick<GitClient, 'run' | 'resolveBase' | 'defaultBaseRef'>;
  place: (connectionId: string) => Place;
  /** What the tracker calls a repository: a clone's folder may have another name. Null when its remote does not tell. */
  trackerName: (repo: Repo) => Promise<string | null>;
  tracker: (connectionId: string) => {
    pulls: Pick<PullsPart, 'open' | 'closed'>;
    builds: Pick<BuildsPart, 'failedBuilds'>;
    repos: Pick<ReposPart, 'whoAmI'>;
  };
  tasks: (connectionId: string) => Task[];
  builds: (connectionId: string) => Promise<Build[]>;
  now: () => number;
};

type Tracked = Pick<LiveFacts, 'failed'> & {
  pulls: (Omit<LivePull, 'repoId'> & { repo: string; commit: string | null })[];
  missing: string[];
  readAt: number;
};
type Kept = {
  commits: string;
  /** When it is read again although nothing moved; null when all of it could be read. */
  again: number | null;
  repos: LiveRepo[];
  /** By repository: its name in the tracker. */
  names: Map<string, string>;
  /** By repository: git's name for the text of each of its files. */
  ids: Map<string, string[]>;
  missing: string[];
};

const seconds = (iso: string) => Math.round(Date.parse(iso) / 1000);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function createLive(d: LiveDeps) {
  const code = new Map<string, Kept>();
  /** By project and repository: what it had at a commit. The others need no reading when one of them moved. */
  const owns = new Map<
    string,
    { commit: string; day: number; code: Code; changes: LiveRepo['changes'] }
  >();
  /** When a commit was made. That never changes. */
  const madeAt = new Map<string, number>();
  const textOf = textReader(d.git);
  const tracked = new Map<string, Tracked>();
  const running = new Map<string, Promise<LiveFacts>>();
  const branches = new Map<
    string,
    { at: number; branch: LiveBranch | null; seen: Seen; look: Look | null }
  >();
  const looking = new Map<string, Promise<LiveBranch[]>>();

  /** The default branch's commit; null when the repository has none, or its folder is gone. */
  const tipOf = async (repo: Repo): Promise<string | null> => {
    const at = (ref: string) =>
      d.git
        .run(
          repo.path,
          ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`],
          { expected: ['no'] },
        )
        .then((o) => o.trim() || null)
        .catch(() => null);
    // As last fetched: nobody pulls the local branch when all work is in worktrees.
    return (
      (await at(`refs/remotes/origin/${repo.baseBranch}`)) ??
      (await at(repo.baseBranch)) ??
      (await d.git.defaultBaseRef(repo.path).then(at, () => null))
    );
  };

  const readCodeOf = async (place: Place, now: number): Promise<Kept> => {
    const missing: string[] = [];
    const tips = await mapLimit(place.repos, 4, async (repo) => ({
      repo,
      commit: await tipOf(repo),
    }));
    const there = tips.flatMap((t) =>
      t.commit ? [{ repo: t.repo, commit: t.commit }] : [],
    );
    for (const t of tips)
      if (!t.commit) missing.push(`${t.repo.name} could not be read.`);
    // The day is in it: five days back is another moment tomorrow.
    const day = Math.floor(now / DAY);
    const commits = JSON.stringify([
      day,
      there.map((t) => [t.repo.id, t.commit]),
      missing,
    ]);
    const kept = code.get(place.id);
    if (kept?.commits === commits && (kept.again === null || now < kept.again))
      return kept;

    const newest = await mapLimit(there, 4, async (t) => {
      const known = madeAt.get(t.commit);
      if (known !== undefined) return { ...t, at: known };
      const at = Number(
        await d.git
          .run(t.repo.path, ['log', '-1', '--format=%ct', t.commit])
          .catch(() => '0'),
      );
      if (at > 0) madeAt.set(t.commit, at);
      return { ...t, at };
    });
    const shown = newest.toSorted((a, b) => b.at - a.at).slice(0, LIVE.repos);
    if (shown.length < newest.length)
      missing.push(
        `It shows the ${shown.length} repositories that changed last, of ${newest.length}.`,
      );
    const room = { files: LIVE.files as number, lines: LIVE.lines as number };
    let left = 0;
    const repos: LiveRepo[] = [];
    const names = new Map<string, string>();
    const ids: Kept['ids'] = new Map();
    let again: number | null = null;
    // One after the other: they share the room, and a large one is work enough at a time.
    for (const { repo, commit } of shown) {
      try {
        const key = `${place.id}/${repo.id}`;
        const was = owns.get(key);
        const isSame =
          was?.commit === commit &&
          !was.code.isFull &&
          was.code.files.length < room.files &&
          was.code.marks.length / 4 <= room.lines;
        const own = isSame
          ? was.code
          : await readCode(d.git, repo.path, commit, room, was?.code.seen);
        room.files -= own.files.length;
        room.lines -= own.marks.length / 4;
        left += own.left;
        const [changes, tags] = await Promise.all([
          isSame && was.day === day
            ? was.changes
            : readChanges(d.git, repo.path, commit, {
                since: now - LIVE.weeks * 7 * DAY,
                filesSince: now - LIVE.days * DAY,
                files: own.files,
              }),
          readTags(d.git, repo.path, now - LIVE.days * DAY),
        ]);
        ids.set(repo.id, own.ids);
        owns.set(key, { commit, day, code: own, changes });
        names.set(
          repo.id,
          (await d.trackerName(repo).catch(() => null)) ?? repo.name,
        );
        repos.push({
          id: repo.id,
          name: repo.name,
          commit,
          files: own.files,
          marks: own.marks,
          changes,
          tags,
        });
      } catch {
        missing.push(`${repo.name} could not be read.`);
        again = now + AGAIN;
      }
    }
    if (left > 0)
      missing.push(
        `${plural(left, 'file')} did not fit: too large, or too many.`,
      );
    const fresh = { commits, again, repos, names, ids, missing };
    code.set(place.id, fresh);
    return fresh;
  };

  const readTracked = async (
    place: Place,
    now: number,
    fresh: boolean,
  ): Promise<Tracked> => {
    const kept = tracked.get(place.id);
    if (!fresh && kept && (now - kept.readAt) * 1000 < KEEP_MS) return kept;
    const since = new Date((now - LIVE.days * DAY) * 1000).toISOString();
    let problem = false;
    const or = async <T>(ask: () => Promise<T>, none: T): Promise<T> => {
      try {
        return await ask();
      } catch {
        problem = true;
        return none;
      }
    };
    let t: ReturnType<LiveDeps['tracker']> | null = null;
    try {
      t = d.tracker(place.id);
    } catch {
      problem = true;
    }
    const [open, closed, builds, me] = t
      ? await Promise.all([
          or(() => t.pulls.open(place.project), []),
          or(() => t.pulls.closed(place.project, since), []),
          or(() => t.builds.failedBuilds(place.project, since), []),
          or(() => t.repos.whoAmI(), { user: '', uniqueName: null }),
        ])
      : [[], [], [], { user: '', uniqueName: null }];
    const whoOf = (p: BotPr): LiveWho =>
      isBotName(p.author) || p.description.includes(MADE_BY)
        ? 'bots'
        : p.author !== '' &&
            (same(p.author, me.user) || same(p.author, me.uniqueName ?? ''))
          ? 'you'
          : 'colleagues';
    const read: Tracked = {
      pulls: [...open, ...closed].map((p) => ({
        repo: p.repo,
        id: p.id,
        title: p.title,
        who: whoOf(p),
        opened: seconds(p.createdAt),
        ended: p.closedAt ? seconds(p.closedAt) : null,
        merged: p.merged !== undefined,
        commit: p.merged?.commit ?? null,
      })),
      failed: builds
        .map((b) => ({ at: seconds(b.finishedAt), name: b.pipeline }))
        .toSorted((a, b) => a.at - b.at),
      missing: problem
        ? ['Not everything of pull requests and checks could be read.']
        : [],
      readAt: now,
    };
    tracked.set(place.id, read);
    return read;
  };

  const facts = async (
    connectionId: string,
    fresh: boolean,
  ): Promise<LiveFacts> => {
    const place = d.place(connectionId);
    const now = Math.round(d.now() / 1000);
    const [own, t] = await Promise.all([
      readCodeOf(place, now),
      readTracked(place, now, fresh),
    ]);
    const pulls = t.pulls.flatMap(({ repo, commit: _commit, ...p }) => {
      const at = own.repos.find((r) => same(own.names.get(r.id)!, repo));
      return at ? [{ ...p, repoId: at.id }] : [];
    });
    const start = now - LIVE.days * DAY;
    return {
      // What is shown of it, not when it was read: the window makes all of it anew for another stamp.
      stamp: createHash('sha1')
        .update(
          JSON.stringify([
            own.commits,
            own.missing,
            own.repos.map((r) => r.tags),
            t.pulls,
            t.failed,
            t.missing,
            // The calendar is of the days here, and what is older than the first of the last days falls out.
            new Date(now * 1000).toDateString(),
            // What changed lately glows less by the hour.
            Math.floor(now / 3600),
            [
              ...own.repos.flatMap((r) => [...r.changes, ...r.tags]),
              ...t.failed,
              ...t.pulls.map((p) => ({ at: p.opened })),
            ].filter((x) => x.at >= start && x.at <= now).length,
          ]),
        )
        .digest('hex'),
      project: place.project,
      readAt: now,
      repos: own.repos.map((r) => ({
        ...r,
        // A pull request knows better whose a change is: its merge carries the name of who pressed the button.
        changes: r.changes.map((c) => {
          const pull = t.pulls.find(
            (p) =>
              same(p.repo, own.names.get(r.id)!) &&
              (p.id === c.pull || p.commit?.startsWith(c.id) === true),
          );
          return pull ? { ...c, who: pull.who, pull: pull.id } : c;
        }),
      })),
      pulls,
      failed: t.failed,
      missing: [...own.missing, ...t.missing],
    };
  };

  const factsOnce = (connectionId: string, fresh = false) => {
    const going = running.get(connectionId);
    if (going) return going;
    const read = facts(connectionId, fresh).finally(() =>
      running.delete(connectionId),
    );
    running.set(connectionId, read);
    return read;
  };

  const lookAtBranches = async (
    connectionId: string,
  ): Promise<LiveBranch[]> => {
    const { repos } = d.place(connectionId);
    const builds = await d.builds(connectionId);
    const now = d.now();
    const open = d.tasks(connectionId).filter((t) => t.status !== 'done');
    const all = open.flatMap((task) => {
      const build = builds.findLast((b) => b.taskId === task.id);
      const isBot =
        build !== undefined &&
        build.state !== 'taken-over' &&
        build.state !== 'let-go';
      const building = isBot && build.state === 'running' && !personHas(build);
      return activeWorkspaces(task).map((w) => ({
        key: `${task.id}:${w.id}`,
        task,
        w,
        isBot,
        building,
        waiting:
          (isBot && build.state === 'ready') ||
          (w.pullRequest?.status === 'active' && !w.pullRequest.isDraft),
      }));
    });
    const keys = new Set(all.map((x) => x.key));
    for (const key of branches.keys())
      if (key.startsWith(`${connectionId}/`) && !keys.has(key.split('/')[1]!))
        branches.delete(key);
    const read = await mapLimit(
      // The newest task is the last of the list.
      all
        .toReversed()
        .toSorted(
          (a, b) =>
            Number(b.building) - Number(a.building) ||
            Number(b.waiting) - Number(a.waiting),
        )
        .slice(0, BRANCHES),
      4,
      async (x): Promise<LiveBranch | null> => {
        const at = `${connectionId}/${x.key}`;
        const kept = branches.get(at);
        if (
          kept &&
          !x.building &&
          !kept.branch?.building &&
          now - kept.at < SLOW_MS
        )
          return kept.branch && { ...kept.branch, waiting: x.waiting };
        const seen: Seen = kept?.seen ?? new Map();
        const look = await readBranch(d.git, {
          worktree: x.w.worktreePath,
          baseRef: x.w.baseRef,
          baseSha: x.w.baseSha,
          pages: x.building ? seen : null,
          before: kept?.look ?? null,
        });
        const own = look?.own;
        const branch: LiveBranch | null =
          own && repos.some((r) => r.id === x.w.repoId)
            ? {
                key: x.key,
                taskId: x.task.id,
                repoId: x.w.repoId,
                title: x.task.name,
                who: x.isBot ? 'bot' : 'you',
                waiting: x.waiting,
                building: x.building,
                ...own,
              }
            : null;
        branches.set(at, { at: now, branch, seen, look });
        return branch;
      },
    );
    return read.filter((b) => b !== null && b.files.length > 0) as LiveBranch[];
  };

  return {
    facts: factsOnce,

    /** The same, or null when they are still what the window has (`LiveFacts.stamp`). */
    newer: async (
      connectionId: string,
      fresh: boolean,
      have: string | null,
    ): Promise<LiveFacts | null> => {
      const read = await factsOnce(connectionId, fresh);
      return read.stamp === have ? null : read;
    },

    /** Asked again while it is still looking, it is one look. */
    branches: (connectionId: string): Promise<LiveBranch[]> => {
      const going = looking.get(connectionId);
      if (going) return going;
      const look = lookAtBranches(connectionId).finally(() =>
        looking.delete(connectionId),
      );
      looking.set(connectionId, look);
      return look;
    },

    /** The lines of one file as the view has it; null for one it does not show. */
    text: async (
      connectionId: string,
      repoId: string,
      path: string,
      branch: string | null = null,
    ): Promise<string[] | null> => {
      if (branch !== null) {
        const [taskId, home] = branch.split(':');
        const shown = branches.get(`${connectionId}/${branch}`)?.branch;
        const task = d.tasks(connectionId).find((t) => t.id === taskId);
        const w = task && activeWorkspaces(task).find((x) => x.id === home);
        // Only a file the view was told of: the window names no other.
        return w && shown?.files.some((f) => f.path === path)
          ? readLines(join(w.worktreePath, path))
          : null;
      }
      const kept = code.get(connectionId);
      const files = kept?.repos.find((r) => r.id === repoId)?.files;
      const at = d.place(connectionId).repos.find((r) => r.id === repoId);
      if (!files || !at) return null;
      const id = kept!.ids.get(repoId)?.[files.findIndex(([p]) => p === path)];
      return id === undefined ? null : textOf(at.path, id);
    },
  };
}
export type Live = ReturnType<typeof createLive>;
