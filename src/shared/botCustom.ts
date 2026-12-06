import { plain } from './botComment';

/**
 * What a bot made of blocks hands back, and the comment Shellie writes from it. As with Triage's, the model's words
 * go in as plain text only: no link, mention, picture or markup of its making reaches Azure DevOps in a
 * colleague's name, whatever a work item's text talked it into.
 */
export const CUSTOM_LIMITS = {
  comment: 1500,
  line: 240,
  points: 5,
  tags: 3,
} as const;

/** One thing the bot rests what it says on: a brain page, a file in a repo, or another work item. */
export type CustomPoint =
  | { page: string; says: string }
  | { repo: string; file: string; says: string }
  | { item: number; says: string };

/** A report that was checked: every point is something the run could read, every tag one of the bot's own. */
export type CustomReport =
  | { nothing: true }
  | {
      nothing: false;
      /** Null when the bot writes no comment. */
      comment: string | null;
      points: CustomPoint[];
      tags: string[];
      /** How many points and tags were left out. */
      dropped: number;
    };

/** What a custom bot's run came to, as the run keeps it. */
export type CustomResult = {
  nothing: boolean;
  /** The tags of its own the bot set, or would set. */
  tags: string[];
};

const said = (name: string) => plain(name, 80);

/** The last line of every comment of a custom bot: whose bot it is, and whose computer ran it. */
export const customSignature = (name: string, person: string): string =>
  `${said(name)}, by Shellie · ran on ${said(person)}’s computer`;

const code = (name: string): string | null =>
  /^[\w./ -]+$/.test(name) && !name.includes('//') ? `\`${name}\`` : null;

/** The model's text as inert paragraphs, cut at the comment's length. */
function paragraphs(text: string): string {
  let left: number = CUSTOM_LIMITS.comment;
  const out: string[] = [];
  for (const p of text.split(/\n\s*\n/)) {
    if (left <= 0) break;
    const line = plain(p, left);
    if (line === '') continue;
    out.push(line);
    left -= line.length;
  }
  return out.join('\n\n');
}

export function renderCustomComment(
  r: { comment: string; points: CustomPoint[]; tags: string[] },
  o: {
    name: string;
    person: string;
    workItemUrl: (id: number) => string;
    pageTitle: (page: string) => string;
  },
): string {
  const says = (s: string) => plain(s, CUSTOM_LIMITS.line);
  const points = r.points.map((p) =>
    'page' in p
      ? `- ${says(p.says)} (${plain(o.pageTitle(p.page), 80)})`
      : 'file' in p
        ? `- ${code(`${p.repo}/${p.file}`) ?? 'a file'}: ${says(p.says)}`
        : `- [#${p.item}](${o.workItemUrl(p.item)}): ${says(p.says)}`,
  );
  return [
    paragraphs(r.comment),
    ...(points.length > 0 ? [`**Rests on:**\n${points.join('\n')}`] : []),
    // Also how a computer that finds this comment without its tags knows which to finish.
    ...(r.tags.length > 0
      ? [`**Tagged:** ${r.tags.map((t) => `\`${t}\``).join(', ')}`]
      : []),
    customSignature(o.name, o.person),
  ].join('\n\n');
}

/** A line as it reads, whether Azure DevOps hands the comment back as markdown or as HTML. */
const bare = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/[\\*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const linesOf = (comment: string): string[] =>
  comment
    .replace(/<[^>]*>/g, '\n')
    .split(/\r?\n/)
    .map(bare)
    .filter((l) => l.length > 0);

/** Whether a comment is one this bot left: it ends with the bot's signature, whoever's computer ran it. */
export function isCustomComment(comment: string, name: string): boolean {
  return (
    linesOf(comment)
      .at(-1)
      ?.startsWith(`${bare(said(name))}, by Shellie · ran on `) ?? false
  );
}

/** The tags a bot's own comment says it set, of the ones the bot may set. */
export function tagsOfCustomComment(
  comment: string,
  allowed: readonly string[],
): string[] {
  const lines = linesOf(comment).slice(0, -1);
  const at = lines.findLastIndex((l) => l.startsWith('Tagged:'));
  if (at < 0) return [];
  const named = lines
    .slice(at)
    .join(' ')
    .slice('Tagged:'.length)
    .toLowerCase()
    .split(/[^a-z0-9-]+/);
  return allowed.filter((t) => named.includes(t));
}
