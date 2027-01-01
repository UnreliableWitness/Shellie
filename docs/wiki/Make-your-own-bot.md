You can describe a small job in your own words and let a bot do it each time something happens in your project. Make one when you notice that you keep saying the same thing on work items or pull requests. Read [Bots](Bots) first for how bots run.

## Make it

Open **Bots** and press **New bot**. You answer five questions:

1. **What should it do?** Write it as you would tell a new colleague. For example: "Point out work items that have no acceptance criteria." Then press **Fill in the rest for me**: an agent proposes the other answers, and you correct them. This needs an agent, chosen under question 5.
2. **When should it start?** Choose one of the five in the table below.
3. **What may it read?** Give it only what the job needs.
4. **What does it write?** A comment, tags, or what fits the start you chose.
5. **Which agent runs it on this computer?** Claude Code, OpenCode or Codex, and a model.

Beside the questions you give it a **Name** and a face. **Your bot in one sentence** reads your answers back to you. If that sentence is not what you meant, change the answers.

Then press one of these:

- **Try it on a real item**: choose an item and see what the bot would write. Nothing is posted.
- **Add it, practising**: the bot goes into the brain, for the team. It works, but posts nothing yet.

Until you add it, the draft is only on this computer.

## What a bot can start on, read and write

| Starts on | Always reads | May also read | Writes |
| --- | --- | --- | --- |
| A new work item | work items | the brain, the code | a comment, tags |
| A closed work item | work items | the brain, the code, pull requests | a comment, tags |
| A pull request | pull requests | the brain, the code, work items | comments on the pull request |
| A merged pull request | pull requests, the project's wiki | the brain, the code, work items | a change in the project's wiki |
| A failed build | the build's log, the code | the brain | a fix that waits for you |

There is no start on a schedule, and no start on a comment.

## From draft to live

1. Try it on three or four items that you know well. Include one where it should say nothing.
2. Is it off? Change the job and press **Run again**.
3. Add it. It practises on what really comes in.
4. Judge its runs with **Right** or **Off**.
5. Press **Go live for the team**. Each colleague allows it before it runs on their computer.

## Write a good job

- **One job.** Two jobs are two bots.
- **Say when it must keep quiet.** "Say nothing when the criteria are there." A bot that always says something is soon ignored.
- **Say what good looks like.** Give an example of a comment you would want to read.
- **Point to the brain.** When the rule is on a page there, name the page. Do not copy it into the job.
- **Ask for facts.** "Name the file and the line" works better than "be precise".

## Change it later

Open the bot, go to **The job** and press **Edit the job**. You can also say in a sentence what should be different; the agent makes a draft that you can try first. Press **Save for the team** when it is good.

When you change only the words of the job, nobody has to allow the bot again. When you change what it starts on, reads, writes or which tags it sets, every colleague is asked again.

## Limits

- A comment has at most 1500 characters and five points.
- A bot has at most 12 tags of its own and sets at most three in one run. A tag has lowercase letters, digits and dashes, at most 30 characters.
- Some tags belong to Shellie's own bots, such as `size-` and `risk-` tags. You cannot use those.
- Your bot has no web, cannot run commands, and cannot change a field, a state or who has an item.
- It cannot merge, approve or vote.
- It handles only what was made after it was added. Use **Try it now** for something older.

## When it does not do what you want

- **It says too much.** Write in the job when it must say nothing, and try again on an item where it should be quiet.
- **It misses what the team knows.** Look on the run page under **What it opened**. Is the page not there? Allow the brain, or name the page in the job.
- **It does not start.** Look at its state on the **Bots** page. **Needs your OK** and **Choose an agent** both wait for you.

## See also

- [Bots](Bots)
- [Built-in bots](Built-in-bots)
- [The brain](The-brain)
- [Ways of working](Ways-of-working)
