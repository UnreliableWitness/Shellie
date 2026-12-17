/** How long the project's team members are taken as read: a session's worth, read again after an hour. */
export const MEMBERS_FRESH_MS = 60 * 60_000;

/**
 * The team members of each project, read from Azure DevOps at most once an hour and shared by the bots' looks and
 * the try list. A read that fails is not kept: the next look asks again (and meanwhile acts on no pull request's
 * build). Two asks at once share one read.
 */
export function memberCache(
  now: () => number,
  freshMs: number = MEMBERS_FRESH_MS,
) {
  const kept = new Map<string, { at: number; ids: Set<string> }>();
  const going = new Map<string, Promise<Set<string>>>();
  return (key: string, read: () => Promise<string[]>): Promise<Set<string>> => {
    const k = kept.get(key);
    if (k && now() - k.at < freshMs) return Promise.resolve(k.ids);
    const busy = going.get(key);
    if (busy) return busy;
    const p = read()
      .then((ids) => {
        const set = new Set(ids);
        kept.set(key, { at: now(), ids: set });
        return set;
      })
      .finally(() => going.delete(key));
    going.set(key, p);
    return p;
  };
}
export type MemberCache = ReturnType<typeof memberCache>;
