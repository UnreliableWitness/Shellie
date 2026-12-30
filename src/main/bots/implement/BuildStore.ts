import { openAsked, type Ask } from '../../../shared/botAsked';
import { addUsed, type Used } from '../../../shared/dayLimit';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  again,
  withAsked,
  BuildSchema,
  holdsLane,
  isEnded,
  isOpenBuild,
  personHas,
  steerOver,
  type Build,
  type BuildRound,
} from '../../../shared/botBuild';
import { dayWindow } from '../../dreams/limit';
import { JsonFileStore } from '../../usage/JsonFileStore';

/** How many finished builds one bot of a project keeps. */
const KEEP = 200;

const FileSchema = z.looseObject({
  version: z.literal(1),
  /**
   * Newest first. Each is read on its own (`BuildStore.builds`): one that this Shellie cannot read, as of a newer one,
   * stays in the file as it is and costs no other build.
   */
  builds: z.array(z.unknown()),
  /** The use of one local day, in tokens: per project, per bot. Apart from the builds, which know no days. */
  used: z
    .object({
      day: z.string(),
      projects: z.record(z.string(), z.record(z.string(), z.number())),
      /** The euros of the same use; null when some of it has no price. */
      eur: z
        .record(z.string(), z.record(z.string(), z.number().nullable()))
        .default({}),
    })
    .nullable()
    .catch(null),
  /** The local day the bot's own last practice build began. Apart from the builds: a person can make one real the same day. */
  practised: z.string().nullable().catch(null),
});
type BuildFile = z.infer<typeof FileSchema>;

function parseBuild(raw: unknown): Build | null {
  const b = BuildSchema.safeParse(raw).data;
  if (!b) return null;
  // An older Shellie ends a build and knows nothing of a person who has it.
  return isEnded(b) ? steerOver(b, b.endedAt ?? b.startedAt) : b;
}

/**
 * What was read of each build in the file. A save puts a new one in the place of the old and changes none, so each is
 * read once and not at every look at the lane.
 */
const parsed = new WeakMap<object, Build | null>();
function readBuild(raw: unknown): Build | null {
  // What is no object is no build.
  if (typeof raw !== 'object' || raw === null) return null;
  const had = parsed.get(raw);
  if (had !== undefined) return had;
  const b = parseBuild(raw);
  parsed.set(raw, b);
  return b;
}

type Fields = Record<string, unknown>;
const fieldsOf = (raw: unknown): Fields =>
  typeof raw === 'object' && raw !== null ? (raw as Fields) : {};

/** States that say of a build this Shellie cannot read that nothing goes on in it. */
const OVER: unknown[] = ['opened', 'taken-over', 'let-go', 'failed'];

/**
 * A round as it is kept: a session that is known stays until another takes its place, for it is what a person's Take
 * over goes on in. Tokens only grow, so a round with fewer than `was` is a copy from before the last report: it takes
 * nothing back, not the tokens and not what it does not know yet.
 */
function roundOver(given: BuildRound, was: BuildRound | undefined): BuildRound {
  if (!was) return given;
  const round = {
    ...given,
    session: given.session ?? was.session,
    reviewSession: given.reviewSession ?? was.reviewSession,
  };
  if (given.tokens >= was.tokens) return round;
  return {
    ...round,
    tokens: was.tokens,
    eur: was.eur,
    reviewTokens: was.reviewTokens,
    reviewEur: was.reviewEur,
    peaks: was.peaks,
    endedAt: given.endedAt ?? was.endedAt,
    report: given.report ?? was.report,
    checks: given.checks.length > 0 ? given.checks : was.checks,
    review: given.review ?? was.review,
  };
}

/** The kept rounds with only the use of `given` added, for a save that is refused: what was used was used. */
const withUseOf = (was: BuildRound[], given: BuildRound[]): BuildRound[] => [
  ...was.map((r, i) =>
    given[i] && given[i].tokens > r.tokens
      ? {
          ...r,
          tokens: given[i].tokens,
          eur: given[i].eur,
          reviewTokens: given[i].reviewTokens,
          reviewEur: given[i].reviewEur,
          peaks: given[i].peaks,
        }
      : r,
  ),
  ...given.slice(was.length),
];

