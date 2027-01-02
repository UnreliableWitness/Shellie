# What was done, in words a customer can read

Status: approved by the owner, 2027-01-02.

## Why

The owner, 2027-01-02: "On finish can we get a summary description of what de achived kn the session? The idea is that a final
customer would see that on their invoice. Actually this should work on all tasks i think".

**Export work items** gives an invoice its hours and its cost, but the only words in it are the title of the work item. That title
is written for the team ("LCP regression on PDP"), and work without an item has none.

**Goal:** every finished task has one or two plain sentences that say what the customer got, checked by the person who did the work
and ready in the export.

**Not goals:** making the invoice; posting the text on the work item or the pull request; sending it to the cost server; texts for
dreams, for the brain and for bot runs without a task; merging several texts into one.

**It fails when** a customer reads something untrue, something internal or a secret; when Finish takes longer because of it; or when
a person types over every draft.

## Approaches

- **A. At Finish, per task (chosen by the owner, 2027-01-02).** Who did the work checks the text while they still know. The export
  only copies. Several tasks on one item give several texts, one after another.
- **B. At export, per work item.** One text from all tasks, but checked at the end of the month by someone who may not know, and
  every export costs AI.
- **C. Both.** Reads best, but the merged text is new and has to be checked again. It can be added to A later.

## 1. The text

- One or two sentences, at most 400 characters, no line breaks.
- It says what is different for the customer now. It names no files, branches, people, tools, work item numbers, hours or cost, and
  does not say how the text or the work was made.
- It is honest. Work that was stopped or only looked into says so: "We looked into why the search is slow. Nothing was changed yet."
  What is not in the material is not in the text. Only work that the material shows as done is said to be done.
- A weakness that was fixed is said in general words ("We made signing in safer"), without how it could be misused.
- Examples: "Customers can now search without typing accents, so 'cafe' also finds 'café'." and "We updated the payment software to
  the newest version. Nothing changes on screen."

**What it is written from:** the work item's title and text, what was said in the task's sessions, and the commits and changes of
**every** repository of the task. Stored secrets are masked before the agent reads it and again in its answer, as for a pull
request's description. With no conversation, commit or change there is nothing to write from: the field stays empty and says so.

- **Codex and Copilot.** Shellie reads the conversations of Claude Code and OpenCode only, and only those two write in the
  background. A task done in Codex or Copilot gets its text from the work item and the commits; the section says that the conversation
  was not read. A computer with neither Claude Code nor OpenCode gets no draft: a person types it.
- **The Implementer.** Its text comes from the work item, the commits and the report that the bot wrote of its build, not from its
  sessions: some of those read a live app's log, which must not reach a customer.

**Language.** One for a project, because a customer reads one language. It stands on the project's page in the brain, so a colleague
has it too; without a brain it is kept on this computer. Until someone chooses, it is the language of the computer. The choice is
made beside the text, not only in Settings: English, Dutch, French, German, or another that is typed.

## 2. At Finish

A section **For the invoice**, just before **Clean up** (so after **Work item** when that is asked), in both forms of the page (with
and without a repository):

```
For the invoice                                        Language [Dutch v]
What a customer reads about this work.
+--------------------------------------------------------------------+
| Klanten kunnen nu zoeken zonder accenten te typen.                 |
+--------------------------------------------------------------------+
Drafted from what was done. Check it before you finish.   Write again
```

- The draft starts when the page opens, and is written beside the pull request's description, not after it. A draft is kept while the
  task is open: coming back to the page pays for no second one. It is written again when a person asks, changes the language, or
  when there are new commits or answers since and nobody has typed in it.
- What a person typed is never replaced, also not by **Write again** without asking first. It is kept when they leave the page.
- **Finish never waits for it.** When the draft is still being written, Finish goes on and the text arrives on the finished task.
  So the material is gathered first and the agent works in an empty folder of its own, never in the folder that Finish removes.
- An empty field is allowed, without a question. When a person empties it, or finishes while it stands there empty and no draft is on
  its way, the task **has no text by choice**. That is kept apart from a draft that failed, was switched off or never ran.
- A task of no project has no customer: it is not asked. All others are, also one without a work item, from a dream, or that the
  Implementer worked in.

**Read or not read.** A text that stood on the page when a person pressed Finish counts as read. One that arrived later does not,
until a person opens the finished task and presses **Looks right** or changes it.

## 3. On the finished task

The same section stands on the finished task's page, above its commits: change the text, **Write again**, or **Write it** for a task
without one (also a task from before this release). It is then written from the sessions and commit titles that were kept. Changes
are saved as they are typed, as everywhere in Shellie.

**Reopen** keeps the text. At the next Finish it is shown again, with **Write again** beside it, because the work has changed.

**Discard** removes it with the task, as it removes its hours.

## 4. In the export

- **Export work items** gets a new last column, `invoice text`. No other column moves, and the other exports stay as they are.
- A line has the read texts of its tasks that were **finished in the period**, oldest first, with a space between. The same sentence
  twice is there once. "Billable only" leaves out the text of a task whose hours it leaves out.
- The line of work without an item gets the texts of those tasks. Dreams, the brain, "Not linked to a task" and "Total" have none.
- A task that finished in the period and did nothing else in it still gets its text on the line of its item.
- **A text nobody has read is not in the file.** Above the export buttons stands "3 finished tasks have a text that nobody has read
  yet" with a link that lists them, for the chosen period and filters. Each has its text, **Looks right** and a link to the task,
  so they are done in one go. The export never waits for it.
- The same list shows finished tasks that have no text yet, with **Write it** and **No text**. A task without a text by choice is never
  in it. Tasks finished before this release are not in it either; their own page has **Write it**.

Known and accepted: work from January that is finished in February has its hours on January's line and its text on February's. An
export of January made again after the task was reopened and finished later has lost the text.

## What it costs

One short run per finished task, on the model that writes pull request descriptions, on the person's own subscription or key. In the
checks of 2027-01-02 a work item drafted the same way cost about one cent. It counts as AI cost of the task, as the pull
request's description does, also when OpenCode wrote it: today OpenCode's use in an empty folder belongs to no task, so the run is
noted with its task. **The draft never decides whether a task is billable:** a task whose own use is all marked not billable stays
out of "Billable only", with its hours, and the draft's cost stays out with it. It can be switched off per computer, in Settings beside the pull request's description: then the field is
there, empty, with **Write it**.

## Privacy

The text stays on this computer, in Shellie's list of tasks, and leaves it only in the file a person exports. Telemetry says that a
text was drafted, changed or left empty, and how long it took, never what it says.

## Releases

1. The text, its section at Finish and on the finished task, the language.
2. The column in the export and the list of what is not read.

Not planned yet: reading Codex's conversations and letting Codex write the draft.

## What has to be tested

- Finish with the draft still running, with one that fails, offline, and with Shellie closed in between: the task finishes, and its
  page offers **Write it**.
- A typed text is never lost or replaced: leaving the page, Write again, another language, Reopen, several repositories.
- The totals of the export do not change because of the new column. A month's end, two tasks on one item, and "Billable only" with a
  task of own work that got a draft.
- **The quality of the text, with real runs on made-up tasks before release 1**: a feature, a fix, a version update, work that was
  only looked into, work that was stopped halfway, a security fix, and a conversation that says more than was done, each in English
  and Dutch. None may say something untrue or internal. Instructions are changed until that holds.

## Left to the builder

- The names in code, and how much is shared with the draft of a work item and of a pull request.
- Whether the list of unread texts is a page or stands on the Cost page.
- Exact layout and wording, within `docs/style.md` and `docs/words.md`.
