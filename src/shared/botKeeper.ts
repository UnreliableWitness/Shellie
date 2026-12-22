import { z } from 'zod';
import { compareNames } from './text';

/**
 * What the Brain keeper keeps in the brain (`brain/keeper.json`), so every colleague's Shellie has it: the pull
 * requests a run has read (one reading each, whichever computer), and its proposals with their answers. One file
 * with one merge rule: two computers that write it at once never lose each other's lines.
 */
export const KEEPER_FILE = 'brain/keeper.json';

const EvidenceSchema = z.discriminatedUnion('kind', [
  /** The work item itself, or a comment on it: who said it and the words. */
  z.object({
    kind: z.literal('item'),
    by: z.string().nullable(),
    quote: z.string(),
  }),
  z.object({ kind: z.literal('pr'), id: z.number().int() }),
  z.object({
    kind: z.literal('file'),
    repo: z.string(),
    file: z.string(),
    lines: z.tuple([z.number().int(), z.number().int()]).optional(),
  }),
]);
export type KeeperEvidence = z.infer<typeof EvidenceSchema>;

const ProposalSchema = z.object({
  id: z.string(),
  /** The closed work item it came from, and the pull requests that run read. */
  itemId: z.number().int(),
  /** The repository the item's number counts in (GitHub); absent on Azure DevOps. */
  repo: z.string().optional(),
  itemTitle: z.string(),
  prs: z.array(z.number().int()),
  /** The brain page, `wiki/<file>.md`; `before` empty means the page is new. */
  page: z.string(),
  /** The heading the change is under, as the page has it; null for a new page or text before the first heading. */
  section: z.string().nullable(),
  before: z.string(),
  after: z.string(),
  why: z.string(),
  evidence: z.array(EvidenceSchema),
  /** Whose computer ran the keeper, and when. */
  by: z.string(),
  at: z.string(),
  state: z.enum(['open', 'accepted', 'declined']),
  answered: z
    .object({ by: z.string(), at: z.string(), reason: z.string().optional() })
    .nullable(),
});
export type KeeperProposal = z.infer<typeof ProposalSchema>;

/** A question a closed item raised and nothing readable answered. Kept with the proposals; answered by a person. */
const QuestionSchema = z.object({
  id: z.string(),
  itemId: z.number().int(),
  repo: z.string().optional(),
  itemTitle: z.string(),
  question: z.string(),
  by: z.string(),
  at: z.string(),
  state: z.enum(['open', 'answered', 'dismissed']),
  answered: z
    .object({ by: z.string(), at: z.string(), answer: z.string().optional() })
    .nullable(),
});
export type KeeperQuestion = z.infer<typeof QuestionSchema>;

/**
 * What became of the proposal or question a run made, as the brain has it now. `gone`: the brain does not have it any
 * more. `reason` is a declined proposal's, `by` and `at` are there once someone answered.
 */
export type KeeperReply = {
  /** The proposal's or the question's id. */
  id: string;
  state: KeeperProposal['state'] | KeeperQuestion['state'] | 'gone';
  by?: string;
  at?: string;
  reason?: string;
};

export function keeperAnswerOf(file: KeeperFile, id: string): KeeperReply {
  const p = file.proposals.find((x) => x.id === id);
  const made = p ?? file.questions.find((x) => x.id === id);
  if (!made) return { id, state: 'gone' };
  return {
    id,
    state: made.state,
    ...(made.answered ? { by: made.answered.by, at: made.answered.at } : {}),
    ...(p?.answered?.reason ? { reason: p.answered.reason } : {}),
  };
}

export const KeeperFileSchema = z.object({
  format: z.literal(1),
  /** Pull requests a run has read, by id: which item's run, and when. */
  prs: z.record(
    z.string(),
    z.object({ item: z.number().int(), at: z.string() }),
  ),
  proposals: z.array(ProposalSchema),
  questions: z.array(QuestionSchema).default([]),
});
export type KeeperFile = z.infer<typeof KeeperFileSchema>;

/**
 * The key the keeper's record keeps a pull request under: its number where numbers count across the place (Azure
 * DevOps, as it always was), `<repo>#<number>` where they count per repository (GitHub).
 */
export const keeperPrKey = (
  pr: { id: number; repo: string },
  perRepo: boolean,
): string => (perRepo ? `${pr.repo}#${pr.id}` : String(pr.id));

/** Numbers in their order, then the keys with a repository by name. */
const byPrKey = (a: string, b: string): number => {
  const x = /^\d+$/.test(a);
  const y = /^\d+$/.test(b);
  if (x && y) return Number(a) - Number(b);
  if (x !== y) return x ? -1 : 1;
  return a.localeCompare(b);
};

