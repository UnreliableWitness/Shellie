# Settings beside what they control

A UX review on 2026-12-26 counted 43 settings in one long list under Settings › User. The owner chose, from a drawing,
to put each setting next to what it controls. Settings › User now has seven sections and 20 rows.

| Setting | Was in Settings › | Is now in |
| --- | --- | --- |
| Monthly budgets | User › Budgets | AI and cost › Budgets, changed in the list itself; the rest behind More |
| Own prices, euro rate, list prices | User › AI cost | AI and cost › Prices (new tab); the long price table opens when asked for |
| Cost server | User › Cost server | AI and cost › Prices |
| Company brain home, phone, Teams | User, three places | Project › Sharing, beside Brains; they count for all projects, and say so |
| Default editor, secrets, usage port | User, three sections | User › This computer |
| Notices when an agent finishes, reading tips | User › Appearance | User › Notifications |
| Anonymous usage data | User › Appearance | User › About |

- **One section at a time**, in all three scopes (`ShownCategory`). A search still shows the matches of all sections.
  A link to a row opens that row's section (`LinkedCategory`). The scroll spy is gone.
- **Search still finds what moved**: "Claude monthly budget in AI and cost › Budgets", and a click goes to the field.
  "Go to or run" uses the same list (`commands/settings.ts`).
- The section's name is no longer repeated before each row, only among search results.
- A repository opens on General, not on Secrets.
- `{ kind: 'cost', at }` brings a field or band in view (`useBringIntoView`).
- Stored settings did not change: nothing to migrate.

## Known gaps

- Secrets is one row with a button. The list of every repository with its state is gone from Settings; the state stands
  on the Secrets page and in Repository › Secrets & env, for one repository at a time.
- Without a connected project there is no Project scope, so Sharing is not reachable; "Go to or run" leaves it out then.
- Not tried on Windows.
- Offering a feature once, when it is useful, is the next step.
