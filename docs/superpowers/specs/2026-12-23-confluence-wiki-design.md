# Confluence as a brain's wiki (design, 2026-12-23)

Status: approved by the owner on 2026-12-23. Corrected the same day after checks on a real site: see "Checked on a real site"; the changes are in section 4 and wait for the owner's review with step 2's plan.

## Intent

A brain can follow an Azure DevOps wiki: Shellie copies the chosen pages into `sources/wiki/`, refreshes them daily, and the agent writes what changed into the brain. The owner wants the same for Confluence. The Confluence in question is on `atlassian.net` (Cloud). Which project it is for, and what its pages look like, has not been said; nothing below depends on it except the order in which macros are worth converting.

## Decided by the owner

- Confluence Cloud (2026-12-23).
- A brain keeps one wiki: Azure DevOps or Confluence, not both ("Single slot for now is good").
- Approach A below.

Everything else is Claude's proposal. The ones worth checking are under "Calls made".

## Goals

- Choose a Confluence space, or one page and everything under it, as the brain's wiki.
- The same daily refresh, Refresh button, run log, pictures and Sources row as the Azure DevOps wiki.
- Works for Azure DevOps and GitHub projects: the sign-in belongs to the Confluence site, not to the project's tracker.
- What could not be converted is visible in the page, never silently gone.

## Non-goals

- Confluence Data Center or Server.
- Writing to Confluence, the Wiki keeper bot included.
- Two wikis on one brain.
- Blog posts, comments, whiteboards, databases, archived pages.
- Changing or removing a brain's chosen wiki: no screen does that today, and this adds none.

## Anti-goals

- A refresh that lost access or stopped halfway must never be read as "these pages were deleted".
- A page that Confluence restricts must not reach a brain's repository.
- The Azure DevOps refresh must not change in behaviour.

## Approaches considered

- **A. A second reader beside the Azure DevOps one (chosen).** The refresh is split into reading and writing; Confluence gets its own reader. Cost: touches a refresh that works.
- **B. Disguise Confluence as an Azure DevOps wiki** in a hidden local git repository. The refresh stays as it is, but titles and links are bent to Azure DevOps naming rules and every page is stored twice.
- **C. The agent reads Confluence through a connector.** Little code, but every refresh costs tokens and nothing proves every page was read.

## How it works today

`refreshMirror` in `src/main/brain/mirror.ts` does everything: it fetches the wiki's git repository into `<brain>/.mirror`, reads the pages, copies linked pictures to `sources/wiki/.attachments/`, writes changed pages with their front matter, removes pages that are gone, warns about credentials, and commits. `BrainWikiSchema` (`src/shared/brain.ts`) describes only an Azure DevOps wiki, and `wikiOf` in `brainHandlers.ts` refuses other projects.

Three things start a refresh: the scheduler (on a shared brain only the keeper's), the refresh buttons (any computer), and starting a task whose brain has a wiki (any computer; the task waits at most 8 seconds, the refresh itself goes on and holds the brain's lock).

## Design

### 1. Split the refresh

A **reader** returns the pages (path segments, title, source address, Markdown), the wanted attachments, the unviewable ones, warnings, and how many pages it skipped. The **writer** is the rest of today's `refreshMirror`. The Azure DevOps reader is today's code moved. This is the first pull request, with no change in behaviour: the existing `mirror.test.ts` passes without edits.

### 2. The choice

A brain gets a field of its own beside `wiki`, `confluence`, null by default; at most one of the two is set. (Changed while planning step 3: this section first made `wiki` a union. An older Shellie that finds a shape it does not know there cannot read `brains.json` at all, sets it aside and starts with no brains; a field it does not know it ignores.)

```ts
{ kind: 'confluence', siteUrl, spaceId, spaceKey, spaceName,
  rootPageId: string | null, rootTitle: string | null }   // null: the whole space
```

Code that asks whether a brain follows a wiki, or shows its name and start page, goes through shared helpers instead of reading `wiki`. Starting a task keeps reading `wiki`, so it never refreshes Confluence.

### 3. Sign-in

- One sign-in per site per computer: address, email, API token. Kept in the app's data folder and encrypted like the connections' tokens (`TokenCrypto`). It never enters the brain, a log or telemetry.
- Only `https://<site>.atlassian.net` is accepted, so a typed token goes nowhere else.
- Atlassian has two kinds of token. One without scopes works on the site's own address. One with scopes works only through `https://api.atlassian.com/ex/confluence/<cloudId>`. Connecting tries the site first, then the gateway, and remembers which worked. Scopes needed: `read:space:confluence`, `read:page:confluence`, `read:attachment:confluence`, `read:folder:confluence`, `read:hierarchical-content:confluence` and `readonly:content.attachment:confluence`.
- Tokens expire, after a year by default. A wrong or expired token is not answered with 401: Confluence treats the caller as an anonymous visitor (404, or on a site open to all only what everyone may see). So every connect, list and refresh first asks who is signed in (`/wiki/rest/api/user/current`). A refused sign-in makes the Sources row say that the sign-in no longer works, with a button to enter a new token. The copied pages stay.

