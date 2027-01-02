import { randomUUID } from 'node:crypto';
import {
  ConnectionsFileSchema,
  StartSettingsSchema,
  type Connection,
  type ConnectionPatch,
  type ConnectionInput,
  type ConnectionStatus,
  type ConnectionsFile,
  type GithubConnection,
} from '../../shared/types';
import { sameGithubProject, type TrackerProvider } from '../../shared/trackers';
import { JsonFileStore } from '../usage/JsonFileStore';

/** Encrypts tokens at rest. safeCrypto adapts Electron safeStorage; tests pass a fake. */
export interface TokenCrypto {
  available(): Promise<boolean>;
  encrypt(plain: string): Promise<Buffer>;
  decrypt(cipher: Buffer): Promise<string>;
}

export class TokenUnavailableError extends Error {
  /** Why the cause failed (its type and message, for telemetry); never the token or its ciphertext. */
  readonly reason?: string;

  constructor(message: string, opts?: { cause?: unknown }) {
    super(message, opts);
    this.name = 'TokenUnavailableError';
    if (opts?.cause !== undefined) {
      const c = opts.cause;
      this.reason =
        c instanceof Error ? `${c.name}: ${c.message}`.slice(0, 200) : typeof c;
    }
  }
}

/** `https://dev.azure.com/<org>` or `https://<org>.visualstudio.com`, from anything a user is likely to paste. */
export function normalizeOrganizationUrl(
  input: string,
  opts: { allowLoopbackHttp?: boolean } = {},
): string {
  let text = input.trim();
  if (text.length === 0)
    throw new Error(
      'Enter the organization URL, e.g. https://dev.azure.com/<organization>',
    );
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`"${input.trim()}" is not a valid URL`);
  }
  const host = url.hostname.toLowerCase();
  if (host === 'dev.azure.com') {
    const org = url.pathname.split('/').filter(Boolean)[0];
    if (!org)
      throw new Error(
        'The URL needs the organization: https://dev.azure.com/<organization>',
      );
    return `https://dev.azure.com/${org}`;
  }
  if (host.endsWith('.visualstudio.com') && host.split('.').length === 3) {
    return `https://${host}`;
  }
  if (
    opts.allowLoopbackHttp &&
    url.protocol === 'http:' &&
    (host === '127.0.0.1' || host === 'localhost')
  ) {
    const org = url.pathname.split('/').filter(Boolean)[0];
    if (org) return `http://${url.host}/${org}`;
  }
  throw new Error('Use a dev.azure.com or visualstudio.com organization URL');
}

/** `https://github.com/<owner>`, from anything a user is likely to paste; the owner keeps the spelling given. */
function normalizeGithubAddress(input: string): string {
  let text = input.trim();
  if (text.length === 0)
    throw new Error(
      'Enter the GitHub address, e.g. https://github.com/<owner>',
    );
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`"${input.trim()}" is not a valid address`);
  }
  if (url.hostname.toLowerCase() !== 'github.com')
    throw new Error(
      'Use a github.com address, e.g. https://github.com/<owner>',
    );
  const owner = url.pathname.split('/').filter(Boolean)[0];
  if (!owner)
    throw new Error('The address needs the owner: https://github.com/<owner>');
  return `https://github.com/${owner}`;
}

export function organizationSlug(organizationUrl: string): string {
  const url = new URL(organizationUrl);
  if (
    url.hostname === 'dev.azure.com' ||
    url.hostname === 'github.com' ||
    url.hostname === '127.0.0.1' ||
    url.hostname === 'localhost'
  )
    return url.pathname.split('/').filter(Boolean)[0] ?? organizationUrl;
  return url.hostname.split('.')[0];
}

type Stored = ConnectionsFile['connections'][number];

const empty = (): ConnectionsFile => ({ version: 1, connections: [] });

/** Connections to Azure DevOps organizations, tokens encrypted at rest. Same atomic-write store as TaskStore. */
export class ConnectionStore {
  private readonly store: JsonFileStore<ConnectionsFile>;
  /** Ids whose stored organization URL no longer passes validation; never used for requests. */
  private readonly invalidUrls = new Set<string>();
  /** Ids whose token failed to decrypt this session; not tried again until the token is saved again. */
  private readonly undecryptable = new Map<string, TokenUnavailableError>();

