# Bots keep to the project they were switched on for (2026-12-09)

## Why

The owner reported: "triage bot is working on a project for which it is not activated". What was known: a Triage
comment appeared in Azure DevOps on a work item of a project where bots were not switched on, on a computer where
bots are switched on for another project.

**The report itself was not reproduced, and its cause is not proven.** This Mac has no bots switched on, there is
no telemetry of bot runs, and the test organization has one project. What was read and found sound: the scheduler
only takes projects with `enabled`, the switch-on only writes the project it was asked for, every bot query carries
`[System.TeamProject] = @project`, and every item a bot reads is dropped unless its project is the connection's
(`sameProject` in `botItems` and `workItemForBot`). Two real holes were found on the way, each a way for bots to
work where nobody switched them on. Both are closed here.

## 1. A switch-on belonged to the connection, not to the project

Bot settings are kept under the connection's id (`settings.json`, `bots.projects[<id>]`). A connection can be saved
again with another organization or another project and keeps its id (`ConnectionStore.save`), and with it `enabled`
and every tick in `accepted`. A brain for the new project that has a Triage page (a joined shared brain) then ran
with no tick at all, since the grant of a ready-made bot is the same in every brain.

What changed:

- `BotsSettings.onFor`: the organization and project the bots were switched on for, as `botsPlace` names them (the
  organization's address and the project's name, lower case, no closing slash). `bot:switchOn` writes it.
- The scheduler compares it on every turn with where the connection points now (`project().place`). When they
  differ, the switch-on is taken back (`forgetSwitchOn`: `enabled` false, `accepted`, `acceptedSince` and `onFor`
  emptied), the project's line of items is dropped, and nothing is asked of Azure DevOps. The Bots page then says
  what it says for any computer that does not run the project's bots, with "Let this computer run them". Pointing
  the connection back does not bring them on: only a switch-on with its ticks does.
- A switch-on from before this was kept has no `onFor`: it is recorded as the connection is at the next turn
  (`notePlace`), and the bots carry on. Nobody has to switch on again after the update.

## 2. The bots asked the organization a connection pointed at before

The bots had a `TrackerRegistry` of their own (`botTrackers` in `src/main.ts`). Saving or removing a connection
drops its client only in the app's registry (`s.trackers.invalidate`), so until Shellie was started again the bots
kept a client for the organization the connection had before, with the project name and the token it has now. Where
both organizations have a project of that name, the bots worked in the old one.

What changed: the app and the bots share one registry, so the existing `invalidate` calls cover both.

## Verified

- `scheduler.test.ts`: a connection that points at another project runs nothing, asks nothing, loses its switch-on
  and ticks, and stays off when pointed back; a switch-on without `onFor` carries on and gets it recorded. Both
  failed before the change (the bot ran on item 7).
- `botHandlers.test.ts`: a switch-on records `onFor`. `bots.test.ts`: `botsPlace` across spellings.
- `npm run typecheck`, `npm run lint`, the bot, shared, handler and tracker tests.

## Known gaps

- The owner's report may have another cause. Needed from the computer it happened on: the last line of the comment
  (it names the computer), the run on the Bots page that made it (which project's page lists it), and the
  organization and project of each connection in Settings.
- A connection that was already pointed elsewhere before this update is recorded as it is now (there is nothing to
  compare it with). Bots that should not run there are switched off on that project's Bots page.
- A run that is going while its connection is saved finishes on the project it started for.
- A try, posting a try and an ask are a person's own doing and are not held to `onFor`; they read the connection as
  it is.
- Not seen in the running app.
