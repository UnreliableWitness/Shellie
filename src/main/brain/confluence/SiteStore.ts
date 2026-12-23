import { z } from 'zod';
import type { TokenCrypto } from '../../services/ConnectionStore';
import { JsonFileStore } from '../../usage/JsonFileStore';

export type ConfluenceSignIn = {
  siteUrl: string;
  email: string;
  token: string;
  /** Where the API is reached: the site itself, or Atlassian's gateway for a token with scopes. */
  apiBase: string;
};

/**
 * `https://<site>.atlassian.net`, from anything a person is likely to paste. Nothing else is accepted: a typed token
 * is sent to this address.
 */
export function normalizeSiteUrl(input: string): string {
  const refuse = () =>
    new Error('Enter the site address, e.g. https://<site>.atlassian.net');
  let text = input.trim();
  if (text && !/^[a-z]+:\/\//i.test(text)) text = `https://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw refuse();
  }
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    !/^[a-z0-9-]+\.atlassian\.net$/.test(url.hostname)
  )
    throw refuse();
  return `https://${url.hostname}`;
}

const FileSchema = z.object({
  version: z.literal(1),
  sites: z.array(
    z.object({
      siteUrl: z.string(),
      email: z.string(),
      apiBase: z.string(),
      tokenCiphertext: z.string(),
      /** When the sign-in was given. */
      at: z.string(),
    }),
  ),
});
type SitesFile = z.infer<typeof FileSchema>;

/** This computer's sign-ins to Confluence, one per site, with the token encrypted (safeStorage via TokenCrypto). */
export class SiteStore {
  private readonly store: JsonFileStore<SitesFile>;

  constructor(
    file: string,
    private readonly crypto: TokenCrypto,
  ) {
    this.store = new JsonFileStore(file, FileSchema, () => ({
      version: 1,
      sites: [],
    }));
  }

  load(): Promise<{ recovered: boolean; backup?: string }> {
    return this.store.load();
  }

  /** The connected sites, without tokens. */
  list(): { siteUrl: string; email: string }[] {
    return this.store.value.sites.map(({ siteUrl, email }) => ({
      siteUrl,
      email,
    }));
  }

  /** When the sign-in to a site was given; null: there is none. */
  signedInAt(siteUrl: string): string | null {
    return (
      this.store.value.sites.find((x) => x.siteUrl === siteUrl)?.at ?? null
    );
  }

  /** The sign-in with its token; null when there is none or the token cannot be read. */
  async get(siteUrl: string): Promise<ConfluenceSignIn | null> {
    const s = this.store.value.sites.find((x) => x.siteUrl === siteUrl);
    if (!s) return null;
    const token = await this.crypto
      .decrypt(Buffer.from(s.tokenCiphertext, 'base64'))
      .catch(() => null);
    if (token === null) return null;
    return { siteUrl, email: s.email, token, apiBase: s.apiBase };
  }

  async set(s: ConfluenceSignIn): Promise<void> {
    if (!(await this.crypto.available()))
      throw new Error(
        'Encryption is not available on this machine; the token was not saved',
      );
    const tokenCiphertext = (await this.crypto.encrypt(s.token)).toString(
      'base64',
    );
    await this.store.update((f) => {
      f.sites = [
        ...f.sites.filter((x) => x.siteUrl !== s.siteUrl),
        {
          siteUrl: s.siteUrl,
          email: s.email,
          apiBase: s.apiBase,
          tokenCiphertext,
          at: new Date().toISOString(),
        },
      ];
    });
  }

  async remove(siteUrl: string): Promise<void> {
    await this.store.update((f) => {
      f.sites = f.sites.filter((x) => x.siteUrl !== siteUrl);
    });
  }
}