### 4. Reading

- List the space's current pages with their text (`GET /wiki/api/v2/spaces/{id}/pages?body-format=storage`, up to 250 at a time). Each carries its id, title, parent and storage-format body. A parent can be a folder: folders become directories, looked up by id. For one page and its children, keep the pages whose parents lead to it.
- No page is cached: every refresh reads and converts all of them. Links name a page by its title, and a rename rewrites them in other pages without raising those pages' versions, so a cache by version would keep dead links. It also leaves no copy of a restricted page behind.
- Only downloaded pictures are kept, in `<brain>/.mirror` (already outside git), by attachment id and version.
- Which pages were copied last time is read from the page id in each copy's `source_url`, so nothing else has to be stored and a new keeper has it too.
- Pictures and files come through the page's attachment list. The download answers with a redirect: the sign-in is not sent on to another host.
- On 429, wait as `Retry-After` says, within a limit, then fail the refresh.
- **All or nothing:** any failed listing, body or restriction check fails the whole refresh and writes nothing. So does a space that suddenly lists no pages while the brain has some. A failed picture is a warning, as today.
- **Pages that are no longer listed:** Confluence is assumed to leave out pages the signed-in person may not see, so a deleted page and lost access look alike. Shellie looks each missing page up. Found in the trash or moved out of the chosen part: removed from the copy. Not found: also removed, since it may have been restricted. But when more than 10 pages and more than a fifth of the copy are "not found" at once, the refresh stops, changes nothing, and the Sources row asks: "38 pages can no longer be seen with this sign-in. Remove them from the brain, or check the sign-in?"
- **The chosen start page is not found:** the refresh fails and says so; nothing is removed.
- **A page whose parent is not listed and cannot be looked up** is left out and counted with the restricted ones: a hidden parent may be a restricted one.
- **The brain's lock** is taken only for writing. Reading from Confluence can take minutes and must not hold up the brain's jobs.
- **Starting a task does not refresh Confluence.** Its copy is at most about a day old while the keeper's Shellie is open. Azure DevOps wikis keep refreshing at task start.

### 5. Restricted pages

- A page that only some people may view is left out, with everything under it. This holds for **every brain, shared or not**: a brain's git history goes along when it is shared later.
- Confluence reports a page's own restriction, not an inherited one (`GET /pages/{id}/restriction-state`: "Inherited restrictions are not included"). So Shellie follows the parents itself, including those above the chosen start page.
- Restricting a page does not raise its version, so this is checked for every page at every refresh: one small request per page.
- If the chosen start page, or a parent of it, is restricted, the wiki cannot be followed and Shellie says why.
- The refresh says how many pages were left out, not which. Pages the signed-in person cannot see at all are not in that count.
- Folders, whiteboards and databases can be parents too, and each has its own `restriction-state` request. They are checked the same way.
- A page restricted later leaves `sources/wiki/` at the next refresh. What was already committed stays in the git history, and what the agent wrote from it stays on the brain's pages.
- A space that is itself closed to most of the company is not a page restriction. The choice screen says that everyone who shares the brain will be able to read what is copied.

### 6. Converting

Storage format is parsed as XML-like markup, rewritten to plain HTML, then passed to `src/shared/htmlToMarkdown.ts`, which mails already use.

| Confluence | Becomes |
|---|---|
| Text, headings, lists, tables, layouts | Markdown; layout columns one after another |
| Code block | Fenced block with its language |
| Info, note, tip, warning, panel | Quote that starts with its kind |
| Expand | Its title in bold, then its content |
| Task list | Checkboxes |
| Picture attachment | Link to the copy in `.attachments/` |
| Link to a copied page | Relative link to its file |
| Link to any other page | Link to Confluence |
| Status | Its text |
| Mention of a person | "a person" (names are not looked up) |
| Table of contents, children list | Left out: they are navigation |
| Editor blocks without a macro (`ac:adf-extension`, such as a decision) | Their fallback content |
| Any other macro | Its text content if it has any, and a line `[Confluence macro "jira" is not copied: open the page](…)` |

A page that cannot be parsed is written as a title and a link to Confluence, with a warning.

File names come from page titles through today's `safeSegment`. Two titles that end up the same, also when only capitals differ, get the page id added. Attachments are named by page id and file name, because two pages can each have an `image.png`.

### 7. Shared brains

