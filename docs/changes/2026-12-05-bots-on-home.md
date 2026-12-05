# Bots on Home and in the palette; the Windows form of a Claude Code rule

2026-12-05. Two things the owner ran into on the first day with the bots screens (v1.164.0, on Windows).

## Bots were not findable

The bots' front door was a band on the Project page, and the owner did not know that page existed. The approved design (`docs/superpowers/specs/2026-12-05-bots-design.md`, "Home: a Bots entry in Places", "Palette: `goto.bots`") already had the two entries; they were part of the fourth pull request and are done here first.

- **Home, Places:** a "Bots" row for the active project, between Dreams and Project, with how the bots stand on this computer in a few words (`placeLine` in `botWords.ts`): what runs now, "Switched off here", the first bot's chip ("On here", "Not on here", "Waits for your tick"), or "None yet". It opens the bots page.
- **Palette:** "Bots" (`goto.bots`), offered when there is a project.
- Telemetry: `home.clicked` with `band: place-bots`, and `palette.run` with `goto.bots` (`docs/telemetry.md`).

## "The bot handed back no report" on Windows

The owner's first try of Triage on Windows ended with no report. Which agent it ran on is not known at the time of writing. With Claude Code the likely cause is the permission rule: a Windows folder was written `//C:/Users/…`, which was a guess (listed as a known gap of the engine-choice change), while Claude Code matches rules against a POSIX form of the path. A rule that matches nothing refuses the write of `out/report.json`, and the run ends without a report.

`rulePath` now names a Windows folder in both forms, `//c/Users/…` and `//C:/Users/…`. Both name the same folder, so the second opens nothing more.

## The "Now" tile broke its words one per line

On the owner's screen the fourth tile of the Bots page ("Now") showed its sentence one word per line, some broken mid-word: the tile's link ("Let this computer run them") does not shrink, so the words got what was left, about 60 px. In a fact tile the line now wraps: the words keep at least 12em and the link goes under them (`bots.css`). Seen in the screenshot, fixed from the CSS; not looked at again on a real screen.

## Verified

- Tests first, each seen failing: `botWords.test.ts` (the place line), `HomeSide.test.tsx` (the row, its words, the click; none without a project), `global.test.ts` (`goto.bots`), `claudeBot.test.ts` (both rule forms for `C:\…` and `D:\…`).
- Renderer suite and the bots engine suite pass; typecheck and lint clean.

## Known gaps

- **A run is not held to the limit while it goes.** The owner's two tries used 1.2M and 361k tokens against a limit of 500k a day (on a real project; the test repo's runs used 80k). The limit decides whether a run may start, a try is not held to it at all, and nothing stops a run that is under way. Not changed here; it needs a decision on what a run may use.

- **The Windows rule is still not run on Windows.** It follows Claude Code's documentation; whether it fixes the owner's run is for the owner's next try to say. If the run was on OpenCode, this change does not touch it.
- The rest of the fourth pull request is not in here: "Needs you" rows on Home, the line under For you while a bot runs, `bots.try` and `bots.stop` in the palette, `bot.*` telemetry events.
