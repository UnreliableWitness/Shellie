# What Codex may do, per task

Approved by the owner on 2027-01-02.

**Why.** Codex in a task has no network and cannot start Chromium. The only way around it was `--sandbox` in the repository's Codex command: hard to find, easy to put on the wrong repository, and it applies to every later task there.

## What a person sees

While a Codex tab is in front, the task bar has a button with the access, which opens a menu:

| Choice | In the menu |
| --- | --- |
| Normal | The task's folders. No network, unless your own Codex settings open it. |
| + Network | Downloads and local servers work too. Secret files stay closed. |
| Full access | Everything you can do on this computer, such as starting Chromium. Codex can read secret files. |

- Choosing one restarts the task's Codex tabs on their conversation. When Codex is busy, the menu asks first.
- The button is amber while access is full.
- An own start command that says what Codex may do wins. The button says so, and its menu leads to that setting.

**Goals.** Change access without losing the conversation; always see when it is full. **Not goals.** Bots and the brain's own work; other agents; access per tab. **Would be a failure:** full access that reaches a task nobody chose it for, or a button that says less than Codex may really do.

## Approaches

1. **On the task (chosen by the owner).** Ends with the task: Finish puts it back to Normal.
2. On the repository: that is how it ended up on the wrong one, and it stays on unseen.
3. Asked at New task: one more question that is rarely needed.

## How

- `Task.codexAccess` (`normal`, `network`, `full`; absent is normal).
- Network: the task's permissions in the Codex file get `network.enabled`. Full: the tab starts with `-c default_permissions=:danger-full-access`. The named permissions stay in the file, as older conversations ask for them.
- A switch goes through `codex resume <id>`, never `/resume`: only the first takes the new level (tried on Codex 0.180.0).

## Claude's calls

- Codex's own questions before risky steps stay as they are.
- With two Codex tabs in one folder Codex asks which conversation to go on with, as Restart does today.
