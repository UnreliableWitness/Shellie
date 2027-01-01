/**
 * The tracker connection a brain's project page names (`connectionForProject` in main), as the join screen sees it.
 * Shared by main and the window.
 */

/**
 * How the person signs in for the page's tracker: a token given for it, or a connection whose stored token may be
 * used when it is for the same organization or owner.
 */
export type SignInForProject =
  /** `way`: set by main only, when the token came from Shellie's GitHub sign-in, not typed. */
  { pat: string; way?: 'sign-in' } | { connectionId: string } | null;

export type ConnectionForProject =
  | { state: 'there'; connectionId: string }
  /** Several connections on this computer are the page's tracker: nothing is made, the person picks one. */
  | { state: 'several'; connections: { id: string; name: string }[] }
  /** `note`: what the connection lacks that the page names, e.g. the board is gone. */
  | { state: 'made'; connectionId: string; note: string | null }
  /** Only with `dry`: what a run without it would make. */
  /** `as`: the GitHub account it would be made with. */
  | { state: 'would-be-made'; note: string | null; as?: string }
  /** `where`: the organization or owner, in words. */
  | { state: 'needs-sign-in'; for: 'azure-devops' | 'github'; where: string }
  | { state: 'refused'; message: string };
