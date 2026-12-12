# UX release review fixes

On 2026-12-12 every screen was walked through as a new user would meet it: the dev app on a fresh data folder, then with the Azure DevOps test project, one repository, two tasks and a four-page brain, in both themes, at 1440 × 900 and at the smallest window (960 × 600). This change fixes what that found. Plan: `docs/superpowers/plans/2026-12-12-ux-release-review.md`.

## How it works

- **Sprint in a narrow window.** The list drops columns by its own width (a container query on `.sprint-body`, so it holds with the nav wide or as a rail): Remaining work under 1060 px, Assigned to under 930 px. Before, the Title column collapsed to nothing at the smallest window and everything printed on top of each other.
- **Start on a sprint row** shows at rest as a quiet outlined button and turns into the full button on the row under the pointer or the focus. The column is headed "Task" (it was "Shellie").
- **Bot pages without a project** say "Bots belong to a project. Add a project first." with a button to add one (`BotsLoading`'s `noProject`); they said "Loading…" for good.
- **Notices.** A notice with a button whose message also stands somewhere lasting is marked `action.fades` and leaves after 30 s unless the pointer or the focus is on it: notices from main that lead to Settings (the usage port could not be changed) and "git is missing". Other notices with a button still stay until dismissed or acted on.
- **Cost.** The Total tile splits into "in tasks · outside" when something is not linked to a task, and a period with no task at all (no rows, no own work hidden by Billable only) and only outside usage says "All of this is AI use on this computer outside Shellie's tasks. A task's cost shows here once you start one." A new install opened on a three-digit total with no explanation while Home said €0.00.
- **Claude Fable 5.2 / Mythos 5.2 have an official rate** (`officialRates.ts`): $8 input, $0.20 cache read, $10 cache write, $40 output per million tokens; fast mode $16 / $80. Their requests were "Not priced" and outside every total.
- **Connect.** A sign-in that gets a 404 says "Azure DevOps has no organization with that name. Check the organization URL." instead of `Not found: /_apis/connectionData`.
- **A brain page** shows its title and summary once: `bodyWithoutLead` (`components/brain/pageBody.ts`) takes a first `# ` heading equal to the title and a first paragraph equal to the summary off the body, since the header already shows both. Anything else stays as written. The summary counts only when the page's frontmatter has one (`writtenSummary`): for a page without, the list makes a summary from the opening line, and taking that off would cost the page its first paragraph.
- **Project page.** The status line beside the project's name now really gives way first (its rule lost to the page header's generic one on specificity), so the name is whole and the buttons stay inside at 960 px. The Repositories band's counts and "Show as a graph" moved to one line under its head, where they no longer wrap.
- **Words.** The task's Brain tab says "Picked from the task's name" for a task without a work item; a brain named after its project no longer shows the name twice in its header; Usage's export button reads "Export usage (CSV)"; an empty Ask view offers three questions to start from (put in the box, not sent).
- **Looks.** Share with colleagues uses the same radio rows as the bot pages; Welcome shows no empty art frame until `assets/art/get-started.jpg` exists; Add a repository's card takes the whole row until a folder is read, so it lines up with Back and Add repository.

## Verified

- `npm run typecheck`, `npm run lint`, the whole renderer project (2614 tests) and the whole main project (5249 tests) pass. Each behaviour change has a test that failed first.
- In the dev app, light theme, on the seeded data: Sprint and the Project page at 960 × 600 and 1440 × 900, a brain page, Share, the Ask starters, Cost (with the split and the sentence, and Fable now priced), Welcome, Add a repository.

## Known gaps

- Not looked at again in the app after the fix: the bot pages without a project, a fading notice, the connect error (tests only), the dark theme, and Windows.
- With Fable 5.2 priced, a month's totals rise by what was "Not priced" before; records already in the ledger are priced on the next pass, as with any new rate.
- The Fable 5.2 prices are from the Claude API reference as cached on 2026-11-03; `OFFICIAL_RATES_AS_OF` was not moved, since no other row was checked again.
- "Open setup" and "Open the task" notices still stay over a page's buttons until dismissed; a brain's answer notice too.
- An own price someone set for `claude-fable-5-2` no longer applies to new requests (an official rate wins), while Settings still lists it as theirs; older records keep the own price.
- "in tasks" on the Cost tile also holds a project's brain and bot cost, "outside" also dreams and repo-only use.
- From the branch review, not done: a search hit above a page's first `##` no longer scrolls (its anchor was the title heading, now off the body); a mistyped project name on Connect still shows `Not found: /_apis/projects/<name>`; five test files still use `claude-fable-5-2` as their example of a model without a price (fixture-driven, they pass).
- Left on purpose:
  - The task page shows the task's name only in the left list and branch and work item behind ⋯ (the quiet-shell choice).
  - Dream setup opens with no limit chosen: "not chosen yet" is a state the consent step depends on.
  - Home's pull request titles keep the leading work item number (`prTitle()` writes it into the title in Azure DevOps).
  - Finish task uses the left half of the window; Explore's stars are pale in the light theme; the terms in Brain › Add's right column (Lint, Sync, Digest, Wiki mirror); an empty deleted line above an added file in Changes; page titles that start at slightly different left edges. Each wants a design pass of its own.
  - Start also shows on sprint items that are Done, as before.
