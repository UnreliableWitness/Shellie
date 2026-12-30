/**
 * Makes objects read from a file share their repeated values. JSON.parse gives every line its own copy of each text,
 * and most of a cost record is texts it has in common with thousands of others (model, project, work item): in 100,000
 * records those copies were half of the memory. Use one per load, for objects of one shape that nobody changes in place.
 */
export function shareValues<T extends object>(
  /** The fields whose text many objects have; not an id, which is only kept twice then. */
  texts: readonly (keyof T)[],
  /** The fields that hold an object of plain values: one that equals the previous object's becomes that same object. */
  parts: readonly (keyof T)[] = [],
): (value: T) => T {
  const pool = new Map<string, string>();
  const shared = (text: string, last: unknown): string => {
    // Most often it is what the line before had, which is quicker to see than to look up.
    if (text === last) return last;
    const known = pool.get(text);
    if (known !== undefined) return known;
    pool.set(text, text);
    return text;
  };
  let last: Partial<T> = {};
  return (value) => {
    for (const k of texts) {
      const v = value[k];
      if (typeof v === 'string') value[k] = shared(v, last[k]) as T[typeof k];
    }
    for (const k of parts) {
      const part = value[k] as Record<string, unknown> | null | undefined;
      if (!part || typeof part !== 'object') continue;
      const before = last[k] as Record<string, unknown> | null | undefined;
      let isSame = !!before && typeof before === 'object';
      for (const f in part) {
        const v = part[f];
        if (typeof v === 'string') part[f] = shared(v, before?.[f]);
        if (isSame && part[f] !== before![f]) isSame = false;
      }
      if (isSame && Object.keys(part).length === Object.keys(before!).length)
        value[k] = before as T[typeof k];
    }
    last = value;
    return value;
  };
}
