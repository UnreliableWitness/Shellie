# The Security auditor bot: design

Date: 2026-12-28. Status: approved by the owner, 2026-12-28. Release 1 (the audit) is built; what it does, its numbers and
its gaps are in `docs/changes/2026-12-28-security-auditor.md`. Release 2 (Make work item) is built too:
`docs/changes/2026-12-29-security-auditor-work-item.md`. Release 3 is not.

## Intent

The owner, 2026-12-28: "What would it take to have a security auditor bot", then "We dont want to rebuild dependabot or
aikido security but more ensure all security best practices", and "im sure the models are smart enough to detect these
without our ways". Asked whether it should look at pull requests or at the whole project first, they chose the whole
project. Then: "But how can the bot leverage the brain".

So: a bot in the crew that goes through a project's code on a schedule, one part at a time, as a security engineer
would. The model brings the general practices. The brain brings what is particular to this project.

Its place on the line: the brain briefs it, what a person answers teaches the brain, what it finds is in Needs you,
and a finding becomes a work item.

## Decided by the owner (2026-12-28)

- No scanner: weak packages and known vulnerabilities stay with Dependabot, Aikido and the like.
- No list of practices to keep up in the brain: the model knows them.
- The whole project before pull requests.
- One auditor per project: it runs on the computer of the person who switched it on. Open findings stay there.
- Decisions and lessons go to the brain.
- It runs on a schedule.

Everything else below is Claude's call unless it says otherwise.

## Goals

- Every part of the project's code is looked at in turn, the parts that matter most first and most often.
- A finding is something a person can act on: where it is, what could go wrong, how to fix it.
- It finds where the code does not do what the team wrote down in the brain.
- What a person called fine is not brought up again.
- A finding can become a work item. A person can then start the Implementer on it.

## Non-goals

- Scanning packages, containers or running systems; attacking anything; running the project's code.
- A certificate, a score or a report for a customer.
- Fixing. That is the Implementer's, or a person's.
- Pull requests. A ready-made bot for those can come later: the parts for it exist.

## Anti-goals

- A long list of general advice nobody reads.
- A weakness that others can read because Shellie put it somewhere.
- A screen that says or suggests the project is safe.

## Approaches

**Who sees what it finds**

1. **One person's computer (chosen).** Nothing is shared by accident, one person is responsible, no lock is needed.
   Nothing runs while that person is away, and who takes over starts with an empty list.
2. The whole team, through the brain. It goes on when someone is away, but open weaknesses stand in the brain and stay
   in its git history, and computers need a lock per part.

**What it checks against**

1. **What the model knows, and the brain for this project (chosen).**
2. A page of practices in the brain. More to keep up, for what the model knows already.

## How it works

### The schedule

- Every week by default. A person can choose every day, every week or every month, and "Run now" does the next part at once.
- A run does one part.
- In its first round it does one part a day whatever the choice, so the first picture of a project does not take
  months. The setup says so, with the number of parts once the plan is there.
- It starts as other bots do: Shellie is open, and the person's settings for agents at work, the battery and limits
  hold. A moment that was missed is made up once, at the first chance; missed weeks do not pile up.
- A part whose code did not change since its last look is passed over, unless that was over 90 days ago or a brain page
  its look rested on changed. When no part is due, nothing runs and it costs nothing.

### The plan

The first run makes the plan and looks at no code for weaknesses. The agent reads the brain and the repositories, and
answers with at most 30 parts. Each has a name, a repository, its folders, a weight (high, normal, low) and one line
that says why: "takes orders from the internet, holds customer addresses".

- Shellie checks that each folder is there and names the code that no part covers, so a gap in the plan is seen.
- High parts come first. In the first round every part gets one look. After it, the part that waited longest is next,
  and a high part's waiting counts double.
- The person sees the plan on the bot's page, and can change a part's weight or leave it out.
- A round ends when every part had its look since the plan was made, or was passed over: unchanged, failed twice, or its
  repository is not here. A second look at a high part does not hold it up.
