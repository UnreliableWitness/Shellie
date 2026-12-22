# A home drive that is out of reach no longer stalls the app

On Windows the Sprint page took 10 to 21 s and then failed with "fetch failed"; a retry was instant. No spec: a bug report from the owner, the day v1.217.0 came out.

## Cause

Application Insights, one Windows computer: from the first minutes of v1.217.0 (#614) about 25 calls that only read files had a longest time of 21.1 s in every ten minutes (`brain:read` 0.6 s before, `project:commands` 0.3 s), while git's own commands stayed as fast as before, `git fetch` included. 21 s is how long Windows tries to reach a computer that does not answer.

#614 keeps git's answers with a stamp of the settings files they come from (`gitAnswers.ts`). It looked for those in every folder that could be the home folder, `HOMEDRIVE` + `HOMEPATH` included, even with `HOME` set, when git does not look there. On a company computer that can be a network drive. Each such look holds one of the four threads that Node has for file calls, and `fetch` needs one of them to look up an address: with all four held, a request runs into its 10 s limit for connecting or our 15 s limit.

## How it works

- `src/main/services/gitHomes.ts` says where git's home folder is, for `gitAnswers.ts` and `remotes.ts`: `HOME` alone when it is set.
- Without `HOME`, git does look on the home drive. One look decides for everyone (`homeDriveAnswers`): when it takes over 1 s, the drive is left alone until 5 minutes after that look ended, and git is asked each time instead of giving a kept answer.

## Verified

- Two tests with a home drive that never answers: both hung before the change.
- On the computer it was reported from: `HOME` is a folder on `C:`, the home drive is another drive, and a look for `.gitconfig` there now and then takes 21.0 s (at other times 13 ms).

## Known gaps

- Not yet seen on an installed app: after the release, the longest `ipc.ms` of `brain:read` and `tasks:gitSummary` should no longer be 21 s.
- A settings file that git's settings include from a network drive is still looked at (git reads it too).
