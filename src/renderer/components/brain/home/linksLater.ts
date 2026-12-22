/** What Home remembers on this computer about connecting pages to the parts, per brain. */
const LATER = (id: string) => `shellie.brainLinksLater.${id}`;
const SEEN = (id: string) => `shellie.brainLinksSeen.${id}`;

/** An offer comes back when this many more pages wait. */
export const MORE_PAGES = 10;

type Offer = { pages: number; repositories: number };

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered: it shows again.
  }
};

/** "Not now": the offer stays away until 10 more pages wait or a part is added. */
export const putLater = (brainId: string, offer: Offer) =>
  write(
    LATER(brainId),
    JSON.stringify({ pages: offer.pages, repositories: offer.repositories }),
  );

/** Whether "Not now" still holds for this offer. */
export function isLater(brainId: string, offer: Offer): boolean {
  const raw = read(LATER(brainId));
  if (!raw) return false;
  try {
    const at = JSON.parse(raw) as Partial<Offer>;
    if (typeof at.pages !== 'number' || typeof at.repositories !== 'number')
      return false;
    return !(
      offer.pages >= at.pages + MORE_PAGES ||
      offer.repositories > at.repositories
    );
  } catch {
    return false;
  }
}

/** The pass whose card was closed in this session, for where the storage cannot be written. */
export const closed = new Map<string, string>();

/** The pass whose card the person closed. */
export const seenPass = (brainId: string): string | null =>
  closed.get(brainId) ?? read(SEEN(brainId));
export const putSeen = (brainId: string, pass: string) => {
  // Kept in memory too: closed stays closed where the storage cannot be written.
  closed.set(brainId, pass);
  write(SEEN(brainId), pass);
};
