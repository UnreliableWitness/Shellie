import path from 'node:path';
import { z } from 'zod';
import {
  BuildSchema,
  holdsLane,
  isOpenBuild,
  type Build,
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
  /** The tokens of one local day: per project, per bot. Apart from the builds, which know no days. */
  used: z
    .object({
      day: z.string(),
      projects: z.record(z.string(), z.record(z.string(), z.number())),
    })
    .nullable()
    .catch(null),
  /** The local day the last practice build began. Apart from the builds: a person can make one real the same day. */
  practised: z.string().nullable().catch(null),
});
type BuildFile = z.infer<typeof FileSchema>;

const readBuild = (raw: unknown): Build | null =>
  BuildSchema.safeParse(raw).data ?? null;

const idOf = (raw: unknown): unknown =>
  typeof raw === 'object' && raw !== null && 'id' in raw ? raw.id : undefined;

/**
 * The given build with the use of `was` where that is higher: a round's tokens only grow, so a copy from before the
 * last report takes nothing back. `more` is what this build used since `was`.
 */
function withUse(build: Build, was: Build | null) {
  let more = 0;
  const rounds = build.rounds.map((r, i) => {
    const before = was?.rounds[i];
    if (before && before.tokens > r.tokens)
      return { ...r, tokens: before.tokens, eur: before.eur };
    more += r.tokens - (before?.tokens ?? 0);
    return r;
  });
  return { build: { ...build, rounds }, more };
}

/** Without the oldest finished builds of the bot of `saved`; what cannot be read stays. */
function trimmed(builds: unknown[], saved: Build): unknown[] {
  let finished = 0;
  return builds.filter((raw) => {
    const b = readBuild(raw);
    return (
      !b ||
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
  private read: { from: unknown[]; builds: Build[] } | null = null;

  constructor(
    dataDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.store = new JsonFileStore<BuildFile>(
      path.join(dataDir, 'bots', 'builds.json'),
      FileSchema,
      () => ({ version: 1, builds: [], used: null, practised: null }),
      undefined,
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
   * Adds the build, or replaces the one with its id, and gives it back as it is kept. What its rounds used more than
   * was kept counts for today, so save as soon as tokens are reported. It throws, and keeps nothing, when the build
   * would take the lane from another.
   */
  async save(build: Build): Promise<Build> {
    const given = BuildSchema.parse(build);
    let kept = given;
    await this.store.update((f) => {
      const at = f.builds.findIndex((raw) => idOf(raw) === given.id);
      const was = at < 0 ? null : readBuild(f.builds[at]);
      if (at >= 0 && !was)
        throw new Error('This build was made by a newer Shellie.');
      if (was && was.rounds.length > given.rounds.length)
        throw new Error('A build cannot lose a round.');
      if (
        holdsLane(given) &&
        !(was && holdsLane(was)) &&
        this.current() !== null
      )
        throw new Error('Another build is going on this computer.');

      const used = withUse(given, was);
      kept = used.build;
      const { day } = dayWindow(this.now());
      if (used.more > 0) {
        const projects = f.used?.day === day ? f.used.projects : {};
        const bots = projects[kept.project] ?? {};
        f.used = {
          day,
          projects: {
            ...projects,
            [kept.project]: {
              ...bots,
              [kept.bot]: (bots[kept.bot] ?? 0) + used.more,
            },
          },
        };
      }
      if (!was && kept.practising) f.practised = day;
      const builds = was ? f.builds.with(at, kept) : [kept, ...f.builds];
      f.builds = isOpenBuild(kept) ? builds : trimmed(builds, kept);
    });
    for (const fn of this.listeners) fn();
    return kept;
  }

  /** What the bot's builds used today, in the one project or in all of them. */
  tokensToday(bot: string, project?: string): number {
    const { used } = this.store.value;
    if (used?.day !== dayWindow(this.now()).day) return 0;
    return Object.entries(used.projects)
      .filter(([p]) => project === undefined || p === project)
      .reduce((sum, [, bots]) => sum + (bots[bot] ?? 0), 0);
  }

  /** Whether a practice build began today on this computer, in any project. */
  practisedToday(): boolean {
    return this.store.value.practised === dayWindow(this.now()).day;
  }
}
