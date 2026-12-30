/**
 * What a bot writes for others, on its way out. A bot reads the whole brain, mails and documents too, and a customer may
 * read its comments: what stands in the same words in a source that may not leave the team, and every e-mail address of
 * one, is taken out here. It stands before the tracker of every bot, so a new bot or source needs nothing of its own.
 * What a bot retells in its own words is not caught: that is what its prompt asks (`SOURCES_STAY`).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { describeSource } from '../../shared/brainSources';
import type { ItemDetails } from '../../shared/tracker';
import { sourceFiles } from '../brain/sourceList';
import type { Tracker } from '../trackers/Tracker';
import { cutOut, runsOf } from './look/keptOut';

export const SOURCES_UNREAD =
  'Shellie could not read the brain’s sources to check the text for copied parts, so nothing was posted.';
const ADDRESS = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/giu;
const addressesIn = (text: string) =>
  (text.match(ADDRESS) ?? []).map((a) => a.toLowerCase());

/** `open`: what others can read already, such as the item itself; it is asked for only when something was found. */
export type Outbound = (
  text: string,
  open?: () => Promise<string>,
) => Promise<string>;

export function createOutbound(brainDir: string | null): Outbound {
  if (brainDir === null) return async (text) => text;
  return async (text, open) => {
    const runs = new Set(runsOf(text));
    const addresses = new Set(addressesIn(text));
    if (runs.size === 0 && addresses.size === 0) return text;
    const found = new Set<string>();
    const named = new Set<string>();
    try {
      // One after the other: the sources can be large, and the app goes on in between.
      for (const { rel, source } of await sourceFiles(brainDir)) {
        if (describeSource(source).quotable) continue;
        const theirs = await fs.readFile(
          path.join(brainDir, 'sources', rel),
          'utf8',
        );
        for (const run of runsOf(theirs)) if (runs.has(run)) found.add(run);
        if (addresses.size > 0)
          for (const a of addressesIn(theirs))
            if (addresses.has(a)) named.add(a);
      }
    } catch (e) {
      console.error('[bots] the sources could not be read', e);
      throw new Error(SOURCES_UNREAD);
    }
    if (found.size === 0 && named.size === 0) return text;
    const already = await (open?.() ?? Promise.resolve('')).catch(() => '');
    for (const run of runsOf(already)) found.delete(run);
    for (const a of addressesIn(already)) named.delete(a);
    return cutOut(text, found).replace(ADDRESS, (a) =>
      named.has(a.toLowerCase()) ? '…' : a,
    );
  };
}

/** The words of an item that everyone who sees it can read. */
export const itemWords = (d: ItemDetails): string =>
  [
    d.title,
    ...d.texts.map((t) => t.text),
    ...d.comments.map((c) => c.text),
  ].join('\n\n');

/** The tracker as a bot has it: what it writes for people goes through `clean` first. */
export function guarded<T extends Pick<Tracker, 'items' | 'pulls' | 'wiki'>>(
  t: T,
  clean: Outbound,
): T {
  return {
    ...t,
    items: {
      ...t.items,
      addComment: async (key, markdown) =>
        t.items.addComment(
          key,
          await clean(markdown, async () =>
            itemWords(await t.items.details(key)),
          ),
        ),
    },
    pulls: {
      ...t.pulls,
      answer: async (place, repo, id, thread, content) =>
        t.pulls.answer(place, repo, id, thread, await clean(content)),
      addThread: async (place, repo, id, thread) =>
        t.pulls.addThread(place, repo, id, {
          ...thread,
          content: await clean(thread.content),
        }),
      createForBot: async (place, repo, input) =>
        t.pulls.createForBot(place, repo, {
          ...input,
          title: await clean(input.title),
          description: await clean(input.description),
        }),
    },
    wiki: {
      ...t.wiki,
      saveWikiPage: async (place, wikiId, page, content, o) =>
        t.wiki.saveWikiPage(
          place,
          wikiId,
          page,
          // The whole page is saved: what the team wrote on it itself stays.
          await clean(
            content,
            async () =>
              (await t.wiki.wikiPage(place, wikiId, page))?.content ?? '',
          ),
          o,
        ),
    },
  };
}