type DayUse = NonNullable<BuildFile['used']>;
const NO_USE: Pick<DayUse, 'projects' | 'eur'> = { projects: {}, eur: {} };
const usedIn = (rounds: BuildRound[]): Used =>
  rounds.reduce<Used>(
    // A round that used nothing has no price to miss.
    (sum, r) =>
      addUsed(sum, { tokens: r.tokens, eur: r.tokens === 0 ? 0 : r.eur }),
    { tokens: 0, eur: 0 },
  );

/**
 * `next` as it goes in the file over `raw`, which was read as `was`: with the fields of `raw` this Shellie does not
 * know, and as it stands there where nothing changed.
 */
function over(next: object, was: object, raw: unknown): Fields {
  const before = fieldsOf(raw);
  const out: Fields = {};
  for (const [k, v] of Object.entries(before)) if (!(k in was)) out[k] = v;
  for (const [k, v] of Object.entries(next))
    out[k] =
      k in before && isDeepStrictEqual(v, (was as Fields)[k]) ? before[k] : v;
  return out;
}
function buildOver(next: Build, was: Build, raw: unknown): Fields {
  const before = fieldsOf(raw);
  const rounds = Array.isArray(before.rounds) ? before.rounds : [];
  return {
    ...over(next, was, raw),
    item: over(next.item, was.item, before.item),
    rounds: next.rounds.map((r, i) =>
      was.rounds[i] ? over(r, was.rounds[i], rounds[i]) : r,
    ),
  };
}

/** Why the change may not be made; null when it may. `lane`: another build holds the lane. */
function refusal(next: Build, was: Build | null, lane: boolean): string | null {
  if (was && isEnded(was) && next.state !== was.state)
    return 'This build has ended.';
  if (was && was.rounds.length > next.rounds.length)
    return 'A build cannot lose a round.';
  const stopped = was !== null && !holdsLane(was) && !isEnded(was);
  // A person can take over or let go of any that stopped; only one that did not fail can come to anything else.
  const byPerson = next.state === 'taken-over' || next.state === 'let-go';
  if (
    stopped &&
    (holdsLane(next) ||
      (was.state === 'failed' && next.state !== was.state && !byPerson))
  )
    return 'This build has stopped. Only a person starts it again.';
  if (was || !holdsLane(next)) return null;
  return lane ? ANOTHER : null;
}
const ANOTHER = 'Another build is going on this computer.';

/** Without the oldest finished builds of the bot of `saved`, which is finished; it and what cannot be read stay. */
function trimmed(builds: unknown[], saved: Build): unknown[] {
  let finished = 1;
  return builds.filter((raw) => {
    const b = readBuild(raw);
    return (
      !b ||
      b.id === saved.id ||
      b.project !== saved.project ||
      b.bot !== saved.bot ||
      isOpenBuild(b) ||
      ++finished <= KEEP
    );
  });
}

/** The Implementer's builds on this computer (`<dataDir>/bots/builds.json`). Nothing here leaves the computer. */
export class BuildStore {
  private readonly store: JsonFileStore<BuildFile>;
  private readonly listeners = new Set<() => void>();
  /** Told of every change that was kept, with the build as it was. */
  onSaved: ((was: Build | null, now: Build) => void) | null = null;
  private read: { from: unknown[]; builds: Build[] } | null = null;

  constructor(
    dataDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.store = new JsonFileStore<BuildFile>(
      path.join(dataDir, 'bots', 'builds.json'),
      FileSchema,
      () => ({ version: 1, builds: [], used: null, practised: null }),
      // It is written with every message of an agent.
      0,
      // A save replaces a build whole and changes none in place.
      (f) => ({ ...f }),
    );
  }

