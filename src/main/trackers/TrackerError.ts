export type TrackerErrorKind =
  | 'unauthorized'
  | 'not-found'
  | 'unreachable'
  | 'conflict'
  | 'http';

/**
 * A refusal that is not a bad token, so the connection keeps its status: the organization's single sign-on wants
 * the token authorised (`sso`), or the token lacks a scope (`scopes`). The message says what to do.
 */
export type TrackerErrorHint = 'sso' | 'scopes';

/** A failed call to an issue tracker, classified the same for every provider. */
export class TrackerError extends Error {
  constructor(
    readonly kind: TrackerErrorKind,
    message: string,
    readonly status?: number,
    readonly hint?: TrackerErrorHint,
  ) {
    super(message);
    this.name = 'TrackerError';
  }
}

/**
 * The tracker's request limit is reached (GitHub's 403 with no requests left, or 429): a call of kind `http` that
 * works again later. Nothing about the target or the token is wrong, so a bot run that meets it is a setup failure.
 */
export class TrackerRateLimited extends TrackerError {
  constructor(message: string, status?: number) {
    super('http', message, status);
  }
}

/**
 * The tracker would not say who the team is, for a reason worth showing as it is (GitHub lists a repository's
 * collaborators only to someone with push access). Nobody counts as team; the message says why.
 */
export class TrackerTeamUnread extends TrackerError {
  constructor(message: string, status?: number) {
    super('http', message, status);
  }
}

/**
 * A wiki there is nothing to read in, for a reason worth showing as it is: it has no pages yet, none in
 * Markdown, or it is switched off. A call of kind `http`: the sign-in is fine, and asking again gives the same answer until a person acts.
 */
export class TrackerNoWikiPages extends TrackerError {
  constructor(message: string) {
    super('http', message);
  }
}

/** A failure in words for the log: never its message, which can name an owner, a repository or a project. */
export const failureKind = (e: unknown): string =>
  e instanceof TrackerError
    ? [e.kind, e.status].filter(Boolean).join(' ')
    : e instanceof Error
      ? e.name
      : typeof e;