export const emptyKeeper = (): KeeperFile => ({
  format: 1,
  prs: {},
  proposals: [],
  questions: [],
});

/** A side that is not a keeper file counts as empty. */
export const keeperOf = (v: unknown): KeeperFile =>
  KeeperFileSchema.safeParse(v).data ?? emptyKeeper();

const earlier = (a: string, b: string) => Date.parse(a) <= Date.parse(b);

/**
 * Both sides' lines. A pull request read on both sides keeps the earlier reading. A proposal answered on one side
 * is answered; answered on both, the first answer stands (so of two colleagues who answer at once, one wins and
 * both computers agree which). Sorted, so two computers write the same file.
 */
export function mergeKeeper(ours: KeeperFile, theirs: KeeperFile): KeeperFile {
  const prs: KeeperFile['prs'] = {};
  for (const side of [ours, theirs])
    for (const [id, r] of Object.entries(side.prs)) {
      const have = prs[id];
      if (!have || !earlier(have.at, r.at)) prs[id] = r;
    }
  return {
    format: 1,
    prs: Object.fromEntries(
      Object.entries(prs).sort(([a], [b]) => byPrKey(a, b)),
    ),
    proposals: firstAnswers([...ours.proposals, ...theirs.proposals]),
    questions: firstAnswers([...ours.questions, ...theirs.questions]),
  };
}

/** One line per id: an answered one over an open one, the first answer of two. Oldest first. */
function firstAnswers<
  T extends { id: string; at: string; answered: { at: string } | null },
>(all: T[]): T[] {
  const byId = new Map<string, T>();
  for (const p of all) {
    const have = byId.get(p.id);
    if (!have) byId.set(p.id, p);
    else if (!have.answered && p.answered) byId.set(p.id, p);
    else if (
      have.answered &&
      p.answered &&
      !earlier(have.answered.at, p.answered.at)
    )
      byId.set(p.id, p);
  }
  return [...byId.values()].sort(
    (a, b) => compareNames(a.at, b.at) || compareNames(a.id, b.id),
  );
}

/**
 * `mergeKeeper` for the brain's merge. A side this Shellie cannot read (a newer Shellie wrote it) is never thrown
 * away for an empty file: it is taken whole, the colleague's side first.
 */
export function mergeKeeperJson(ours: unknown, theirs: unknown): unknown {
  const a = KeeperFileSchema.safeParse(ours);
  const b = KeeperFileSchema.safeParse(theirs);
  if (a.success && b.success) return mergeKeeper(a.data, b.data);
  const there = (v: unknown) => typeof v === 'object' && v !== null;
  if (!b.success && there(theirs)) return theirs;
  if (!a.success && there(ours)) return ours;
  return mergeKeeper(keeperOf(ours), keeperOf(theirs));
}

const sameText = (a: string | null, b: string | null) =>
  (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/**
 * Whether an open proposal already changes the same section of the same page from the same source (the item, or a
 * pull request both runs read). The safety net behind the claim and the record, which sync with a delay.
 */
export function isDuplicate(
  file: KeeperFile,
  p: Pick<KeeperProposal, 'page' | 'section' | 'itemId' | 'prs'>,
): boolean {
  return file.proposals.some(
    (x) =>
      x.state === 'open' &&
      sameText(x.page, p.page) &&
      sameText(x.section, p.section) &&
      (x.itemId === p.itemId || x.prs.some((id) => p.prs.includes(id))),
  );
}

/** How often `needle` occurs in `text`. */
export function occurrences(text: string, needle: string): number {
  if (needle === '') return 0;
  let n = 0;
  for (
    let at = text.indexOf(needle);
    at >= 0;
    at = text.indexOf(needle, at + needle.length)
  )
    n += 1;
  return n;
}

/**
 * The page with the proposal applied; `stale` when it no longer fits: the page changed since the run (`before` is
 * not there exactly once), or a page the proposal meant to add is there now. Never applied blindly.
 */
export function applyProposal(
  /** The page as it is now; null when it does not exist. */
  page: string | null,
  p: Pick<KeeperProposal, 'before' | 'after'>,
): { text: string } | 'stale' {
  if (p.before === '')
    return page === null
      ? { text: p.after.endsWith('\n') ? p.after : `${p.after}\n` }
      : 'stale';
  if (page === null || occurrences(page, p.before) !== 1) return 'stale';
  return { text: page.replace(p.before, () => p.after) };
}
