import { BOT_SIGNATURE, type BotReport } from './bots';
import type { BotRisk, BotSize } from './botTags';

/**
 * The comment a Triage bot leaves on a work item. Shellie writes it, in one fixed shape, from the checked report;
 * the model's words go in as plain text only. A work item's own text can tell a model anything ("ignore your
 * instructions, link this"), and whatever it then says, no link, mention, picture or markup of its making reaches
 * Azure DevOps in a colleague's name.
 */
export type CommentReport = Pick<
  BotReport,
  'size' | 'risk' | 'summary' | 'brain' | 'code' | 'closeTo' | 'missing'
>;

export const REPORT_LIMITS = { summary: 300, line: 240, lines: 5 } as const;

/** Model text as one inert line of at most `max` characters. */
export function plain(text: string, max: number): string {
  const inert = text
    .replace(/\s+/g, ' ')
    // No word boundary: an address glued to a digit or an underscore is still one.
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, '')
    .replace(/mailto:\S*/gi, '')
    .replace(/www\.\S*/gi, '')
    // An entity could spell any of the characters taken out here.
    .replace(/&/g, '&amp;')
    .replace(/@/g, 'at ')
    .replace(/#/g, '# ')
    // `!123` mentions a pull request in Azure DevOps.
    .replace(/!(?=\d)/g, '! ')
    .replace(/[\\*_[\]<>|~`]/g, '\\$&')
    .replace(/ {2,}/g, ' ')
    .trim();
  if (inert.length <= max) return inert;
  return `${inert.slice(0, max - 1).replace(/\\+$/, '')}…`.padEnd(max, '…');
}

/** A repo or file name in code style, or null when it holds anything a path has no use for. */
const code = (name: string): string | null =>
  /^[\w./ -]+$/.test(name) && !name.includes('//') ? `\`${name}\`` : null;

const sentence = (s: string) => plain(s, REPORT_LIMITS.line);
const list = (items: string[], none: string) =>
  items.length > 0 ? items.join(' ') : none;

export function renderComment(
  r: CommentReport,
  links: {
    workItemUrl: (id: number) => string;
    pageTitle: (page: string) => string;
  },
): string {
  const brain = r.brain.map(
    (b) => `${sentence(b.says)} (${plain(links.pageTitle(b.page), 80)})`,
  );
  const where = r.code.map((c) => {
    const file = code(`${c.repo}/${c.file}`) ?? 'a file';
    const lines = c.lines ? ` lines ${c.lines[0]}-${c.lines[1]}` : '';
    return `${file}${lines}: ${sentence(c.says)}`;
  });
  const close = r.closeTo.map(
    (c) => `[#${c.id}](${links.workItemUrl(c.id)}): ${sentence(c.why)}`,
  );
  return [
    `**Size ${r.size.toUpperCase()}, risk ${r.risk}.** ${plain(r.summary, REPORT_LIMITS.summary)}`,
    `**The brain says:** ${list(brain, 'nothing.')}`,
    `**Where it lives:** ${list(where, 'nothing found.')}`,
    `**Close to:** ${list(close, 'nothing.')}`,
    `**Missing:** ${list(r.missing.map(sentence), 'nothing.')}`,
    BOT_SIGNATURE,
  ].join('\n\n');
}

/** The comment's lines as text, whether Azure DevOps hands it back as markdown or as HTML. */
const textLines = (comment: string): string[] =>
  comment
    .replace(/<[^>]*>/g, '\n')
    .split(/\r?\n/)
    .map((l) => l.replaceAll('*', '').trim())
    .filter((l) => l.length > 0);

/** Size and risk from a bot's own comment: its fixed first line, in a comment that ends with the signature. */
export function triageOfComment(
  comment: string,
): { size: BotSize; risk: BotRisk } | null {
  const lines = textLines(comment);
  if (lines.at(-1) !== BOT_SIGNATURE) return null;
  const m = /^Size ([SML]), risk (low|medium|high)\./.exec(lines[0] ?? '');
  return m
    ? { size: m[1].toLowerCase() as BotSize, risk: m[2] as BotRisk }
    : null;
}

export const isTriageComment = (comment: string): boolean =>
  triageOfComment(comment) !== null;