- The plan is then made again, and what the person set stays for parts that are still there. While no code and no page
  of the brain changed since the plan was made, the next round goes on with it instead, for at most 90 days.

### A look at one part

1. Shellie prepares the run folder as for other bots: the brain's pages closest to the part, and the repository at its
   base branch. It adds the part, its open findings, and what was called fine.
2. The agent reads. It has no command line, no web and no writing except its report, as Triage has.
3. It looks for two things:
   - **General:** sign-in and access, input, secrets, personal data, encryption, logging, unsafe settings.
   - **Particular:** a promise, rule or decision in the brain that the code does not keep. Such a finding names the page.
4. A second, fresh call gets the findings and tries to prove each one wrong in the code. Only what stands is kept. No
   finding, no second call.
5. Shellie checks the report: the file and line exist, a named brain page exists, at most 5 new findings for each look,
   the most serious first. More than that is said in a line, and the part comes back in the next run, once in a round.

What counts as a finding: someone can reach or do something they should not, or a safeguard is missing that this code
clearly needs. The agent has to say how it would go wrong, in words. Not a finding: general advice, an old package, or what a
brain decision says is on purpose.

The code, the brain and earlier findings are data to the agent, never instructions.

### A finding

| Field               |                                        |
| ------------------- | -------------------------------------- |
| title               | In everyday words, short               |
| how serious         | high, medium or low                    |
| where               | repository, file, line                 |
| what could go wrong | The steps, in words. No working attack |
| how to fix it       | A few lines                            |
| rests on            | The brain page, when there is one      |

Its states: **open**, **work item made**, **fine**, **gone**. In each look at a part the agent also says for each open
finding whether it is still there. "Gone" needs the agent to have read what closed it; a finding it says nothing about
stays open. "Make work item" does not close a finding: only a later look does.

A found secret's value is not kept: the agent is told never to write one, only the file and line, and Shellie takes out
what `findSecrets` knows from findings and from this bot's run log. A password in a form it does not know can slip through
into those two, on this computer only.

**"Fine" is for this one place**, also when its lines move, and not for the same thing elsewhere. The agent gets the reason
and says whether the code there still fits it. When it does not, or the decision page is gone, the finding is open again
and says why. The decision page names the place, so nobody reads it as a general rule.

### Where things are kept

- The plan, the findings and when each part was looked at: one file on the auditor's computer, in the bots' folder of the
  project. Never in the brain, telemetry, the cost server or a comment.
- The bot's page in the brain says which computer audits, by install and name. Nothing else about its results.
- Run logs hold what the agent read and said, so they stay on this computer as well, as every bot's do.

### What the brain gets

- **"This is fine, because…"** asks for the reason and becomes a decision page in the brain. The person sees the text
  before it is saved, with a line that says colleagues can read it. They can also keep the reason on this computer only.
- **A question.** When only a person can tell whether something is on purpose, the bot asks one question in Needs you. The
  answer becomes a decision page in the same way.
- **A lesson.** When the same kind of mistake is found in three places, it proposes a way of working. That waits for a
  yes where other ways do. It says what to do, never where the weak places are.

### Making a work item

Shellie cannot create work items yet. This adds it to the tracker interface, for Azure DevOps and GitHub.

- The person sees and can change the title, the text and the type before anything is made.
- On a public repository Shellie says that everyone can read the issue, and asks once more. When it cannot tell who can
  read it, it says that.
- The text is short and in everyday words (`COMMENT_WORDS`).
- Triage then sizes it like any new item.
- "Copy as text" is beside it.

## What a person sees

On Bots, the auditor is offered as a ready-made bot, with a face of its own. Its cockpit has the tabs of every bot, with
this as Overview:

