import { CLEAR_LIMITS, type ClearReport } from '../../../shared/botImplement';
import { clip, oneLine } from '../../../shared/text';
import { obj, text, type ReportWorld } from '../report';

type ClearWorld = ReportWorld & {
  /** The repositories the bot may change. */
  repos: string[];
  pageTitle: (page: string) => string;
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

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const short = (v: unknown, max: number): string | null => {
  const t = text(v);
  return t === null ? null : clip(oneLine(t), max);
};

/** Whether an object a model said is a check's report. */
export const isClearReport = (r: Record<string, unknown>): boolean =>
  'verdict' in r;

/** Where a criterion comes from, in words; null when that is not there. A page or file named is always looked up. */
function sourceOf(raw: unknown, world: ClearWorld): string | null {
  const from = obj(raw);
  if (!from) return null;
  const page = text(from.page);
  if (page) return world.hasPage(page) ? world.pageTitle(page) : null;
  const repo = text(from.repo);
  const file = text(from.file);
  if (repo && file)
    return world.fileLines(repo, file) !== null ? `${repo}/${file}` : null;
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
  if (verdict === 'clear' && list(r.questions).length > 0)
    return { failed: 'questions on a clear item' };

  let dropped = 0;
  /** What passes, up to `max`; everything else is counted. */
  const keep = <T>(
    v: unknown,
    max: number,
    pick: (x: unknown, kept: T[]) => T | null,
  ): T[] => {
    const kept: T[] = [];
    for (const x of list(v)) {
      const t = kept.length < max ? pick(x, kept) : null;
      if (t === null) dropped += 1;
      else kept.push(t);
    }
    return kept;
  };

  const criteria = keep<ClearReport['criteria'][number]>(
    r.criteria,
    Infinity,
    (x) => {
      const c = obj(x);
      const says = short(c?.text, CLEAR_LIMITS.criterion);
      const from = sourceOf(c?.from, world);
      return says && from ? { text: says, from } : null;
    },
  );
  const repositories = keep<string>(r.repositories, Infinity, (x, kept) => {
    const repo = text(x);
    return repo && world.repos.includes(repo) && !kept.includes(repo)
      ? repo
      : null;
  });
  const questions = keep<ClearReport['questions'][number]>(
    r.questions,
    QUESTIONS[verdict],
    (x) => {
      const q = obj(x);
      const question = short(q?.question, CLEAR_LIMITS.question);
      const why = short(q?.why, CLEAR_LIMITS.why);
      const otherwise = short(q?.otherwise, CLEAR_LIMITS.otherwise);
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
    dropped,
  };
}