  load(): Promise<{ recovered: boolean; backup?: string }> {
    return this.store.load();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Every build this Shellie can read, newest first. */
  /** Every build that is kept, of all projects. */
  ofAllProjects(): Build[] {
    return this.builds();
  }

  private builds(): Build[] {
    const from = this.store.value.builds;
    if (this.read?.from !== from)
      this.read = { from, builds: from.flatMap((raw) => readBuild(raw) ?? []) };
    return this.read.builds;
  }

  /** The project's builds, newest first. */
  all(project: string): Build[] {
    return this.builds().filter((b) => b.project === project);
  }

  /** The project's builds that the bot or a person still has something to do with, newest first. */
  open(project: string): Build[] {
    return this.all(project).filter(isOpenBuild);
  }

  /** The builds made in a task, newest first. */
  ofTask(taskId: string): Build[] {
    return this.builds().filter((b) => b.taskId === taskId);
  }

  get(id: string): Build | null {
    return this.builds().find((b) => b.id === id) ?? null;
  }

  /**
   * The build that holds the lane, over all projects; null when the lane is free. Of two (a newer Shellie's build can
   * become readable again beside one that began since) the oldest, so they end one after the other.
   */
  current(): Build | null {
    return this.builds().findLast(holdsLane) ?? null;
  }

  /**
   * The builds in the file that this Shellie cannot read and that may still be going, as in a newer Shellie: their
   * project and task where those can be told. They do not hold the lane; their tasks are not to be touched.
   */
  unreadable(): { project: string | null; taskId: string | null }[] {
    const word = (v: unknown) => (typeof v === 'string' ? v : null);
    return this.store.value.builds.flatMap((raw) => {
      // What is no object names nothing that could be protected.
      if (typeof raw !== 'object' || raw === null || readBuild(raw)) return [];
      const { state, project, taskId } = raw as Fields;
      return OVER.includes(state)
        ? []
        : [{ project: word(project), taskId: word(taskId) }];
    });
  }

  /**
   * Adds the build, or replaces the one with its id, and gives it back as it is kept. What its rounds used more than
   * was kept counts for today, so save as soon as tokens are reported.
   *
   * It throws when the build would take the lane from another, and when a late save would change one that has ended or
   * start one that stopped (`reopen`). Then only what was used is kept.
   */
  async save(build: Build): Promise<Build> {
    const given = BuildSchema.parse(build);
    return this.change(given.id, (was) => {
      const refused = refusal(given, was, this.current() !== null);
      if (refused && !was) throw new Error(refused);
      return was && refused
        ? {
            next: { ...was, rounds: withUseOf(was.rounds, given.rounds) },
            refused,
          }
        : {
            next: {
              ...given,
              rounds: given.rounds.map((r, i) => roundOver(r, was?.rounds[i])),
            },
          };
    });
  }

  /**
   * Runs a build again that is ready, stuck or failed, because a person asked (`again`). `replies` is what was answered
   * on its item. It throws when the lane is taken.
   */
  reopen(id: string, replies: string[]): Promise<Build> {
    return this.change(id, (was) => {
      if (!was) throw new Error('This build is no longer there.');
      if (isEnded(was)) throw new Error('This build has ended.');
      if (holdsLane(was)) throw new Error('This build is going already.');
      if (this.current()) throw new Error(ANOTHER);
      return { next: again(was, replies) };
    });
  }

  /**
   * A build whose pull requests are open goes on with what people asked there (`Build.asked`). It throws when the
   * build is somewhere else by now, or another one holds the lane.
   */
  reopenAsked(id: string, asks: Ask[]): Promise<Build> {
    return this.change(id, (was) => {
      if (was?.state !== 'opened' || openAsked(was))
        throw new Error('The pull requests of this build are not open.');
      if (this.current()) throw new Error(ANOTHER);
      const at = new Date(this.now()).toISOString();
      return { next: withAsked(was, asks, at) };
    });
  }

  /**
   * The bot goes on with a build that a person had (`handedBack`). It throws when nobody has it, as at a second press,
   * and when another one holds the lane: a build that was stuck or ready did not keep it.
   */
  handBack(id: string, make: (was: Build) => Build): Promise<Build> {
    return this.change(id, (was) => {
      if (!was) throw new Error('This build is no longer there.');
      if (isEnded(was)) throw new Error('This build has ended.');
      if (!personHas(was)) throw new Error('This build is with nobody.');
      if ((this.current()?.id ?? id) !== id) throw new Error(ANOTHER);
      return { next: make(was) };
    });
  }

  /**
   * Takes away a build of which nothing was made yet: its item could not be taken after all. One that is not there is
   * fine. It throws for a build with a task or a round.
   */
  async remove(id: string): Promise<void> {
    const b = this.get(id);
    if (!b) return;
    if (b.taskId !== null || b.rounds.length > 0)
      throw new Error('This build has begun, so it is not taken away.');
    await this.store.update((f) => {
      f.builds = f.builds.filter((raw) => fieldsOf(raw).id !== id);
    });
    for (const fn of this.listeners) fn();
  }

  /** Writes what `make` makes of the build, counts what it used more, and throws when it was refused. */
  private async change(
    id: string,
    make: (was: Build | null) => { next: Build; refused?: string },
  ): Promise<Build> {
    const box: {
      made?: { next: Build; refused?: string };
      was?: Build | null;
    } = {};
    await this.store.update((f) => {
      const at = f.builds.findIndex((raw) => fieldsOf(raw).id === id);
      const raw = f.builds[at];
      const was = at < 0 ? null : readBuild(raw);
      if (at >= 0 && !was)
        throw new Error('This Shellie cannot read this build.');
      const made = make(was);
      // One that is over is with nobody any more, whatever ended it.
      box.made = isEnded(made.next)
        ? {
            ...made,
            next: steerOver(made.next, new Date(this.now()).toISOString()),
          }
        : made;
      box.was = was;
      const { next } = box.made;
      const now = usedIn(next.rounds);
      const before = usedIn(was?.rounds ?? []);
      this.count(f, next, {
        tokens: now.tokens - before.tokens,
        eur:
          now.eur === null || before.eur === null ? null : now.eur - before.eur,
      });
      if (!was && next.practising && !next.person)
        f.practised = dayWindow(this.now()).day;
      const builds = was
        ? f.builds.with(at, buildOver(next, was, raw))
        : [next, ...f.builds];
      f.builds = isOpenBuild(next) ? builds : trimmed(builds, next);
    });
    const made = box.made as NonNullable<typeof box.made>;
    for (const fn of this.listeners) fn();
    if (made.refused) throw new Error(made.refused);
    this.onSaved?.(box.was ?? null, made.next);
    return made.next;
  }

  /** Adds what a build used to its bot's day. */
  private count(f: BuildFile, b: Build, more: Used): void {
    if (more.tokens <= 0) return;
    const { day } = dayWindow(this.now());
    const { projects, eur } = f.used?.day === day ? f.used : { ...NO_USE };
    const bots = projects[b.project] ?? {};
    const eurs = eur[b.project] ?? {};
    const was = eurs[b.bot] === undefined ? 0 : eurs[b.bot]!;
    f.used = {
      day,
      projects: {
        ...projects,
        [b.project]: { ...bots, [b.bot]: (bots[b.bot] ?? 0) + more.tokens },
      },
      eur: {
        ...eur,
        [b.project]: {
          ...eurs,
          [b.bot]: was === null || more.eur === null ? null : was + more.eur,
        },
      },
    };
  }

  /** What the bot's builds used today, in the one project or in all of them. */
  usedToday(bot: string, project?: string): Used {
    const { used } = this.store.value;
    const none: Used = { tokens: 0, eur: 0 };
    if (used?.day !== dayWindow(this.now()).day) return none;
    return Object.entries(used.projects)
      .filter(([p]) => project === undefined || p === project)
      .reduce((sum, [p, bots]) => {
        const eur = used.eur[p]?.[bot];
        return addUsed(sum, {
          tokens: bots[bot] ?? 0,
          eur: eur === undefined ? 0 : eur,
        });
      }, none);
  }

  /** Whether a practice build began today on this computer, in any project. */
  practisedToday(): boolean {
    return this.store.value.practised === dayWindow(this.now()).day;
  }
}
