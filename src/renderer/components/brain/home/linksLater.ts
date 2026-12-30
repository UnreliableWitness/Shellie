import { asRecord } from '../../../../shared/guards';
import { readJson, readText, writeStored } from '../../../localStorage';

/** What Home remembers on this computer about connecting pages to the parts, per brain. */
const LATER = (id: string) => `shellie.brainLinksLater.${id}`;
const SEEN = (id: string) => `shellie.brainLinksSeen.${id}`;

/** An offer comes back when this many more pages wait. */
const MORE_PAGES = 10;

type Offer = { pages: number; repositories: number };

/** "Not now": the offer stays away until 10 more pages wait or a part is added. */
export const putLater = (brainId: string, offer: Offer) =>
  writeStored(
    LATER(brainId),
    JSON.stringify({ pages: offer.pages, repositories: offer.repositories }),
  );

/** Whether "Not now" still holds for this offer. */
export function isLater(brainId: string, offer: Offer): boolean {
  const at = asRecord(readJson(LATER(brainId)));
  if (typeof at?.pages !== 'number' || typeof at.repositories !== 'number')
    return false;
  return !(
    offer.pages >= at.pages + MORE_PAGES || offer.repositories > at.repositories
  );
}

/** The pass whose card was closed in this session, for where the storage cannot be written. */
export const closed = new Map<string, string>();

/** The pass whose card the person closed. */
export const seenPass = (brainId: string): string | null =>
  closed.get(brainId) ?? readText(SEEN(brainId));
export const putSeen = (brainId: string, pass: string) => {
  // Kept in memory too: closed stays closed where the storage cannot be written.
  closed.set(brainId, pass);
  writeStored(SEEN(brainId), pass);
};
