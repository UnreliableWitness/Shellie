# Two tests that broke on the calendar and on jsdom 31

CI on `main` went red on 2026-11-30 with no code change, which blocks releases.

- `LoadState.test.tsx` › Stale: the test fixed its time at 2026-11-29 14:05 and expected `as of 14:05`. `Stale` shows only the time for today and adds the date on any other day, so from the next day on it read `as of 29 Nov 14:05`. The test now builds today at 14:05.
- `UsagePanel.test.tsx` › hour labels: compared a tick's `style.left` as an exact string (`29.166666666666668%`). jsdom 31 (dependabot PR #429) rounds it to `29.1667%`. The test now compares the number to 3 decimals.

Verified: both files pass locally, `npm run lint` and `npm run typecheck` are clean.
