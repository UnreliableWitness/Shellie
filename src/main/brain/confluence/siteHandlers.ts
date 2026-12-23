/** What the screens ask of Confluence: signing in to a site, and its spaces and pages to choose from. */
import type { Handlers } from '../../../shared/ipc';
import {
  ConfluenceClient,
  connectSite,
  type Container,
} from './ConfluenceClient';
import { normalizeSiteUrl, type SiteStore } from './SiteStore';

type SiteChannels =
  | 'confluence:sites'
  | 'confluence:connect'
  | 'confluence:signOut'
  | 'confluence:spaces'
  | 'confluence:pages';

/** What to say when nobody is signed in to a site on this computer. */
export const connectFirst = (siteUrl: string): string =>
  `Connect ${new URL(siteUrl).hostname} first`;

export function createSiteHandlers(d: {
  /** Absent in tests that connect nothing. */
  sites?: SiteStore;
  fetchImpl?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
  /** Who is signed in to this site changed. */
  changed: (siteUrl: string) => void;
  /** Telemetry scrubs these from now on. */
  remember: (values: string[]) => void;
}): Pick<Handlers, SiteChannels> {
  const store = () => {
    if (!d.sites) throw new Error('Confluence is not available');
    return d.sites;
  };
  const client = async (siteUrl: string) => {
    const signIn = await store().get(siteUrl);
    if (!signIn) throw new Error(connectFirst(siteUrl));
    const asked = new ConfluenceClient(signIn, d.fetchImpl, d.wait);
    await asked.check();
    return asked;
  };
  return {
    'confluence:sites': async () => d.sites?.list() ?? [],
    'confluence:connect': async (input) => {
      const siteUrl = normalizeSiteUrl(input.siteUrl);
      const email = input.email.trim();
      const token = input.token.trim();
      if (!email || !token)
        throw new Error('Enter your email address and an API token');
      d.remember([new URL(siteUrl).hostname.split('.')[0], email]);
      await store().set(
        await connectSite({ siteUrl, email, token }, d.fetchImpl),
      );
      d.changed(siteUrl);
      return { siteUrl, email };
    },
    'confluence:signOut': async (siteUrl) => {
      await store().remove(siteUrl);
      d.changed(siteUrl);
    },
    'confluence:spaces': async (siteUrl) =>
      (await (await client(siteUrl)).spaces()).sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    'confluence:pages': async (siteUrl, spaceId) =>
      asTree(await (await client(siteUrl)).pageTitles(spaceId)),
  };
}

/** Pages in the order of the space's tree, by title within a parent; one whose parent is no listed page is at the top. */
function asTree(
  pages: Container[],
): { id: string; title: string; depth: number }[] {
  const ids = new Set(pages.map((p) => p.id));
  const under = new Map<string | null, Container[]>();
  for (const p of [...pages].sort((a, b) => a.title.localeCompare(b.title))) {
    const parent = p.parentId && ids.has(p.parentId) ? p.parentId : null;
    const siblings = under.get(parent);
    if (siblings) siblings.push(p);
    else under.set(parent, [p]);
  }
  const out: { id: string; title: string; depth: number }[] = [];
  const seen = new Set<string>();
  const add = (page: Container) => {
    const stack = [{ page, depth: 0 }];
    for (let at = stack.pop(); at; at = stack.pop()) {
      const { id, title } = at.page;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, title, depth: at.depth });
      for (const p of [...(under.get(id) ?? [])].reverse())
        stack.push({ page: p, depth: at.depth + 1 });
    }
  };
  for (const p of under.get(null) ?? []) add(p);
  // Parents that go round have no top: such pages come last.
  for (const p of pages) add(p);
  return out;
}
