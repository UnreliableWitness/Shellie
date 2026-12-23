import { siteHost } from '../../../shared/brainWiki';
import { ConfluenceClient, ConfluenceError } from './ConfluenceClient';
import type { ConfluenceSignIn } from './SiteStore';

export type SiteAccess = {
  signIn: (siteUrl: string) => Promise<ConfluenceSignIn | null>;
  fetchImpl?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
};

/**
 * A site with the sign-in this computer keeps for it, which was asked for and works: without that, pages look deleted.
 * Throws an `unauthorized` ConfluenceError when there is none or it is refused.
 */
export async function openSite(
  d: SiteAccess,
  siteUrl: string,
): Promise<ConfluenceClient> {
  const signIn = await d.signIn(siteUrl);
  if (!signIn)
    throw new ConfluenceError(
      'unauthorized',
      `Connect ${siteHost(siteUrl)} first`,
    );
  const client = new ConfluenceClient(signIn, d.fetchImpl, d.wait);
  await client.check();
  return client;
}
