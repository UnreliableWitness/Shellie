# Time write-back removed

Step 1 of the GitHub projects groundwork (`docs/superpowers/specs/2026-12-16-github-projects-design.md`, "Removing the time write-back"; plan `docs/superpowers/plans/2026-12-16-github-projects-step-1-groundwork.md`). The optional switch that wrote booked time to Azure DevOps (Completed and Remaining Work) is gone, so the second issue tracker does not have to copy it.

## What is gone

- `Connection.writeTimeToAdo` and its patch field, and the Time category in Settings > Project (the whole category: it held nothing else).
- The `time:sync` channel, `writtenHours` and `syncError` on a booking, and `syncTime`, `writeTimeFor` and the type-field cache in `handlers.ts`. `bookTime` now only stores the booking and sends `time.booked`.
- `timeWriteBack.ts` (`planTimeWrite`), `Tracker.updateItemFields`, `AdoClient.updateWorkItemFields` and `workItemTypeFields`.
- On the done task page: the "Not written to Azure DevOps" line and its Retry button.

## What stays

- `itemEstimate` (`workItemEstimate`): the estimate baseline recorded at task creation uses it.
- Moving an item to In Progress and assigning it on start.
- `closestMeasure`, for the `time.booked` event. It moved to `src/main/time/closestMeasure.ts` and now has its own test.

## Old data

- Nothing is migrated. Old bookings and connections load as they are: the schemas are plain objects, so zod drops `writtenHours`, `syncError` and `writeTimeToAdo` on read.
- `AppSettings.writeTimeToAdo` stays in the schema as optional, only so the boot migration (`migrateWriteTime`) can still find the legacy key and remove it from the settings file. It no longer patches connections.

## Verified

- `npm run typecheck`, `npm run lint` (no new warnings) and the focused tests of `src/shared`, `src/main/time`, `migrate`, `services`, `trackers`, `ipc` and `src/renderer/screens`.
- Not run: the full `npm test`, and the app itself.

## Known gaps

- Time already written to a work item stays there; Shellie no longer touches those fields.
