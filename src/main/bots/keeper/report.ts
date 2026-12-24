import { occurrences, type KeeperEvidence } from '../../../shared/botKeeper';
import { isShellieTarget, isWayTarget } from '../../brain/projectGuard';
import { obj } from '../report';

/** How long the parts of a proposal may be. A keeper changes a passage, not a page. */
export const KEEPER_LIMITS = {
  before: 2000,
  after: 4000,
  why: 300,
  question: 300,
  quote: 400,
} as const;

/** What a keeper run found, after every line of it was checked against what the run could really read. */
export type CheckedKeeperReport =
  | { result: 'nothing' }
  | {
      result: 'proposal';
      page: string;
      /** The heading the change is under, read from the page itself; null for a new page or text before the first heading. */
      section: string | null;
      before: string;
      after: string;
      why: string;
      evidence: KeeperEvidence[];
      /** Evidence lines that pointed at something that is not there. */
      dropped: number;
    }
  | { result: 'question'; question: string };

/** What the run folder holds, as the check asks about it. */
export type KeeperWorld = {
  /** A brain page's text by its path (`wiki/<file>.md`); null when there is no such page. */
  page: (page: string) => string | null;
  /** The pull requests the run was given. */
  prs: readonly number[];
  /** The file's line count; null when it is not a file inside that repo. */
  fileLines: (repo: string, file: string) => number | null;
  /** The work item as the run read it: its description and comments. */
  item: { by: string | null; text: string }[];
};

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** A page of the brain's wiki and nothing else: no way out of the folder, no other kind of file. */
const PAGE = /^wiki\/[\w][\w .-]*(\/[\w][\w .-]*)*\.md$/;
export const isWikiPage = (page: string): boolean =>
  PAGE.test(page) && !page.includes('..');

/** The heading above the place `before` is at; null before the first heading. */
export function sectionOf(page: string, before: string): string | null {
  const at = page.indexOf(before);
  if (at < 0) return null;
  let found: string | null = null;
  for (const m of page.slice(0, at).matchAll(/^#{1,6}[ \t]+(.+?)[ \t]*#*$/gm))
    found = m[1].trim();
  return found;
}

function evidenceOf(raw: unknown, world: KeeperWorld): KeeperEvidence | null {
  const e = obj(raw);
  if (!e) return null;
  if (e.kind === 'pr')
    return typeof e.id === 'number' && world.prs.includes(e.id)
      ? { kind: 'pr', id: e.id }
      : null;
  if (e.kind === 'file') {
    const repo = str(e.repo).trim();
    const file = str(e.file).trim();
    const count = repo && file ? world.fileLines(repo, file) : null;
    if (count === null) return null;
    const l = e.lines;
    const lines =
      Array.isArray(l) &&
      l.length === 2 &&
      Number.isInteger(l[0]) &&
      Number.isInteger(l[1]) &&
      l[0] >= 1 &&
      l[0] <= l[1] &&
      l[1] <= count
        ? ([l[0], l[1]] as [number, number])
        : undefined;
    return lines
      ? { kind: 'file', repo, file, lines }
      : { kind: 'file', repo, file };
  }
  if (e.kind === 'item') {
    // The words must really be in the item: a quote the model made up is no evidence.
    const quote = str(e.quote).trim();
    if (squash(quote).length < 12 || quote.length > KEEPER_LIMITS.quote)
      return null;
    const said = world.item.find((c) => squash(c.text).includes(squash(quote)));
    return said ? { kind: 'item', by: said.by, quote } : null;
  }
  return null;
}

/**
 * Checks what the keeper's agent handed back and never trusts it as a whole. A proposal stands only when the page
 * is a wiki page, `before` is in it exactly once (or the page is new and `before` is empty), something changes, and
 * at least one line of evidence points at something that is there.
 */
export function checkKeeperReport(
  raw: unknown,
  world: KeeperWorld,
): CheckedKeeperReport | { failed: string } {
  const r = obj(raw);
  if (!r) return { failed: 'no report' };
  if (r.result === 'nothing') return { result: 'nothing' };
  if (r.result === 'question') {
    const question = str(r.question).replace(/\s+/g, ' ').trim();
    return question && question.length <= KEEPER_LIMITS.question
      ? { result: 'question', question }
      : { failed: 'no readable question' };
  }
  if (r.result !== 'proposal') return { failed: 'no result' };

  const page = str(r.page).trim();
  if (!isWikiPage(page)) return { failed: 'a page that is not in the wiki' };
  const before = str(r.before);
  const after = str(r.after);
  const why = str(r.why).replace(/\s+/g, ' ').trim();
  if (after.trim() === '' || after === before)
    return { failed: 'a proposal that changes nothing' };
  // A long `before` would be a page replaced as a whole: a keeper changes a passage.
  if (
    after.length > KEEPER_LIMITS.after ||
    before.length > KEEPER_LIMITS.before
  )
    return { failed: 'too long a change' };
  if (!why || why.length > KEEPER_LIMITS.why)
    return { failed: 'no short reason' };
  const now = world.page(page);
  // Shellie's project and repository pages are a person's, in the Project view: a keeper never proposes for one.
  if (isShellieTarget(page, now, before === '' ? after : null))
    return { failed: "one of Shellie's project or repository pages" };
  // A way of working tells every agent how to work: a person or Shellie writes it, never a bot from what it read.
  const then =
    before === '' ? after : (now?.replace(before, () => after) ?? null);
  if (isWayTarget(page, now, then))
    return { failed: 'the page of a way of working' };
  if (before === '') {
    if (now !== null) return { failed: 'a new page that is already there' };
  } else {
    if (now === null) return { failed: 'a page that is not there' };
    const n = occurrences(now, before);
    if (n === 0) return { failed: 'text that is not in the page' };
    if (n > 1) return { failed: 'text that is in the page more than once' };
  }
  const given = Array.isArray(r.evidence) ? r.evidence : [];
  const evidence = given.flatMap((e) => {
    const ok = evidenceOf(e, world);
    return ok ? [ok] : [];
  });
  if (evidence.length === 0) return { failed: 'no evidence that is there' };
  return {
    result: 'proposal',
    page,
    section: before === '' || now === null ? null : sectionOf(now, before),
    before,
    after,
    why,
    evidence: evidence.slice(0, 5),
    dropped: given.length - evidence.length,
  };
}
