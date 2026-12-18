/**
 * A path as text, for telling whether two name the same folder where there is no `node:path` (the window): separators at
 * the end do not count, and for a Windows path neither do their kind and the case, as in main's `samePath`.
 */
export const pathTextKey = (p: string): string =>
  /^([a-z]:[\\/]|\\\\)/i.test(p)
    ? p.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase()
    : p.replace(/\/+$/, '');
