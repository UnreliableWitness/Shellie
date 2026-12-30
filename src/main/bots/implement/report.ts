import { CLEAR_LIMITS, type ClearReport } from '../../../shared/botImplement';
import { plain } from '../../../shared/botComment';
import { clip, oneLine } from '../../../shared/text';
import { obj, text, type ReportWorld } from '../report';

type ClearWorld = ReportWorld & {
  /** The repositories the bot may change. */
  repos: string[];
  pageTitle: (page: string) => string;
  /** The ways of working the agent was given. */
  ways: ClearReport['ways'];
};

/** How many questions a verdict can have. An item that is too big has one: split it, or let a person do it. */
const QUESTIONS: Record<ClearReport['verdict'], number> = {
  clear: 0,
  unclear: CLEAR_LIMITS.questions,
  feature: 0,
  'too-big': 1,
  person: 0,
};
const isVerdict = (v: unknown): v is ClearReport['verdict'] =>
  typeof v === 'string' && Object.hasOwn(QUESTIONS, v);

/** What is a list in a report; empty for anything else. */
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** Text with something in it on one line, cut to `max`; else null. */
export const short = (v: unknown, max: number): string | null => {
  const t = text(v);
  return t === null ? null : clip(oneLine(t), max);
};

/** As `short`, for what goes on the item: null too when nothing is left of it there, as of a bare link. */
const posted = (v: unknown, max: number): string | null => {
  const t = short(v, max);
  return t !== null && plain(t, max) !== '' ? t : null;
};

/** Whether an object a model said is a check's report. */
export const isClearReport = (r: Record<string, unknown>): boolean =>
  'verdict' in r;

/**
 * A page or file as the agent named it; null when the name holds more than a path. The lookup resolves `..` away, so
 * any words before one would pass it and then stand in the report.
 */
function named(v: unknown): string | null {
  const name = text(v);
  return name === null ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name) ||
    name.split(/[\\/]/).includes('..')
    ? null
    : name;
}

/** Where a criterion comes from, in words; null when that is not there. A page or file named is always looked up. */
function sourceOf(raw: unknown, world: ClearWorld): string | null {
  const from = obj(raw);
  if (!from) return null;
  if (text(from.page)) {
    const page = named(from.page);
    return page && world.hasPage(page)
      ? short(world.pageTitle(page), CLEAR_LIMITS.source)
      : null;
  }
  const repo = text(from.repo);
  if (repo && text(from.file)) {
    const file = named(from.file);
    return file && world.fileLines(repo, file) !== null
      ? short(`${repo}/${file}`, CLEAR_LIMITS.source)
      : null;
  }
  if (from.item === true) return 'the item';
  return from.comment === true ? 'a comment' : null;
}

/**
 * Checks what the agent of a check handed back, and never trusts it as a whole. "Clear" is what gets built without
 * anybody looking, so it stands only with something to check it by, a repository to change and nothing left to ask.
 */
export function checkClearReport(
  raw: unknown,
  world: ClearWorld,
): ClearReport | { failed: string } {
  const r = obj(raw);
  if (!r) return { failed: 'no report' };
  const { verdict } = r;
  if (!isVerdict(verdict)) return { failed: 'no verdict' };
  // Whatever shape a question has: one that cannot be read must not be lost behind a "clear".
  const asked = r.questions ?? [];
  if (verdict === 'clear' && !(Array.isArray(asked) && asked.length === 0))
    return { failed: 'questions on a clear item' };

  let dropped = 0;
  /** What passes, up to `max`; everything else is counted. */
  const keep = <T>(
    given: unknown[],
    max: number,
    pick: (x: unknown, kept: T[]) => T | null,
  ): T[] => {
    const kept: T[] = [];
    for (const x of given) {
      const t = kept.length < max ? pick(x, kept) : null;
      if (t === null) dropped += 1;
      else kept.push(t);
    }
    return kept;
  };

  const given = list(r.criteria);
  const criteria = keep<ClearReport['criteria'][number]>(
    // Not one past these is looked at: each can cost a file read on the main process.
    given.slice(0, CLEAR_LIMITS.criteria),
    CLEAR_LIMITS.criteria,
    (x) => {
      const c = obj(x);
      const says = short(c?.text, CLEAR_LIMITS.criterion);
      const from = sourceOf(c?.from, world);
      return says && from ? { text: says, from } : null;
    },
  );
  dropped += given.length - Math.min(given.length, CLEAR_LIMITS.criteria);
  const repositories = keep<string>(
    list(r.repositories),
    world.repos.length,
    (x, kept) => {
      const repo = text(x);
      return repo && world.repos.includes(repo) && !kept.includes(repo)
        ? repo
        : null;
    },
  );
  // The agent names pages; when each applies is as Shellie gave it.
  const ways = keep<ClearReport['ways'][number]>(
    list(r.ways),
    world.ways.length,
    (x, kept) => {
      const way = world.ways.find((w) => w.page === text(x));
      return way && !kept.includes(way) ? way : null;
    },
  );
  const questions = keep<ClearReport['questions'][number]>(
    list(r.questions),
    QUESTIONS[verdict],
    (x) => {
      const q = obj(x);
      const question = posted(q?.question, CLEAR_LIMITS.question);
      const why = posted(q?.why, CLEAR_LIMITS.why);
      const otherwise = posted(q?.otherwise, CLEAR_LIMITS.otherwise);
      return question && why && otherwise ? { question, why, otherwise } : null;
    },
  );

  if (verdict === 'clear' && criteria.length === 0)
    return { failed: 'a clear item without criteria' };
  if (verdict === 'clear' && repositories.length === 0)
    return { failed: 'a clear item without a repository' };
  if (verdict === 'unclear' && questions.length === 0)
    return { failed: 'an unclear item without a question' };
  if (verdict === 'too-big' && questions.length === 0)
    return { failed: 'an item that is too big without its question' };
  return {
    verdict,
    criteria,
    repositories,
    approach: short(r.approach, CLEAR_LIMITS.approach),
    questions,
    ways,
    dropped,
  };
}
