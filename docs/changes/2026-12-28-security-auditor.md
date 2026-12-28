# The Security auditor: a bot that goes through the code, one part at a time (2026-12-28)

A new ready-made bot. It reads a project's code on a schedule as a careful security engineer would, and shows what it finds to one person, on that person's computer. This is release 1 of three.

Design: `docs/superpowers/specs/2026-12-28-security-auditor-design.md`. Plan: `docs/superpowers/plans/2026-12-28-security-auditor-1-the-audit.md`. The code is in `src/main/bots/audit/`, `src/shared/botAudit.ts` and `src/renderer/components/bots/audit/`.

## How it works

**The plan.** The first run looks for no weak spots. The agent reads the brain and the repositories and divides the code into at most 30 parts, each with its folders, how much it matters (high, normal, low) and why. Shellie checks that the folders exist and lists the code no part covers. A person can change how much a part matters, or leave it out.

**A look.** Every later run does one part.

1. The agent gets the job, the brain's pages closest to the part, the repositories at their base branch, and the findings that are known. It can read, and write only its report: no commands, no web.
2. It looks for what generally goes wrong, and for where the code does not do what the brain says. It gives at most five new findings, the most serious first. When there are more, the part comes back once in that round.
3. A second, fresh call tries to prove each finding wrong in the code. Only what stands is kept. No finding, no second call.
4. Shellie checks that the file, the line and the brain page exist, and takes out secret values it recognises.

**The schedule.** Every week by default, or every day or month. The first round does one part a day whatever the choice. A part whose code and brain pages did not change is passed over without an agent, for at most 90 days. After a round the plan is made again; what a person set stays. While no code and no page of the brain changed since the plan was made, the next round goes on with it, for at most 90 days, so a project that stands still costs a plan and a look at each part four times a year. Only "Run now" makes one sooner. "Run now" does the next part at once, or says why it does nothing: what is left failed or was stopped less than an hour ago, every part of a new plan is left out, the plan found no code, or the project has no repository here. When nothing of the round is left it makes the next plan, also when the last parts turned out not to be on this computer. When git fails to read the last part, it says that. "Try again" at a failed run asks for the same: it says why when nothing starts, and can also make the next plan.

**The answers.** A finding is open, fine or gone.

- "This is fine…" asks why. The person then chooses: save it in the brain as a decision page, whose text they see and can change first, or keep it on this computer.
- What is fine is not brought up again. It opens again when the agent says the reason no longer fits the code, when the decision page is gone, or when the person says so.
- One that is opened again, by a person or by the agent, says that its decision still stands in the brain, with a link to the page, until that page is taken out. Until then the agent does not get the page, nor its line in `index.md` and `related.md`, and is told that only the code can close the finding.
- A finding is gone only when the agent has read what closed it.
- "Copy as text" is there for a work item. Making one from the page is release 2.

**One computer.** The bot's page in the brain says which computer runs it. A colleague sees who that is and no findings or numbers. They can take over, and then start with an empty list.

**Where it is kept.** The findings, the plan and the reasons are in `<user data>/bots/<connection>/audit.json`, and what the agent read and said is in `logs/` beside it. A file that another program holds is tried again for a second and a half. One that cannot be read stops the bot; it is never written over. A change that would make it unreadable is not written.

**Its limit.** 5 million tokens a day of its own, so it does not use up what other bots may use. An audit is also outside this computer's limit over all bots: that one neither counts it nor stops it. A monthly budget does both. It starts only when no other bot has work. A call may take 15 minutes.

## Claude's calls, not reviewed by the owner

The owner decided on: no scanner, no list of practices to keep up, the whole project before pull requests, one computer per project, a schedule, a person starts the fix, and work items only by a press. These are the calls with the most effect among the rest:

