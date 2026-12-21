# The brain's Project screen in plain words

Date: 2026-12-21. Status: direction and the word "part" approved by the owner on the mockups; this document waits for approval.
Mockups: https://claude.ai/artifact/MhRCKLVKtWA5tBkhoBFyiu, snapshot in `design/mockups/brain-project/`.
The screen today: `src/renderer/components/brain/project/`.

## Why

The owner: the Project screen "doesn't look very user friendly"; people with little knowledge should be able to use it, and it should use the
whole window. Today every fact is an open form field, each repository carries a table of tick boxes, versions are typed as `>= 22`, and the
words are the page's field names.

## Goals

- Someone who never saw a brain knows what to do first, what the project is made of, and how to change one thing.
- Reading comes first. A form opens only when asked for.
- The full width is used, from 960 × 600 up.

Not goals: a new page format, new relations or roles, changes to Settings, the join screen or the New task screen.
It fails if something the screen can do today is gone, or if an edit can be lost.

## Approaches

1. **To-dos on top, list and detail below, form in place (picked by the owner on the mockups).** Room for a picture; one part at a time.
2. The same single column with every card folded. The least work, but the width stays empty and the forms stay as they are.
3. A step-by-step wizard for everything. Easy the first time, slow for each small change after it.

## The screen

**Top: this computer.** "3 things left to set up on this computer", then one card per to-do, with one button each. "Show what was checked"
opens the lines that are fine, could not be checked, or are the person's to check. Ready: one line, "This computer is ready", and no cards.
More than six to-dos: the first six and "Show all 9".

- One card per tool, not per part: "Install Node 20 or newer. api and web cannot run without it." When parts ask for different versions, the
  card names each. For this the report's need lines also carry the tool, its range and the version found, beside their sentence.
- A part that is not downloaded has its tools checked only once it is here, so a download can add a to-do. The lead under the heading says
  "Shellie checks what a part needs once it is downloaded" while one is missing. (The mockup shows web's Node as missing already: not so.)

**Left: parts of this project.** Name, one line, and at most one quiet flag (table below). Foot: "Suggest it for me".

**Right: the chosen part.** What you do with it, what must be installed, whether it is here, and the picture: parts that use it on the left,
parts it uses on the right, the relation's words on the line, each part a button that chooses it. No relations: "Nothing written down yet."
Foot: address, main branch, "Open its page in the brain". The first part with a flag is chosen on opening, else the first.

**Change this** opens the form in the same place. An unsaved form is kept when the person chooses another part or tab; its row says "Not saved".

- Versions are three controls: program, version, "or newer" / "exactly" / "any version". A range these cannot say (`^20.1`, two bounds) shows as
  written with "Written by hand" and stays untouched unless the person changes it.
- Suggestions are no longer laid into the form unasked. Each is a question with its reason, Yes or No. Yes puts it in the form; nothing is
  saved before Save. No holds for as long as the app runs. The part's suggestions leave the brain's file when all are answered and the
  part is saved, or when all were No.

**Bottom: good to know.** Work items, accounts, bots. "Change these" opens their form on the right.

**First time** (no project page and no part in the brain): the list of what Shellie found. Ticked unless left out here earlier. Three choices per
row, preset only when Shellie's proposal has a role. One button saves the project page and every ticked part in one save; unticked ones are
left out on this computer. Folders that cannot be added are listed under it with the reason. Later proposals show in the left list as
"Found on this computer", with Add and Leave out on the right.

## Words

| Page | Screen |
|---|---|
| repository | part (explained under the heading as a repository) |
| Fetch | Download |
| needs | What must be installed to run it |
| work / reference / sample | We work on it / We only look things up in it / It is an example |
| Calls | gets its data from |
| Depends on | cannot work without |
| Uses as reference | looks things up in |
| Shows how to use | is an example of how to use |
| sign-ins | Accounts you need |

"Part" is used on this screen only; Settings, the join and the page keep "repository". The words live in one table beside `FIELD_WORDS`; the
page's keys do not change. Main's sentences shown here (report, refused saves, page problems) are reworded where they use a left-hand word.

## Every state has a place

| State | Where |
|---|---|
| Downloading, waiting | The to-do card shows the step, percentage and Cancel; flag "Downloading" |
| Download failed | The to-do card: the reason, Try again, Leave out on this computer |
| Left out here | Flag "Left out here"; Download after all on the right. Left-out proposals fold under "1 left out. Show" |
| Signed out | A to-do: "Sign in to Azure DevOps" |
| Agent missing or signed out | A to-do with the setup check's fix; an install's terminal opens under the cards |
| Bots waiting | Under good to know: "1 bot waits for you", Look at it. Never a to-do |
| Own folder, another address | A to-do: "Is this the right folder for api?", Yes, or Add another folder |
| Shellie's own copy, Use another folder | On the right under "On this computer", with today's confirmations |
| Page does not fit its form | Flag "Needs fixing"; the right says what is wrong and opens the page; other parts keep working |
| A colleague changed it too | Above Save: main's sentence and "Load their version, keep my changes" |
| Suggestions running, failed, waiting | At the foot of the list, with cost, its information icon and the plain reason; flag "2 questions" |
| Check running, failed | "Checking…"; "The check could not be finished. These are the last answers." |
| View could not be read, old skills, no parts | Today's messages in the new words |
| Step 4: commands changed | A to-do: "api's commands changed", Review |
| Step 4: missing local file | A to-do: "api needs .env", Choose the file |
| Step 4: settings, moving `.shellie.yml` | "How Shellie runs it" on the right and in the form, folded |

A row shows the first flag that applies: Needs fixing, Not saved, Downloading, Not downloaded, questions, Left out here.

## Look and access

The app's own tokens, light and dark. The picture and to-dos are plain elements, no library. Two columns down to 680 px of content width; below
that the list sits above the chosen part and the picture stacks. Every state is also in words, not colour alone. The list, the picture and the
forms work by keyboard; focus goes to the form's heading when it opens and back to "Change this" when it closes.

## Order and overlap

- **Build after step 4 merges.** It is being built on `UnreliableWitness/project-step-4-settings`, and its Task 5 adds cards to this screen.
- `UnreliableWitness/full-width-screens` removes this screen's width limit; this work replaces those rules.
- The save, the three-way merge, the download queue and the pages stay as they are. In main, only the need lines and the sentences change.

## Checking it

Today's Project view tests move to the new screen: each behaviour kept, none dropped without a line in the change note. New tests: grouping
tools into to-dos, versions both ways without loss, answering suggestions, the one save for all, flags in order, unsaved forms kept. Then a walk in the
real app at 960 × 600 and full screen, light and dark, for the three mocked screens and each state above that can be brought about.
