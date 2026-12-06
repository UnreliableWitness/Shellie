import type { BotBlocks } from '../../../shared/bots';
import {
  CUSTOM_LIMITS,
  type CustomPoint,
  type CustomReport,
} from '../../../shared/botCustom';
import type { ReportWorld } from '../report';

const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
const text = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

/** Whether an object a model said is a custom bot's report (and not some other JSON it happened to print). */
export const isCustomReport = (r: Record<string, unknown>): boolean =>
  r.nothing === true || 'comment' in r || 'tags' in r;

/**
 * Checks what a custom bot's agent handed back, part by part: a point must be something the run could read, a tag
 * one of the bot's own, and a part the bot may not write is left out whatever the model made of it.
 */
export function checkCustomReport(
  raw: unknown,
  world: ReportWorld & { blocks: Pick<BotBlocks, 'writes' | 'tags'> },
): CustomReport | { failed: string } {
  const r = obj(raw);
  if (!r) return { failed: 'no report' };
  if (r.nothing === true) return { nothing: true };
  const writes = world.blocks.writes;
  const comment = writes.includes('comment') ? text(r.comment) : null;
  if (writes.includes('comment') && !comment) return { failed: 'no comment' };

  let dropped = 0;
  const points: CustomPoint[] = [];
  const seen = new Set<string>();
  // Points belong to a comment; a bot that writes none has nowhere to put them.
  for (const x of comment && Array.isArray(r.points) ? r.points : []) {
    const p = obj(x);
    const says = p ? text(p.says) : null;
    let point: CustomPoint | null = null;
    let key = '';
    if (p && says) {
      const page = text(p.page);
      const repo = text(p.repo);
      const file = text(p.file);
      if (page) {
        if (world.hasPage(page)) point = { page, says };
        key = `page:${page}`;
      } else if (repo && file) {
        if (world.fileLines(repo, file) !== null) point = { repo, file, says };
        key = `file:${repo}/${file}`;
      } else if (typeof p.item === 'number' && Number.isInteger(p.item)) {
        if (p.item !== world.itemId && world.hasItem(p.item))
          point = { item: p.item, says };
        key = `item:${p.item}`;
      }
    }
    if (point && !seen.has(key) && points.length < CUSTOM_LIMITS.points) {
      seen.add(key);
      points.push(point);
    } else dropped += 1;
  }

  const tags: string[] = [];
  if (writes.includes('tags'))
    for (const x of Array.isArray(r.tags) ? r.tags : []) {
      const tag = typeof x === 'string' ? x.trim().toLowerCase() : '';
      if (
        world.blocks.tags.includes(tag) &&
        !tags.includes(tag) &&
        tags.length < CUSTOM_LIMITS.tags
      )
        tags.push(tag);
      else dropped += 1;
    }
  return { nothing: false, comment, points, tags, dropped };
}
