The **Changes** tab of a task shows what was changed since the task started. You read the diff, put comments on lines and send them to the agent. Use it before you open a pull request, or while the agent works.

![The Changes tab: a folder tree of three changed files on the left, the old and new version of one file side by side, an open comment under line 6, and a button at the top right to send one comment to Claude Code](https://raw.githubusercontent.com/UnreliableWitness/Shellie/main/docs/screenshots/changes.png)

## Review and send comments

1. Open the task and press **Changes**. The number on the tab is the number of changed files.
2. Pick a file, or press **j** and **k** to go through them.
3. Hover a line and press the **+** in the margin. For several lines, select them and press **c**.
4. Write what should change and press **Comment**.
5. When you have read everything, press **Send … comments to** the agent.

Shellie puts all open comments in the agent's terminal in one message, with the file, the lines and the code they are about, and shows you that terminal. With more than one agent tab, the arrow next to the button lets you choose.

Only agent tabs can get comments. Without one the button is off and says **Open an agent tab first**.

## What happens to a comment

| State | Means |
| --- | --- |
| **Open** | Not sent yet |
| **Sent** | Sent to an agent, with the time |
| **Code changed, probably addressed** | The lines changed after you sent it. Look if it is right, then resolve it. |
| **Code changed** | The lines changed before you sent it |
| **Resolved** | You closed it. **Reopen** brings it back. |

Shellie follows a comment when lines above it move. The **Comments** list on the left shows every comment of the task; press one to go to its line. You can write Markdown.

Comments stay in Shellie. They are not put on the pull request.

## Choose what to compare

| Choice | Shows |
| --- | --- |
| **All changes** | Everything since the task started, committed or not |
| **Uncommitted** | Only what is not committed yet |
| **Commits** | One commit. Shift-click a second one for a range. |

You write and see comments in **All changes** only.

With several repositories in the task, a menu beside these choices shows one repository or **All repos**. The number keys do the same.

## Read the diff

The **View** menu has three options, which Shellie remembers:

| Option | At first |
| --- | --- |
| **Side by side** | On |
| **Ignore whitespace** | Off |
| **Hide unchanged** | On |

Show the files as a tree or as a list with the two buttons above them. Lock files, `dist`, `*.min.js` and `*.map` files are folded under **Generated**. To fold more, name them under `review: collapse:` in the repository's setup. See [Repository setup](Repository-setup).

**Open file** opens the file in your editor, at the line you selected.

### Keys

| Key | Does |
| --- | --- |
| j / k | Next / previous file |
| n / p | Next / previous change |
| c | Comment on the selected lines |
| 1 to 9 | Show one repository of the task |
| 0 | Show all repositories |
| Ctrl+Enter or Cmd+Enter | Save the comment |
| Esc | Cancel the comment |

## Undo a file

Hover a file and press the arrow to discard its changes. Shellie asks first, because this cannot be undone:

- In **All changes** the file goes back to how it was at the start of the task.
- In **Uncommitted** only the uncommitted changes go.
- A new file is deleted from disk.

You cannot discard from **Commits**.

## Limits

- A file over 2 MB is not shown. Open it in your editor.
- Of a binary file you only see the size.
- The **Commits** menu lists at most 200 commits per repository.
- A file is marked when its added lines hold a stored secret value. Take the value out before you push. See [Secrets](Secrets).

## When something goes wrong

- **No changes since the task started.** The agent changed nothing, or worked in another folder. Press **Scan for other repos** in the task menu.
- **The changes could not be read.** Press **Try again**. The details say what git answered.
- **Finish or cancel the open comment first.** You have a comment with text that is not saved. Save or cancel it.

## See also

- [Terminals](Terminals)
- [Finish and pull requests](Finish-and-pull-requests)
- [Built-in bots](Built-in-bots), for the bot that reads pull requests
