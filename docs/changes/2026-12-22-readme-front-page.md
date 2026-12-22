# README as a front page

Asked by the owner: the README "is very out of date, can you re-work it and make it fancy and do all the advertising needed". The last full refresh was 2026-11-13 (`2026-11-13-readme-refresh.md`).

## What changed

- The README now sells first and documents second: a banner, an animated tour, why, the features by what they give, then getting started. Reference text (`.shellie.yml`, token scopes, secrets, usage data, building) is kept in folded sections.
- New: bots, dreams, GitHub projects, the brain's Home, shared brains and joining a project, mail and Azure facts, terminals that survive an update, the Week page and the Cost report.
- Removed because no longer true: writing time back to Azure DevOps, Azure DevOps as the only tracker, the old brain tabs and front page.
- All pictures in `docs/screenshots/` are new, and the ones no page uses are gone. `social-preview.jpg` (1280 × 640) is for GitHub's Settings › Social preview, which has no API: a person uploads it.
- Not named in the README: sharing a brain through Teams, as it is a try-out behind a setting.

## How the pictures were made

- A temporary page mounted the real `App` on `installFakeApi` with an invented project (Contoso Shop), served by Vite and shot by headless Chrome over CDP. The page is not kept. Nothing real was read and no AI was used: the terminal's text is written by hand.
- For the terminal, WebGL was switched off in the page: xterm's WebGL renderer draws wrongly in headless Chrome's software renderer.
- `tour.gif` is 33 frames put together with ffmpeg. The banner is `assets/art/splash-nebula.jpg` with the icon.

## Verified

- Every relative link, picture and anchor in the README exists.
- Claims were checked against the code or the change notes, not against a running release.

## Known gaps

- Dark theme only. The phone reader has no picture.
