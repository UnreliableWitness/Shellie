/** Masks a line as the values were before they were written as JSON: a quote or a line break in one is escaped there. */
export function maskLine(line: string, mask: (text: string) => string): string {
  const deep = (v: unknown): unknown =>
    typeof v === 'string'
      ? mask(v)
      : Array.isArray(v)
        ? v.map(deep)
        : v !== null && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)]))
          : v;
  let read: unknown;
  try {
    read = JSON.parse(line);
  } catch {
    return mask(line);
  }
  return mask(JSON.stringify(deep(read)));
}
