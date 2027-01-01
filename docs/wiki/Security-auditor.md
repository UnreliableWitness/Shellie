The Security auditor is a bot that goes through your project's code, one part at a time, and looks for weak spots. What it finds goes to one person, on one computer. Use it as an extra pair of eyes beside your other security work, not in place of it.

## Turn it on

1. On the computer that should run it, open **Bots** in the sidebar and press **Add** at **Security auditor**.
2. Open it there, choose an agent and allow it.

One computer of the team runs it: the one where it was added, until someone takes it over. The others show **Not here**. It starts working when no other bot has work, or when you press **Run now**.

It does not practise and has no try, because it posts nothing.

## How it looks

1. **It makes a plan.** It divides the code into parts: some folders of one repository. There are at most 30 parts.
2. **It looks at one part at a time.** It reads the code and what the brain says about it.
3. **It tries to prove itself wrong.** A second read tries to refute each finding. What does not hold is left out.

The first round does one part a day. After that it looks **Every day**, **Every week** (the default) or **Every month**; you choose.

A look reports at most five new findings. When there is more, that part comes back. Each of the two reads stops after 15 minutes. A part that did not change since the last look is passed over, for at most 90 days.

In the table of parts you see what was looked at and when. You can give a part the weight **High**, **Normal** or **Low**, or press **Leave out**. Read the list of folders that are in no part: nobody looks at those.

## Findings

A finding says how serious it is (high, medium or low), where it is, **What could go wrong** and **How to fix it**. You answer it in one of these ways:

| Button | What happens |
| --- | --- |
| **Make work item…** (on GitHub: issue) | You read the text first and then make the item. You can also start the Implementer on it at once. |
| **This is fine…** | You say why. Keep the reason on this computer only, or save it in the brain as a decision. |
| **Copy as text** | For when you want to send it in another way. |

Everyone who can see your tracker can read a work item. In a public repository, that is everyone. Shellie warns you, but you decide: for a serious weak spot, choose a private way.

A finding stays open until the bot looks at that part again and no longer sees it. What you said is fine stands under **Answered**, and **Open again** brings it back. The bot can open it again itself when your reason no longer fits the code, or when the decision page is gone.

## Who can see the findings

Findings are kept only on the computer that runs the bot. They are not posted to the tracker, and colleagues do not see them. The brain gets a page only when you save a decision there. Make a work item for what you do not want to lose.

A colleague can press **Take over** to run the bot on their computer. They start with an empty list, because the findings do not move along.

## What it may do

- It reads the repositories and the brain.
- It has no web and cannot run commands, so it cannot attack or test a running app.
- It changes no code.

## Limits

- **It can miss things.** An empty list does not mean that your code is safe.
- It does not check whether the packages you use are old or have known weak spots. Use a tool made for that.
- It uses at most 5 000 000 tokens a day, apart from the limits of your other bots. You can change that; see [Budgets and limits](Budgets-and-limits).
- When your monthly budget or today's share is used, **Run now** waits too.
- It reads every part with the model you chose, so the code goes to that provider.

## See also

- [Bots](Bots)
- [Implementer](Implementer)
- [Privacy and security](Privacy-and-security)
- [Budgets and limits](Budgets-and-limits)
