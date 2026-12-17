import type {
  BuildsPart,
  ItemsPart,
  MarksPart,
  PullsPart,
  ReposPart,
  SprintsPart,
  Tracker,
  WikiPart,
} from './Tracker';
import { BoardReader } from './github/board';
import type { GitHubClient } from './github/GitHubClient';
import { githubItems, type GitHubScope } from './github/items';
import { notYet } from './github/notYet';
import { githubPulls } from './github/pulls';
import { githubRepos } from './github/repos';
import { githubSprints } from './github/sprints';

/** The Tracker for GitHub: issues, sprints from the board, pull requests and repositories; the rest comes later. */
export class GitHubTracker implements Tracker {
  readonly items: ItemsPart;
  /** Null without a board with an iteration field. */
  readonly sprints: SprintsPart | null;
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
    // One board read for the connection, shared by issues and sprints.
    const reader = scope.board
      ? new BoardReader(client, scope.owner, scope.ownerKind, scope.board)
      : null;
    const sprints =
      reader && scope.board?.iterationFieldId
        ? githubSprints(reader, me)
        : null;
    this.sprints = sprints;
    this.items = githubItems(
      client,
      scope,
      me,
      reader,
      sprints ? () => sprints.current('') : undefined,
    );
    this.pulls = githubPulls(client, scope, me);
    this.repos = githubRepos(client, scope);
  }
}
