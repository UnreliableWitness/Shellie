/** Which wiki a brain follows, whichever kind it is: at most one of `wiki` and `confluence` is set. */
import type { Brain, ConfluenceWiki, WikiChoice } from './brain';

type Followed = Pick<Brain, 'wiki' | 'confluence'>;

export const isConfluence = (w: WikiChoice): w is ConfluenceWiki => 'kind' in w;

export const followsWiki = (b: Followed): boolean =>
  b.wiki !== null || b.confluence !== null;

/** A choice as the record keeps it: one of the two fields, the other null. */
export const wikiFields = (choice: WikiChoice | null): Followed =>
  choice && isConfluence(choice)
    ? { wiki: null, confluence: choice }
    : { wiki: choice, confluence: null };

/** A Confluence site as people write it: without `https://`. */
export const siteHost = (siteUrl: string): string => new URL(siteUrl).hostname;
/** The company's own part of it, which telemetry scrubs. */
export const siteName = (siteUrl: string): string =>
  siteHost(siteUrl).split('.')[0];

export type WikiLabel = {
  source: 'Azure DevOps wiki' | 'Confluence';
  name: string;
  /** The page it starts at; null: all of it. */
  start: string | null;
};

/** The followed wiki in words, for every screen that names it; null when the brain follows none. */
export function wikiLabel(b: Followed): WikiLabel | null {
  if (b.confluence)
    return {
      source: 'Confluence',
      name: b.confluence.spaceName,
      start: b.confluence.rootTitle,
    };
  if (b.wiki)
    return {
      source: 'Azure DevOps wiki',
      name: b.wiki.wikiName,
      start: b.wiki.rootPath === '/' ? null : b.wiki.rootPath,
    };
  return null;
}