- Only the keeper's computer refreshes, by schedule and by button, with the keeper's own sign-in. Two people with different access would otherwise make pages come and go. Elsewhere the row says "Runs on <keeper>'s Shellie", and the main process refuses too.
- For the same reason only the keeper chooses a Confluence wiki; on another computer the panel says who can. This also means the choice is always made by a Shellie that knows Confluence.
- After a hand-over the new keeper's row asks them to connect the site. Until then nothing is refreshed and the copy stays.
- An older Shellie cannot read a `shared.json` with a Confluence choice in it: the whole file fails to parse, the skills version included. So `shared.json` keeps `wiki: null`, and the choice goes into its own file, `brain/confluence.json`, with the time it was made. Older versions leave a file they do not know alone.
- If both files name a wiki, because an older Shellie chose an Azure DevOps one meanwhile, the later choice wins.
- An older Shellie shows such a brain as following no wiki, and does not refresh it. Choosing Confluence does not apply newer skills by itself, because that would hold every agent job on colleagues' older versions. The choice screen says instead that colleagues need to update Shellie to see the wiki in Sources. The copied pages reach them either way.

### 8. Screens

- **Sources › wiki row:** named "Wiki" until one is chosen, then "Azure DevOps wiki" or "Confluence". With none chosen, an Azure DevOps project offers both kinds; a GitHub project offers Confluence only.
- **Choosing Confluence:** pick a connected site or connect one (address, email, token, with a link to Atlassian's token page); pick a space from a searchable list; pick "Whole space" or a page.
- **New brain in Settings:** the same picker.
- **Project page and Settings:** show the space and start page where they show the wiki today.
- Each figure keeps its information icon. "Pages left out" gets one that says they are restricted in Confluence.

```
Confluence                                   Up to date · today 08:12
Handbook › Architecture
  142 pages (i)   3 changed this week (i)   5 left out (i)
  [Refresh now]                         Signed in as … · Change
```

### 9. Around it

- `templates.ts` says that `sources/wiki/` holds "the chosen Azure DevOps wiki pages"; it becomes "the chosen wiki's pages (Azure DevOps or Confluence)", with the next change to the skills: a new skills version for one phrase would hold every job of colleagues on an older Shellie.
- Telemetry gains the wiki's kind as a fixed word, never a site, space or title; `docs/telemetry.md` is updated.

## Order

1. Split the refresh; no change in behaviour.
2. Confluence sign-in, reader and converter, tested against a fake server.
3. Choice, screens and shared brains; then a walk on a real site.

Each is its own pull request. Nothing is visible to users before step 3.

## Verification

- Step 1: today's mirror tests unchanged, and one refresh of the Azure DevOps test project's wiki before and after with the same files.
- Reader: paging, folders, rename, move, deletion, lost access, an empty listing, 401, 429, restricted page, restricted parent above the start page.
- Converter: a fixture per table row, plus pages saved from a real site.
- Shared: a brain with `confluence.json` opened by the last release before this.
- Screens at 960 × 600 and 1440 × 900, dark and light.

## Checked on a real site

On 2026-12-23, on a test site with the space made by `tools/confluence/seed-test-space.mjs`:

- The `cloudId` comes from `https://<site>/_edge/tenant_info`, without signing in. A token without scopes works on the site and through the gateway.
- Restricting a page leaves its version at 1. `restriction-state` says `VIEW_RESTRICTED` for it and `OPEN` for its child. It answers for folders too.
- Renaming a page rewrites the links in pages that point to it, without changing their version.
- A page in the trash is absent from the listing; asked for by id it answers 200 with `status: "trashed"`. An id that does not exist answers 404.
- A listing's `next` link starts with `/wiki/`, also through the gateway: it needs the gateway's prefix put before it.
- A download answers 302 to `api.media.atlassian.com`.
- Live docs are listed as pages with `subtype: "live"` and read the same way.
- The current editor saves its panels as `panel`, `tip` and `info` macros, and a decision list as `ac:adf-extension` with an `ac:adf-fallback`.
- Links carry `ri:content-title`, and `ri:space-key` only sometimes.

**Still not proven:** that a page hidden from the signed-in person is absent from the listing (needs a second account); the list of scopes (needs a token with scopes); what a 429 looks like; a space with thousands of pages.

## Calls made

1. Restricted pages are left out of every brain, not only shared ones.
2. One failed request fails the whole refresh.
3. People's names in mentions are not looked up.
4. Unknown macros leave a visible line.
5. The choice of a shared brain lives in its own file.
6. On a shared brain only the keeper chooses and refreshes a Confluence wiki.
7. Starting a task does not refresh Confluence.
8. A refresh that would lose many pages at once stops and asks.

## Left to the builder

The XML parser, batch sizes and concurrency, the wait limit on 429, component boundaries and exact wording.
