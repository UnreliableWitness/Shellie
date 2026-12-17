import type {
  BuildsPart,
  ItemsPart,
  MarksPart,
  PullsPart,
  ReposPart,
  Tracker,
  WikiPart,
} from './Tracker';
import type { GitHubClient } from './github/GitHubClient';
import { githubItems, type GitHubScope } from './github/items';
import { notYet } from './github/notYet';
import { githubPulls } from './github/pulls';
import { githubRepos } from './github/repos';

/** The Tracker for GitHub: issues, pull requests and repositories; the rest comes later. */
export class GitHubTracker implements Tracker {
  readonly items: ItemsPart;
  readonly sprints = null;
  readonly pulls: PullsPart;
  readonly builds = notYet<BuildsPart>('Bots');
  readonly marks = notYet<MarksPart>('Bots');
  readonly wiki = notYet<WikiPart>('The wiki', 'comes');
  readonly repos: ReposPart;

  /** Who is signed in, asked once; a failed ask is dropped so the next call asks again. */
  #me: Promise<string> | null = null;

  constructor(client: GitHubClient, scope: GitHubScope) {
    const me = () => {
      if (!this.#me) {
        const asked = client
          .rest<{ login: string }>('GET', '/user')
          .then((u) => u.login);
        this.#me = asked;
        asked.catch(() => {
          if (this.#me === asked) this.#me = null;
        });
      }
      return this.#me;
    };
    this.items = githubItems(client, scope, me);
    this.pulls = githubPulls(client, scope, me);
    this.repos = githubRepos(client, scope);
  }
}
