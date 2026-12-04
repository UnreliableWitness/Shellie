/**
 * Shellie's own sign-in to GitHub (the device flow of its OAuth app), for brains shared in a GitHub repo.
 * The client id is not a secret. Empty (a build without the app): nothing of this sign-in is offered.
 */
export const GITHUB_CLIENT_ID = 'Ov23liLVQzw4eJyGxTod';
export const GITHUB_HOST = 'github.com';

/** Where a sign-in is, as the join screen follows it. Never a token. */
export type GithubSignInState =
  | { state: 'waiting'; userCode: string; verificationUri: string }
  | { state: 'done'; user: string }
  | { state: 'expired' | 'denied' | 'cancelled' }
  | { state: 'failed'; message: string };

/** What GitHub says the signed-in account may do with a repo. */
export type RepoProblem =
  | { kind: 'ok' }
  | { kind: 'readOnly' }
  | { kind: 'invited'; invitationId: number; inviter: string }
  | { kind: 'noAccess' }
  /** The organization wants its single sign-on authorized for Shellie; `url` is GitHub's page for it. */
  | { kind: 'sso'; url: string | null }
  /** The organization lets no third-party app in until an owner approves it. */
  | { kind: 'appRestricted' }
  /** The sign-in itself ended (revoked, expired). */
  | { kind: 'signedOut' }
  | { kind: 'failed'; message: string };