  constructor(
    filePath: string,
    private readonly crypto: TokenCrypto,
    private readonly opts: { allowLoopbackHttp?: boolean } = {},
  ) {
    this.store = new JsonFileStore(filePath, ConnectionsFileSchema, empty);
  }

  private get current(): ConnectionsFile {
    return this.store.value;
  }

  normalizeUrl(input: string, provider?: TrackerProvider): string {
    return provider === 'github'
      ? normalizeGithubAddress(input)
      : normalizeOrganizationUrl(input, this.opts);
  }

  /** Everything save() rejects up front, so callers can fail before any network call. */
  async assertCanSave(input: ConnectionInput): Promise<void> {
    const github = input.provider === 'github';
    this.normalizeUrl(input.organizationUrl, input.provider);
    if (github) {
      if (!input.github) throw new Error('Choose the GitHub owner');
      const next = this.githubOf(input)!;
      const same = (c: Stored | undefined) =>
        !!c?.github && sameGithubProject(c.github, next);
      const others = this.current.connections.filter((c) => c.id !== input.id);
      // One that stays what it was may be saved, also next to one that looks the same (an older Shellie left them so).
      if (!same(this.existing(input.id)) && others.some(same))
        throw new Error('This project is already connected.');
    } else if (input.project.trim().length === 0)
      throw new Error('Enter the project name');
    if (input.pat.trim().length === 0)
      throw new Error('Enter a personal access token');
    if (!(await this.crypto.available()))
      throw new TokenUnavailableError(
        'Token encryption is not available on this machine; the connection was not saved',
      );
  }

  async load(): Promise<{ recovered: boolean; backup?: string }> {
    const result = await this.store.load();
    if (result.recovered) return result;
    this.invalidUrls.clear();
    this.undecryptable.clear();
    for (const c of this.current.connections) {
      try {
        c.organizationUrl = this.normalizeUrl(c.organizationUrl, c.provider);
      } catch {
        this.invalidUrls.add(c.id);
        c.status = 'unauthorized';
      }
    }
    return { recovered: false };
  }

  list(): Connection[] {
    return this.current.connections.map(strip);
  }

  get(id: string): Connection {
    return strip(this.stored(id));
  }

  /** A connection by id; null for no id or one that is gone (a repo's project may have been removed). */
  find(id: string | null): Connection | null {
    const c = id ? this.current.connections.find((x) => x.id === id) : null;
    return c ? strip(c) : null;
  }

  async save(input: ConnectionInput): Promise<Connection> {
    await this.assertCanSave(input);
    const github = this.githubOf(input);
    const existing = this.existing(input.id);
    const organizationUrl = github
      ? `https://github.com/${github.owner}`
      : this.normalizeUrl(input.organizationUrl, input.provider);
    const project = github
      ? github.repository
        ? existing?.project || input.project.trim() || github.repository
        : (github.board?.title ?? github.owner)
      : input.project.trim();
    const pat = input.pat.trim();
    const tokenCiphertext = (await this.crypto.encrypt(pat)).toString('base64');
    const record: Stored = {
      id: existing?.id ?? input.id ?? randomUUID(),
      name:
        (
          input.name ??
          existing?.name ??
          organizationSlug(organizationUrl)
        ).trim() || organizationSlug(organizationUrl),
      organizationUrl,
      project,
      user: null,
      status: 'unknown',
      checkedAt: null,
      userUniqueName: null,
      provider: input.provider ?? existing?.provider ?? 'azure-devops',
      workItemOnStart: StartSettingsSchema.parse(
        input.workItemOnStart ?? existing?.workItemOnStart ?? {},
      ),
      ...(existing?.defaultRepoId && { defaultRepoId: existing.defaultRepoId }),
      ...(github && { github }),
      ...(existing?.invoiceLanguage && {
        invoiceLanguage: existing.invoiceLanguage,
      }),
      tokenCiphertext,
    };
    await this.update((f) => {
      const i = f.connections.findIndex((c) => c.id === record.id);
      if (i >= 0) f.connections[i] = record;
      else f.connections.push(record);
    });
    this.invalidUrls.delete(record.id);
    this.undecryptable.delete(record.id);
    return strip(record);
  }

