/**
 * The part chosen when the Project screen opens: the one asked for (Home's "See how it fits in", Settings'
 * repository) when it is there, else the first in the map's order with a flag, else the first. Null with no parts.
 */
export function firstChoice(
  order: readonly string[],
  flagged: ReadonlySet<string>,
  asked?: string,
): string | null {
  if (asked && order.includes(asked)) return asked;
  return order.find((p) => flagged.has(p)) ?? order[0] ?? null;
}

/**
 * The chosen part after the parts changed: kept while it exists; when it went, the next one of the list it stood in
 * that is still there, else the one before it, else the first left.
 */
export function keptChoice(
  chosen: string | null,
  before: readonly string[],
  now: readonly string[],
): string | null {
  if (chosen && now.includes(chosen)) return chosen;
  const there = new Set(now);
  const at = chosen ? before.indexOf(chosen) : -1;
  if (at >= 0) {
    const next = before.slice(at + 1).find((p) => there.has(p));
    if (next) return next;
    const back = before
      .slice(0, at)
      .reverse()
      .find((p) => there.has(p));
    if (back) return back;
  }
  return now[0] ?? null;
}
