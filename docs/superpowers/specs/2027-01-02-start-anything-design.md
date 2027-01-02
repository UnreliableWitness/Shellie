# Start anything: a task for work that is not planned yet

Status: draft, waits for the owner's approval.

## Why

The owner, 2027-01-02: "Can we work on starting a task when it isnt on a sprint yet? Maybe its not even on the backlog? I feel
like this is something that should be first class citizen". And: "You should also be able to add a blank task without entering a
name and so shellie would just hand out a nerdy name itself".

Work is a task, and a task starts from a work item (`CLAUDE.md`, The story). Today that means an item of the sprint:

- **Azure DevOps.** New task searches the current sprint or what is assigned to me. An unassigned item of the backlog is not
  found, not even by its number.
- **GitHub.** With a board, only issues on the board are found. Without one, all open issues are.
- **Work nobody wrote down.** A Blank task needs a name, and it cannot get a work item later. Its hours and cost stay under "No
  work item", where they are easily missed when a customer is invoiced.

**Goal:** starting unplanned work takes no decision, and its hours and cost still reach the right work item.

**Not goals:** the text for the customer's invoice (the next design); putting an item on a sprint or planning the backlog; one
task for several work items; changing a pull request that exists already.

**It fails when** a person has to answer a question before they can start, colleagues find `heisenbug` on their backlog, or a
total changes because a task got an item.

## Approaches

How cost that was counted before the item is known gets to the item. The ledger freezes a record's place once it is counted for
a task, in two places: `raises` in `src/main/ledger/attribute.ts`, and the pass over stored records in
`src/main/ledger/LedgerService.ts`, which skips records of a task before it asks `raises`.

- **A. Link later and move the cost along (chosen by the owner).** The freeze opens for this one case. The hard part stays in
  the ledger. Needs careful tests, and an export of an earlier month can change.
- **B. Leave the records and translate in the reports.** Every report, export and sender has to remember it. One that forgets
  gives other figures.
- **C. Make the item at the start.** Right from the first minute, but it fills the backlog with in-jokes and abandoned tries, and
  required fields would ask questions at the start.

## 1. Find everything that is open

- The picker in New task has a third choice beside **Current sprint** and **Assigned to me**: **Everything open**. On GitHub this
  is today's **Open issues**, and it also finds open issues that are not on the board.
- A number finds its open item whichever choice is on. For a closed item New task says "#412 is closed".
- Open here means not closed, done or removed. An item that is Resolved on Azure DevOps is open: it waits for somebody. The
  two other choices keep leaving it out, as now.
- Nothing found in the sprint or among mine: the empty list offers **Search everything open** with the same text.
- The Sprint page offers the same when its text filter finds nothing. It opens New task with the text filled in.
- Newest change first, at most 50. When there are more, the list says so. Azure DevOps does this already; for GitHub it is new.
- It is a choice of its own in the search. The Issues page and the add-project page use GitHub's `open` search too, and they
  keep what they show today.

## 2. A blank task without a name

```
Name  [ heisenbug                ]   <- grey: what Shellie will call it
       Leave it empty, or type your own.
```

- **Create task** no longer needs a name for a Blank task, with or without a repository.
- The name comes from a fixed list in the code of at least 100 developer in-jokes, such as `rubber-duck`, `heisenbug`,
  `yak-shave`, `off-by-one`. Lowercase, one to three words, nothing rude or about people. No agent is asked.
- What the field shows is what the task gets. It is not a name of another task on this computer, done ones too, and its branch does
  not exist. When it was taken in the meantime, main takes another one and does not fail. When the list is used up, a number
  follows: `heisenbug-2`.
- A branch the person typed is never changed.
- **Start a blank task** is a command in "Go to or run". It makes the task at once, with the defaults **Start** uses. With
  several repositories and no default it opens New task on Blank.

## 3. Give it a work item

A task without an item has a button **Give it a work item…** where the item's link stands otherwise. It is also in the task menu
and on the page of a finished task. On GitHub every text says issue. A task without a connection does not have it.

The dialog has two sides:

- **Pick one:** the picker of part 1. Here a closed item can be picked too, by its number: the item of finished work is often
  closed already. Shellie never reopens or moves a closed item.
