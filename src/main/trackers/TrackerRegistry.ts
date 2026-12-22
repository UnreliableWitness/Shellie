import { AdoClient } from '../services/AdoClient';
import type { ConnectionStore } from '../services/ConnectionStore';
import { AzureDevOpsTracker } from './AzureDevOpsTracker';
import { GitHubClient } from './github/GitHubClient';
import type { GitHubScope } from './github/items';
import type { WikiClones } from './github/wiki';
import { GitHubTracker } from './GitHubTracker';
import { TrackerError } from './TrackerError';
import type { Tracker } from './Tracker';

/** One client and one Tracker per connection id, created lazily; drop them when the connection changes. */
export class TrackerRegistry {
  private readonly clients = new Map<string, AdoClient>();
  private readonly githubs = new Map<
    string,
    { client: GitHubClient; scope: GitHubScope }
  >();
  private readonly trackers = new Map<string, Tracker>();

  constructor(
    private readonly connections: ConnectionStore,
    private readonly fetchImpl: typeof fetch = fetch,
    /** Names of the repositories added to Shellie for a connection. */
    private readonly reposOf: (connectionId: string) => Promise<string[]>,
    /** Where the clones of GitHub wikis are kept, and the git that makes them. */
    private readonly wikiClones: Pick<WikiClones, 'git' | 'dir'>,
  ) {}

  /** The Azure DevOps client under a connection's tracker. Tests reach it through `adoClientOf`. */
  private adoClient(connectionId: string): AdoClient {
    const hit = this.clients.get(connectionId);
    if (hit) return hit;
    const c = this.connections.get(connectionId);
    if (c.provider === 'github')
      throw new Error(
        'An Azure DevOps client was asked for a GitHub connection.',
      );
    const client = new AdoClient(
      c.organizationUrl,
      () => this.connections.token(connectionId),
      this.fetchImpl,
    );
    this.clients.set(connectionId, client);
    return client;
  }

  /**
   * The client and scope under a GitHub connection's tracker, for what a tracker does not offer (making a brain's
   * repository).
   */
  github(connectionId: string): { client: GitHubClient; scope: GitHubScope } {
    const hit = this.githubs.get(connectionId);
    if (hit) return hit;
    const c = this.connections.get(connectionId);
    if (c.provider !== 'github')
      throw new Error(
        'A GitHub client was asked for an Azure DevOps connection.',
      );
    if (!c.github)
      throw new TrackerError(
        'http',
        'This GitHub project needs to be connected again.',
      );
    const made = {
      client: new GitHubClient(
        () => this.connections.token(connectionId),
        this.fetchImpl,
      ),
      scope: {
        owner: c.github.owner,
        ownerKind: c.github.ownerKind,
        board: c.github.board,
        repos: () => this.reposOf(connectionId),
      },
    };
    this.githubs.set(connectionId, made);
    return made;
  }

  tracker(connectionId: string): Tracker {
    const hit = this.trackers.get(connectionId);
    if (hit) return hit;
    const c = this.connections.get(connectionId);
    let tracker: Tracker;
    if (c.provider === 'github') {
      const { client, scope } = this.github(connectionId);
      tracker = new GitHubTracker(client, scope, {
        ...this.wikiClones,
        token: () => this.connections.token(connectionId),
      });
    } else {
      tracker = new AzureDevOpsTracker(
        this.adoClient(connectionId),
        c.organizationUrl,
      );
    }
    this.trackers.set(connectionId, tracker);
    return tracker;
  }

  invalidate(connectionId?: string): void {
    if (connectionId) {
      this.clients.delete(connectionId);
      this.githubs.delete(connectionId);
      this.trackers.delete(connectionId);
    } else {
      this.clients.clear();
      this.githubs.clear();
      this.trackers.clear();
    }
  }
}
