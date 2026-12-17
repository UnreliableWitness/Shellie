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