- **Make one:** title, text, type, the fields the project requires, and on GitHub the repository. It is the form that "Make work
  item…" of a Security auditor's finding uses.
  - An agent drafts the title and the text from what was done, the way the pull request's description is drafted, with the same
    model setting. The draft starts when this side opens, never before. The fields can be typed in while it runs, and a field
    the person touched is not overwritten. Without a draft the form is empty and works. Its cost counts for the task.
  - It says who can read the item. Where everyone on the internet can, the person ticks that this is all right.
  - A text that seems to hold a secret is refused.
  - The item is always assigned to the person, whatever "Work items on start" says. Otherwise the Implementer on a colleague's
    computer could start on it. This happens in the call that makes the item, not after it. `items.create` cannot do that yet, on
    either tracker. An item made of a finding stays given to nobody.

Afterwards:

- The task shows the item's title in every list. Branch, folder and terminals keep their name.
- "Work items on start" applies, as for a task that starts from the item. Not for a finished task: its item is left as it is.
- `.shellie/task.md` is written again with the item; notes in it stay. An agent that is running is not disturbed. It knows the item
  when its conversation starts again.
- The estimate is read, as at a start.
- A pull request that is made later has the item's title and link. One that exists is not changed, and the dialog says so.

**A wrong item** can be changed in the same dialog, with **Change work item…** in the task menu. It can also be taken off. The
dialog says that the earlier item keeps the state and person it has now. A task of the Implementer cannot be changed.

An item that another open task on this computer has is allowed. The dialog names that task.

## 4. Ask once, at Finish

Finish of a task without an item has a section **Work item**, before the pull request:

```
Work item
This task has none, so its hours and cost count for the project only.
( ) Pick one     ( ) Make one     ( ) No work item
```

- Nothing is chosen at first, and **Finish and clean up** waits for a choice. **No work item** is one click.
- It is not asked for a task that has no connection, was made from a dream, or is a bot's. These can still get one by the button.
- Discard does not ask.
- The item is made or linked first, then the pull request. So the pull request has its title and link.
- When something later in Finish fails, the item stays linked. **Retry** never makes a second one.
- When the tracker fails, Finish stops before anything is removed. The person can choose **No work item** and go on.

## 5. The cost moves along

- When a task gets another item, or none, every record of that task (level `task`, the same task id) gets the item and its
  project. All else in the record stays: time, tokens, price, billable, session.
- Only tasks whose item was changed this way are moved. Records of every other task stay frozen, also when a connection was
  renamed since. The task remembers it in an optional field that an older Shellie ignores.
- That field holds the place as it was at the link: organization, project and item. Each pass compares the task's records with
  it, so a crash halfway repairs itself, and a connection that is renamed later moves nothing.
- Changed records go to the cost server again under their own id, as a changed price does.
- Hours and bookings follow the task's item by themselves. Week, Sprint and the exports show them there.
- Records of bots, dreams and brains never move.
- A person who gives an item to a task with cost in an earlier calendar month reads before they confirm: "€3.10 of this is from
  December. An export of December will differ from one you made before."

**Always true:** the total of a period, its requests and its tokens are the same before and after.

## Constraints

- Works for Azure DevOps and GitHub, on macOS and Windows.
- Shellie's only AI use here is the draft, with the agents and subscription the person has.
- No item titles, texts or task names in telemetry.
- Words follow `docs/words.md`.
- The wiki pages Tasks, Sprint, Finish-and-pull-requests and AI-cost are corrected in the same pull requests.

## Order

Each is a pull request of its own and useful alone:

1. Find everything that is open (part 1).
2. A blank task without a name (part 2).
3. The cost moves along, and Give it a work item (parts 5 and 3 together, so no item is ever linked without its cost).
4. Ask once, at Finish (part 4).

## What has to be tested

- Totals before and after: none to an item, item to item, item to none, across a month's end, with a crash in between, and with a
  second task on the same item.
- A record already sent to the cost server is sent again once, under the same id.
- Finish that fails after the item was made, then Retry.
- For real on both test projects: find an unassigned backlog item and an issue that is not on the board, make an item from a
  task, and close it again.

## Left to the builder

- The names in the list, and where the code for them stands.
- How the picker and the form are shared between New task, the dialog, Finish and the Security auditor.
- Whether the draft asks the open tab first, as the pull request's does, or always runs in the background.
- Exact layout, within `docs/style.md`.