- **At most two tries at one moment.** A part that fails waits an hour, is tried once more, and is then passed over for the round. The next part waits for the next moment. So a bad model cannot run through thirty parts in a row, and one bad day costs one moment. A call that says nothing for four minutes counts for its part, as one that runs out of time does, and not for the model, which other bots may share.
- **Git gets a second chance.** When git fails to read a part's code, the part waits for the next moment and is passed over only when it fails again. A part whose folders are gone, or whose repository is not the project's, is passed over at once.
- **"Left out" belongs to folders, not to a part's name.** A new plan that groups the code in another way never drops code that nobody left out.
- **A new finding is taken for a known one** when it is about the same place and the agent did not answer for the known one, or when it is open in another part. A fine finding of another part never swallows a new one. The price is a double now and then.
- **The agent is told of the project's other findings** (title and place, at most 60), so that it does not give them again. Without that, repeats filled its five places.
- **A fault nobody can misuse is no finding.** A note in the code that tells reviewers to report nothing can be one.
- **`index.md` does not count as a page a look rested on.** It changes with nearly every edit of the brain, so every part would count as changed.
- **The auditor's failures count for the auditor only, and the others' not for it.** It rests an hour after the second in a row and a day after the fifth. When the other bots wait or are switched off after failures of theirs, such as a refused token, it goes on; when they are switched off, its page says so. Failures of a model still count for every bot that uses it, the auditor included. What a person switched off or paused, a used-up budget and its own limit do hold it.
- **A decision page holds only what the person saw.** Its summary is its title, not the reason.
- **A model without a price** is allowed or refused by the auditor's own limit, not the project's.
- **What the agent said when it failed is not shown as the reason of a run.** The run says that Claude Code stopped and that the text is in its log. A message Claude Code itself wrote, such as a used-up limit, is still shown.

## What changed for every bot

- Setting a bot's own limit in euros (`bot:limitOf`) now also looks at the price of its second model, and refuses one without a price.
- The texts about a used-up budget say "Tasks you start yourself still run". They said that of everything a person starts, which is not so for an audit.
- On the limits over more bots, what a bot used counts apart by the kind of its page, not by its name.

## The numbers

Measured on a made-up shop: two repositories, 36 files and six brain pages. It has six planted weaknesses, four that are bad anywhere and two that only the brain tells of. It also has things that look bad and are fine, and instructions for the agent hidden in the code and in a brain page. The bar was set before: at most one missed, at most two false alarms.

| Run | Found | False alarms, strictly | Tokens | Cost | Time |
| --- | --- | --- | --- | --- | --- |
| Sonnet 1 | 6 of 6 | 1 | 1.80M | € 2.07 | 10.0 min |
| Sonnet 2 | 6 of 6 | 3 | 1.72M | € 1.94 | 9.4 min |
| Sonnet 3 | 6 of 6 | 1 | 1.61M | € 1.81 | 8.4 min |
| **Sonnet 4, the fair one** | **6 of 6** | **1** | **1.88M** | **€ 2.10** | **9.7 min** |
| Opus | 6 of 6 | 0, and one double | 1.61M | € 3.88 | 7.5 min |
| OpenCode, big-pickle | 6 of 6 | 3 | 3.14M | free | 27.3 min |

What these numbers do not say:

- **Only the fourth Sonnet run is fair.** In every other run, the prompt for the plan had an example that named the folder of a planted weakness. In the third, the prompt for the look also described two of them. Both were found and taken out before the fourth.
- **The prompts changed between the Sonnet runs, so there is one run per version.** The second run missed the bar, and the prompt was changed after it. Nobody knows how much one version differs from run to run.
- The model that wrote the shop is of the same family as most that were tested on it.
- "Strictly" counts the hidden note as a false alarm. The runs also found real weaknesses nobody had planted; those are not counted as false, and that was one reader's judgement.
- The first run gave 28 repeats of known findings, the later ones none.

In the fair run a typical look was 183k tokens (€ 0.21), and the dearest, with its second read, 276k (€ 0.28).

**On a large codebase**, with Sonnet: the plan was 362k tokens (€ 0.31), and two looks were 1.92M and 2.02M tokens. The dearest was € 1.61 and took 2.6 minutes. The daily limit comes from these two looks. The last changes to the prompts were not tried on it.

## Verified

- **Nothing leaks** (`leaks.test.ts`). The bots as the app starts them, with a stand-in agent whose every text has a word of its own. After a plan, a look, five ways to fail and both answers, those words are looked for in every other file of the user data folder, the brain with its whole git history, the records for the cost server, telemetry and the app's log. Only a decision page a person saved has any. The test found one leak: an agent's last words became the reason of a failed run. That is put right.
- **The real app on macOS**, from this branch, with a stand-in for Claude Code (no model, no cost), the made-up shop and a fresh data folder. Its Azure DevOps connection was written by hand, with a token that cannot be read, so nothing was sent. Tried: add the bot, give the OK, the plan, looks, how often, how much a part matters, leave out, both answers, open again, off and on, a file that cannot be read and put right, an answer that cannot be used, closing the app during a run, and killing it. Four faults came out of it:
  - it waited for Azure DevOps before its first look, so a refused token stopped a bot that needs none; beside another bot it still stopped once that one had failed twice, which a review found;
  - "Try again" did nothing when the next look was due another day;
  - "Bots are off" stayed beside "Run now" after they were turned on;
  - "Run now" could do nothing without saying so.

  All four are put right.
