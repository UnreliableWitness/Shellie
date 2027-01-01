# Public documentation, kept in the repository

Asked by the owner on 2027-01-01: extensive documentation on the GitHub wiki about every part of the app, and after that to keep its pages in this repository, publish them by themselves, and put right what writing them turned up.

## How it works

- The pages are `docs/wiki/*.md`; the file's name is the page's name. `_Sidebar.md` is the menu, `_Footer.md` the foot.
- `.github/workflows/wiki.yml` puts them on the wiki on each merge to `main` that changes them, with the workflow's own token. The wiki is a copy: a page that is not here is taken off there.
- When the last commit on the wiki is not the workflow's, somebody edited in the browser. The workflow then stops before it overwrites them. Bring the edit into `docs/wiki` and run the workflow by hand, which does overwrite.
- `tools/wiki/check.mjs` looks for links to pages, headings and files of this repository that are not there, and for pages the sidebar leaves out. It is a test too, so a pull request that renames a linked file fails.
- `CLAUDE.md` asks every change to correct the pages it makes untrue.
- No separate "LLM wiki": Shellie's brain is one already (`2026-11-04-brain-checks.md`), and these pages would be a second copy of what the code and the change notes say.

## Put right on the way

- The app: the brain's Add no longer says it takes loose pictures (it refuses them); a refused cost server key points to AI and cost › Prices; the Ways of working tab names the tick at Finish as it is called and no longer promises a look before anything goes in, as most ways go in by themselves; an invite says to paste the link under Add project.
- `README.md`: the first steps, Build (Read) for the token, the `run:` example (`shellie run test` is refused, as tests run in the agent's own shell), where Secrets is, loose pictures, how a dream leads to a rule.
- `CLAUDE.md`: there is no `shellie start`; the telemetry setting is under About. `docs/agents.md`: what may merge without the owner, as `tools/agents/pr-decide.mjs` does it. `docs/telemetry.md`: where two settings are.

## Verified

- The pages were written from the code, then read against it by others than their writers: about 1,000 claims, some dozens corrected. All 45 pages open on GitHub, with their diagrams.

## Known gaps

- Nobody clicked through the app for the pages. The labels on Share a brain, Project definition, Ask and read, and Structure and health were checked in part.
- The pictures in `docs/screenshots` show an older app; `dream.png` shows a new rule straight from sessions, which no longer happens.
- The workflow cannot run before it is merged; its first run is the first try.
