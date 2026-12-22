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

/** What the join screen may show of a problem: `ok` and `signedOut` never reach it. */
export type JoinProblem = Exclude<
  RepoProblem,
  { kind: 'ok' } | { kind: 'signedOut' }
>;

/**
 * Shellie's GitHub sign-in on a join preview, present when it is offered for the repo: the signed-in account
 * (null: nobody, the button is shown) and what GitHub says stops that account.
 */
export type JoinGithub = {
  /** The repo as GitHub names it: `owner/name`. */
  repo: string;
  user: string | null;
  problem?: JoinProblem;
  /** `user` is the project's account, and nobody is signed in through Shellie: that sign-in is another way in. */
  canSignIn?: true;
};
