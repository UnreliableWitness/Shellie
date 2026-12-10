import type { BrainFinding } from '../../../shared/brain';

/** `wiki/component-order.md` as people say it: `component-order`. A source keeps its folder out too. */
export const pageName = (p: string) =>
  p.replace(/^(wiki|sources)\//, '').replace(/\.md$/, '');

/** "1 small thing", "21 small things". */
export const tidyCount = (n: number) =>
  `${n} small ${n === 1 ? 'thing' : 'things'}`;

/** "a", "a or b", "a, b or c". */
const orList = (items: string[]) =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`;

const question = (conflict: unknown): string | null => {
  const q = (conflict as { question?: unknown } | undefined)?.question;
  return typeof q === 'string' && q.trim() ? q.trim() : null;
};

function header(name: string, detail: string): string {
  if (detail === 'no frontmatter') return `${name} has no title or summary`;
  const missing = /^missing (.+)$/.exec(detail);
  if (missing) return `${name} has no ${orList(missing[1].split(', '))}`;
  const confidence = /^confidence is not .+?: (.*)$/.exec(detail);
  if (confidence)
    return `${name} says how sure it is in a way Shellie cannot read (${confidence[1]})`;
  const date = /^(?:verified|last_updated) is not a date .+?: (.*)$/.exec(
    detail,
  );
  if (date) return `${name} has a date Shellie cannot read (${date[1]})`;
  return `${name} has a header Shellie cannot read`;
}

/**
 * A finding as one plain sentence: what is wrong with which page, in words for someone who never saw the brain's
 * files. The check's own words (`detail`) are for the agent.
 */
export function findingSentence(f: BrainFinding): string {
  const name = pageName(f.page);
  switch (f.kind) {
    case 'frontmatter':
      return header(name, f.detail);
    case 'broken-link': {
      const gone = /^(.*) does not exist$/.exec(f.detail);
      if (gone)
        return `${name} links to a page that does not exist (${gone[1]})`;
      const outside = /^(.*) points outside the brain$/.exec(f.detail);
      if (outside)
        return `${name} links to something outside the brain (${outside[1]})`;
      return `${name} has a link that leads nowhere`;
    }
    case 'map':
      // The check's words already read as the end of a sentence about the component.
      return `${name} ${f.detail}`;
    case 'stale':
      return `${name} is older than a source it rests on`;
    case 'uncaptured':
      return `${name} has not been read yet`;
    case 'contradiction':
    case 'scope-change':
      return question(f.conflict) ?? `${name}: ${f.detail}`;
    default:
      return `${name}: ${f.detail}`;
  }
}