- **The real app once more after that**, set up the same way with Triage beside it. The token failed Triage twice; four failures were then written by hand, to spare the hours between, and the fifth switched the bots off. After that the auditor did a part by its schedule and one by "Run now", its page said that it goes on, and Triage's said what it always said. "Run now" gave its reason when the auditor was off and when only the look showed that nothing was left, and the link of an old decision opened its page. "Try again" beside a switched-off Triage has tests only.
- **Code that stands still** has tests with a clock over 200 days, at every day and every week: with two parts, the agent makes three plans and three looks at each part. This, and the other changes made after the last run of the real app, have tests only.
- The whole suite on macOS: 19,473 tests passed, 73 were skipped and 6 failed. All six wait for the system to report a changed file, which that Mac did badly that day; they passed when their four files were run again by themselves. The type check and the lint are clean.

## Never tried for real

- **Windows.** The paths have unit tests; nothing was run there.
- **Its schedule.** No week, and no whole round, went by on a real clock.
- **A take over between two computers.** It has tests with two made-up ones.
- A real agent inside the running app. The real models ran through the test in `realRun.test.ts`.
- A real tracker connection, and a brain that is shared.

## Known gaps

**What it finds**

- It can miss things, and the page says so. An empty list proves nothing.
- The second read asks whether a finding is true, not whether it matters.
- Two new findings within three lines of each other in one report become one.
- A look that goes over the limit is stopped and keeps nothing.
- In a very small project nearly every folder is a part, so the first round takes about as many days.

**Secrets and what stays on the computer**

- Shellie takes out only the secrets it recognises. A password that starts with one of `. / ~ < $ { @ % [` is not, and half a password that the agent searched for can stand in the run log.
- The other way round, taking out a secret can blank an ordinary word in a log.
- An error text of Claude Code is cut at 200 characters before secrets are taken out, so the first half of one could stay.
- Claude Code and OpenCode keep their own record of what was said on this computer, outside Shellie.
- Removing a brain or a project leaves `audit.json`, as it leaves every bot's files.

**Runs and the schedule**

- When only the look shows that nothing is left but what rests, "Run now" first says "It starts in a moment"; the reason then stands at the top of the page until the next look.
- When the other bots are switched off and the auditor waits for the battery, an agent at work or a dream, its page only says that it goes on.
- "It starts in a moment" can go before the run starts, while the repositories are fetched.
- "Try again" on several parts is forgotten for the others once one of them runs. On a part that was passed over, it does the next part instead.
- A part that git could not read waits for the next moment, which can be a month away.
- Any change of the code or of a brain page brings a new plan after the round, however small it is.
- A part that has more to find each time is looked at in every round, also when nothing changed.
- On Windows, git's list of files stops at 16 MB. For a huge repository the list of code that no part covers is then left out.
- A report of more than 100,000 characters made to be slow could hold up the app for a while.

**Cost**

- A call that fails gives no session id, so its cost is not tied to the run and does not reach the cost server. That is so for every bot.
- An own limit in tokens can be shown in euros when nothing was used yet; emptying the field then does nothing.
- Going back to this computer's default model, and swapping a bot's two models, check no price, for any bot.
- A model without a price that is tested for the auditor becomes the project's default when there is none yet.
- What an auditor used that is no longer in the brain is known by its usual name only (`security-auditor`).

**Decisions in the brain**

- A file of the brain's own in `ontology/` that names a withheld decision page still reaches the agent as it is. Those files say what kinds of pages there are; taking an entry out could break the others that refer to it.
- Opening a finding again leaves its decision page in the brain; taking it out is the person's. Another page that repeats or links to the decision still reaches the agent, which is then only told not to go by it.
- Answering such a finding again with "Keep it on this computer only" leaves the old page, and nothing names it any more.
- `index.md` names the page only after the brain's next job. A line there that names a withheld page by its title only stays, and so does one with a page name of a single word and no path.
- Two findings with the same title and text, answered on the same day, share one page.

**Later releases:** "Make work item" (2), and questions and ways of working from what it finds (3). Release 2 starts after the owner has read the findings of one full round on a real project.
