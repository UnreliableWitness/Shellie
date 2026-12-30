/**
 * The rules of the repositories a piece of work touched, as a `ways` job is shown them, so that it can say which way a
 * rule there says already, or says the opposite of. Those closest to the work, up to `RULES_MAX`: every job pays for
 * every word.
 */
import { createHash } from 'node:crypto';
import { oneLine } from '../../../shared/text';
import { withoutHidden } from '../../../shared/ways';
import { rankPages, rankWords } from '../rank';
import type { RuleFile } from './ruleFiles';

/** The rules of one repository. */
export type RepoRules = { repoId: string; repo: string; rules: RuleFile[] };
/** A rule as an answer is checked against it: the words the agent was shown. */
export type ShownRule = {
  repoId: string;
  repo: string;
  file: string;
  text: string;
};
/** What goes into the prompt; nothing when there are no rules. */
type RulesText = {
  rules?: { id: string; repo: string; file: string; text: string }[];
};

/** So many characters the rules may take. */
export const RULES_MAX = 16_000;
/** A longer file is shown by its sections, or it would never fit. */
const SECTIONS_FROM = 4_000;

/** A rule's text by what tells it from another, whatever its lines. */
export const ruleHash = (text: string): string =>
  createHash('sha256').update(oneLine(text)).digest('hex');

/** The text a reader sees, line by line. */
const seen = (text: string): string =>
  text
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/\r?\n/)
    .map((l) => withoutHidden(l).trimEnd())
    .join('\n')
    .trim();

/** The sections of a Markdown text, each from its heading; a `#` in a block of code is none. */
function sectionsOf(text: string): string[] {
  const parts: string[][] = [[]];
  let code = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) code = !code;
    if (!code && /^#{1,3} /.test(line)) parts.push([]);
    parts[parts.length - 1].push(line);
  }
  return parts.map((p) => p.join('\n').trim()).filter(Boolean);
}

export function shownRules(
  repos: readonly RepoRules[],
  texts: string[],
  mask: (s: string) => string,
): { text: RulesText; byId: Map<string, ShownRule> } {
  const all = repos.flatMap(({ repoId, repo, rules }) =>
    rules.flatMap(({ file, text }) => {
      const words = seen(mask(text));
      const parts =
        words.length > SECTIONS_FROM ? sectionsOf(words) : words ? [words] : [];
      return parts.map((part): ShownRule => ({
        repoId,
        repo,
        file,
        text: part,
      }));
    }),
  );
  const rules = all.map((r, i) => ({ ...r, id: `R${i + 1}` }));
  const shownOf = ({ id, repo, file, text }: (typeof rules)[number]) => ({
    id,
    repo,
    file,
    text,
  });
  const close = rankPages(
    rules.map((r) => ({
      path: r.id,
      title: `${r.file} ${/^#+ (.*)/.exec(r.text)?.[1] ?? ''}`,
      summary: '',
      // A rule is short: each of its words counts as the terms a page is found by.
      headings: [r.text],
    })),
    rankWords(texts),
    rules.length,
  );
  const place = new Map(close.map((id, i) => [id, i]));
  let left = RULES_MAX - 2;
  const fits = new Set<string>();
  for (const r of [...rules].sort(
    (a, b) =>
      (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity) || 0,
  )) {
    const size = JSON.stringify(shownOf(r)).length + 1;
    if (size > left) continue;
    left -= size;
    fits.add(r.id);
  }
  const shown = rules.filter((r) => fits.has(r.id));
  return {
    text: shown.length ? { rules: shown.map(shownOf) } : {},
    byId: new Map(shown.map(({ id, ...r }) => [id, r])),
  };
}
