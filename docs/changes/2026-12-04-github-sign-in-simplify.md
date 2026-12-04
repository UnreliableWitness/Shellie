# GitHub sign-in: a cleanup pass after the merge

A `/simplify` pass over `2026-12-04-join-github-sign-in.md` (PR #451): four reviews (reuse, simplification, wasted
work, depth), no change in what the person sees except fewer waits.

## What changed

- **One rule for "Shellie's GitHub sign-in is for this repo"**: `shellieSignInApplies` in `share/repoSignIn.ts`
  (github.com, over https), used by the sign-in search and by joining. It was spelled out in both.
- **The sign-in search is one loop** over the sign-ins that carry a token (the GitHub CLI's accounts, then
  Shellie's own); `NeedsToken.shellieUser` is gone (the store already says who is signed in).
- **`joinGithubInfo` returns what the preview shows** (`JoinGithub | null`); "cannot join yet" is a problem on it,
  or nobody signed in.
- **Whether a sign-in ended is asked in one place**: `signInEnded` in `share/githubSignIn.ts`, with tests. Sync
  (`BrainSync`) no longer knows the kind of sign-in; it asks its `signInEnded` dep for any brain.
- **Fewer calls**: sync asks only when a brain's status turns to refused or unreachable, not on every tick of a
  server that stays away, and never again once the sign-in is known to have ended; joining does not repeat the
  API check the preview made a moment before; the decrypted token is kept in memory (`GithubSignInStore`); main
  builds one `githubApi()`.
- **The sign-in under way is one value** in `createGithubSignIn` (`current`, with its page), where a counter, a
  page and a flag were kept in step by hand.
- **`GithubSignIn.tsx`** uses `useBusyCall`, says each problem through one `problemText` and one row of buttons, and
  cancels on leaving without tracking whether something waits (main ignores a cancel when nothing does).
- **`BusyBar`** (`components/brain/BusyBar.tsx`): the sliding bar with its line, used by the sign-in, the join page
  and the Share card's wait, which each had the markup.
- **Styles**: `.actions.actions-start` (buttons under their text, at the left) in `screens.css` replaces an
  override of the join page's rows; `.brain-signin-pop` shares `.brain-howto-pop`'s rule and keeps its width.
- `repoFullName` in `shared/brainShare.ts`; `sleep` from `main/async.ts`.

## Left

- `signInEnded` stays a field on the brain (deriving it when the view is built would drop "X can no longer open
  this repo").
- `brain:githubSignIn:start` still returns the code that the `waiting` event also carries.
- "Check again" still runs the whole sign-in search before the API call.
- The encrypt-and-guard pair that six stores repeat (`RepoTokenStore`, `BrainHomeStore`, …) is not shared.
- `SetupScreen`'s inline style for the same left-aligned buttons.

## Verified

`npm run typecheck`, `npm run lint`, the brain tests (main and renderer). Not seen again in the running app: the
join page's button rows after the style change.
