import { isMap, isSeq, parseDocument, YAMLMap, YAMLSeq } from 'yaml';
import { componentId } from '../../../shared/systemMap';
import type { KeeperSend } from '../../../shared/botKeeper';

const HEADER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/;
const same = (a: unknown, b: string) =>
  typeof a === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The page with these flows added to the system map lines in its header (`flows`), everything else as it was: the
 * other header lines keep their order and comments, the body is not touched. A flow the page already has (same
 * part, same words) is not written twice. `unreadable` when the header is there but is not something to add to.
 */
export function addSends(
  page: string,
  sends: readonly KeeperSend[],
): { text: string } | 'unreadable' {
  const m = HEADER.exec(page);
  const doc = parseDocument(m ? m[1] : '');
  if (doc.errors.length) return 'unreadable';
  if (doc.contents === null)
    doc.contents = new YAMLMap() as unknown as typeof doc.contents;
  if (!isMap(doc.contents)) return 'unreadable';
  let flows = doc.get('flows');
  if (flows === undefined || flows === null) {
    flows = new YAMLSeq();
    doc.set('flows', flows);
  }
  if (!isSeq(flows)) return 'unreadable';
  for (const s of sends) {
    const has = flows.items.some(
      (f) =>
        isMap(f) &&
        typeof f.get('to') === 'string' &&
        componentId(f.get('to') as string) === s.to &&
        same(f.get('what'), s.what),
    );
    if (has) continue;
    flows.add(
      doc.createNode({
        to: s.to,
        what: s.what,
        ...(s.how ? { how: s.how } : {}),
      }),
    );
  }
  const header = `---\n${doc.toString({ lineWidth: 0 }).trimEnd()}\n---\n`;
  return { text: header + (m ? page.slice(m[0].length) : page) };
}