  /** Changes only the given fields; the token, status and user stay as they were. */
  async patch(id: string, patch: ConnectionPatch): Promise<Connection> {
    const workItemOnStart =
      patch.workItemOnStart === undefined
        ? undefined
        : StartSettingsSchema.parse(patch.workItemOnStart);
    await this.update((f) => {
      const c = f.connections.find((x) => x.id === id);
      if (!c) throw new Error(`Unknown connection ${id}`);
      if (workItemOnStart) c.workItemOnStart = workItemOnStart;
      if (patch.invoiceLanguage !== undefined)
        c.invoiceLanguage = patch.invoiceLanguage;
      if (patch.defaultRepoId === null) delete c.defaultRepoId;
      else if (patch.defaultRepoId !== undefined)
        c.defaultRepoId = patch.defaultRepoId;
    });
    return this.get(id);
  }

  /** Names a project made from a repository; any other project's name is its tracker's. */
  async rename(id: string, project: string): Promise<Connection> {
    const name = project.trim();
    if (!name || !this.stored(id).github?.repository)
      throw new Error("This project's name cannot be changed");
    await this.update((f) => {
      const c = f.connections.find((x) => x.id === id);
      if (c) c.project = name;
    });
    return this.get(id);
  }

  async remove(id: string): Promise<void> {
    this.stored(id);
    await this.update((f) => {
      f.connections = f.connections.filter((c) => c.id !== id);
    });
    this.invalidUrls.delete(id);
    this.undecryptable.delete(id);
  }

  async setStatus(
    id: string,
    status: ConnectionStatus,
    user?: string | null,
    uniqueName?: string | null,
  ): Promise<Connection> {
    await this.update((f) => {
      const c = f.connections.find((x) => x.id === id);
      if (!c) throw new Error(`Unknown connection ${id}`);
      c.status = status;
      c.checkedAt = new Date().toISOString();
      if (user !== undefined) c.user = user;
      if (uniqueName !== undefined) c.userUniqueName = uniqueName;
    });
    return this.get(id);
  }

  async token(id: string): Promise<string> {
    const c = this.stored(id);
    if (this.invalidUrls.has(id))
      throw new TokenUnavailableError(
        'This connection has an invalid organization URL; remove it and add it again',
      );
    const failed = this.undecryptable.get(id);
    if (failed) throw failed;
    try {
      return await this.crypto.decrypt(
        Buffer.from(c.tokenCiphertext, 'base64'),
      );
    } catch (e) {
      const err = new TokenUnavailableError(
        'Stored token could not be decrypted; enter it again',
        { cause: e },
      );
      this.undecryptable.set(id, err);
      throw err;
    }
  }

  private existing(id: string | undefined): Stored | undefined {
    return id ? this.current.connections.find((c) => c.id === id) : undefined;
  }

  /** The GitHub part to save: a project keeps the repository it was made from. */
  private githubOf(input: ConnectionInput): GithubConnection | undefined {
    if (input.provider !== 'github' || !input.github) return undefined;
    const was = this.existing(input.id)?.github;
    const repository = input.github.repository ?? was?.repository;
    const startsWith = input.github.startsWith ?? was?.startsWith;
    return {
      ...input.github,
      ...(repository && { repository }),
      ...(startsWith && { startsWith }),
    };
  }

  private stored(id: string): Stored {
    const c = this.current.connections.find((x) => x.id === id);
    if (!c) throw new Error(`Unknown connection ${id}`);
    return c;
  }

  private async update(mutate: (f: ConnectionsFile) => void): Promise<void> {
    await this.store.update((f) => {
      mutate(f);
    });
  }
}

function strip(c: Stored): Connection {
  return {
    id: c.id,
    name: c.name,
    organizationUrl: c.organizationUrl,
    project: c.project,
    user: c.user,
    status: c.status,
    checkedAt: c.checkedAt,
    userUniqueName: c.userUniqueName,
    provider: c.provider,
    workItemOnStart: c.workItemOnStart,
    ...(c.defaultRepoId && { defaultRepoId: c.defaultRepoId }),
    ...(c.github && { github: c.github }),
    ...(c.invoiceLanguage && { invoiceLanguage: c.invoiceLanguage }),
  };
}
