import { nameSlug } from './files';

/** `registry.example.com/team/shop-api:1.2@sha256:…` is `shop-api`. */
export const imageName = (image: string): string =>
  image
    .split('@')[0]
    .split('/')
    .at(-1)!
    .replace(/:[^:]*$/, '');

/**
 * The repository a service may come from, by the name of its image, else its own: the same name, or else the one
 * repository whose name the service's begins with (`shop` for `shop-api`). Null when none fits or more than one does.
 * Only ever a suggestion: a person says yes.
 */
export function suggestRepository(
  o: { names: readonly string[]; images: readonly string[] },
  repositories: readonly { page: string; name: string }[],
): string | null {
  const repos = repositories.map((r) => ({ ...r, slug: nameSlug(r.name) }));
  const one = (list: typeof repos) => {
    const pages = [...new Set(list.map((r) => r.page))];
    return pages.length === 1 ? pages[0] : null;
  };
  const wanted = [...o.images.map(imageName), ...o.names].map(nameSlug);
  for (const w of wanted) {
    const same = one(repos.filter((r) => r.slug === w));
    if (same) return same;
  }
  for (const w of wanted) {
    const begins = repos.filter((r) => w.startsWith(`${r.slug}-`));
    const longest = Math.max(...begins.map((r) => r.slug.length));
    const found = one(begins.filter((r) => r.slug.length === longest));
    if (found) return found;
  }
  return null;
}