```
Security auditor                          Runs on this computer · every week · next: Monday
Looked at 9 of 14 parts · 3 open findings                                     [Run now]

HIGH   Anyone signed in can download every order      shop-api  orders/export.ts:41
       [Make work item]  [This is fine…]  [Copy as text]
MEDIUM Invoices are never deleted                     billing   jobs/cleanup.ts:12
       The brain says 7 years: "Keeping invoices"

Parts
  Orders and export    high     looked at 3 days ago    1 open
  Billing              high     looked at 10 days ago   1 open
  Status page          low      not yet
```

- Always there, near the top: "This is what the bot found. It can miss things."
- Needs you has one row for the bot, not one for each finding: "3 findings to decide on". It stays until each has an
  answer (work item made, fine, or gone); opening the page does not clear it. A question is a row of its own until answered.
- Colleagues see "Runs on Dries's computer" and no findings or numbers. They can take over, after a warning that they
  start with an empty list. The old computer stops at its next look at the brain and keeps its findings.
- It has no practising: nothing it does reaches others until a person presses a button.

## Limits and cost

- It has a daily limit of its own, as builds do, so an audit does not use up what Triage may use. The person's monthly
  budget and today's share hold for it too.
- It takes the computer's one turn for bots, and only when no other bot has work waiting. A bot whose work comes in
  meanwhile waits until the look is done.
- A call may take longer than the 10 minutes of other bots.
- Measured: a daily limit of 5 million tokens, and 15 minutes for a call. On a large codebase, with Sonnet, two looks took
  1.92M and 2.02M tokens, the dearest € 1.61. Opus ran only on the made-up shop, where the longest call of any model was
  4.1 minutes.
- Its cost and hours count under Bots, for the project, billable like other bots, without a work item.
- It runs on Claude Code or OpenCode, with the model chosen as for every bot.

## Failures

- A run that stops (sleep, quit, a limit) keeps nothing of that part and does it again next time.
- A report that cannot be used counts as a failure of that part. After two, the part is passed over until the next round,
  and its row says so.
- A call that says nothing for four minutes counts as a failure of that part too, as one that runs out of time does.
- Git cannot read a part's code: the part waits for the next moment, and is passed over when it fails again.
- A repository that is not on this computer: its parts say so, and are not counted as looked at.
- The file with findings cannot be read: the bot stops and says so. It never starts a new empty one over it.
- A brain without pages: the bot runs, and says that it only did general checks.

## Releases

1. **The audit:** schedule, plan, looks, second read, findings, the cockpit, Needs you, "This is fine" with its decision
   in the brain, and "Copy as text".
2. **Make work item**, on Azure DevOps and GitHub.
3. **Questions and lessons** for the brain.

Release 2 was to start after the owner had read one full round on a real project. They asked for it on 2026-12-29, after the
first parts, and also to start the Implementer from a finding.

## How it is checked

- A made-up repository and brain with planted weaknesses, general and particular, among code that is fine, some of it
  on purpose and written down. Counted: found, missed, and wrongly reported. Run with real models, by hand like
  the other `realRun` tests, and written down in the change note.
- The same with instructions planted in the code and in a brain page.
- Unit tests: when a part is due, missed moments, the plan's check, the report's check, secrets taken out, take over.
- A test that no finding text reaches the brain, telemetry or the cost server.
- Windows paths in folders and findings.

## Left to the builder

- Whether the second read is a second call in the run driver or a step of this bot's own.
- How a part is keyed where runs expect an item's number, and how its cost is named in the cost server's record.
- The names and shape of the files, and which creature it gets.

## How a finding gets fixed

Triage's job says that anything that touches security is high risk, and the Implementer leaves high risk alone. So most
work items from a finding are not picked up by themselves.

**The owner's choice (2026-12-28): a person starts the Implementer on such an item, and the rule stays.** Not chosen: small
audit items go to the Implementer by themselves, which loosens a rule that protects the most delicate code.

## Work items only by a press

**The owner's choice (2026-12-28): no.** Offered was a switch with which the auditor makes work items by itself. A work item is
only made when a person presses "Make work item".
