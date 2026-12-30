/** Links inside a document: what kind one is, and what a relative one points at. */

export const isWeb = (href: string) => /^https?:\/\//i.test(href);
export const hasScheme = (href: string) => /^[a-z][a-z0-9+.-]*:/i.test(href);

/** `text` without its percent-encoding; as it is when that is broken. */
export function decodeAnchor(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * A link in a document, resolved against that document's folder to a worktree-relative "/" path; null when it
 * leaves the worktree. A document outside the worktrees has an absolute path ("/x/a.md", "C:/x/a.md"): its links
 * resolve to absolute paths and may not climb above the drive or filesystem root.
 */
export function resolveRelative(fromDoc: string, href: string): string | null {
  const bare = href.split('#')[0].split('?')[0];
  const decoded = decodeAnchor(bare);
  const root = /^[A-Za-z]:\//.test(fromDoc)
    ? fromDoc.slice(0, 3)
    : fromDoc.startsWith('/')
      ? '/'
      : '';
  const parts = decoded.startsWith('/')
    ? []
    : fromDoc.slice(root.length).split('/').slice(0, -1);
  for (const seg of decoded.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.length ? root + parts.join('/') : null;
}
