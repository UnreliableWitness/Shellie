Agents do much of the work on Shellie itself. They read new issues, fix them, review each other's pull requests and merge what is safe. This page says what they do with your issue or pull request, and where a person decides.

These agents run on GitHub Actions for this repository only. They are not the [bots](Bots) that you use in the app.

## From issue to release

```mermaid
flowchart LR
    I["New issue"] --> T["Triage"]
    T -->|unclear| Q["Questions<br/>to you"]
    Q --> T
    T -->|needs a decision| O["The owner"]
    O --> B
    T -->|clear| B["Implement"]
    B --> P["Pull request"]
    P --> R["Review and CI"]
    R -->|problems| F["Fix"]
    F --> R
    R -->|risky| V["Verify"]
    V -->|open question| O2["The owner"]
    R -->|fine| M["Merge"]
    V -->|passed| M
    O2 --> M
    M --> N["Release,<br/>and a comment to you"]
```

| Step | What happens |
| --- | --- |
| Triage | Reads the issue and the code. It asks you questions, or writes what has to be done. It changes no code. |
| Implement | Writes a failing test, then the fix and a change note. Another job checks the result and opens the pull request. |
| Review | A fresh agent reads every new version of the pull request. It never saw how the first one reasoned. |
| Fix | Works on failed checks, review findings, comments and conflicts. After three rounds it stops and asks the owner. |
| Verify | For a pull request that is held because of its risk or size: runs the tests, tries what it is held for, and starts the app. On macOS only; CI covers Windows. |
| Merge | Only under the rules below. |
| Notify | Comments on the issue when a version has the fix, and closes it. |

Most steps start as soon as something happens, such as a new comment. A schedule of every 15 minutes catches what was missed. GitHub can be late with it.

## When you open an issue

1. Choose a form: **Something doesn't work** or **Idea or wish**. A blank issue is fine too.
2. The agents only read text from people the owner has listed. If you are not on that list, your issue gets the label `agent:awaiting-approval` and waits until the owner approves it.
3. After that, triage answers in one comment, which it keeps up to date.
4. When it asks something, answer in a comment. There is a reminder after 14 days. After 21 days without an answer the agents can read, the issue is closed.

The owner's approval covers the text of your issue, not your later comments. When you are not on the list, the agents do not read your answer, and a person has to pass it on. So put everything you know in the issue itself.

**Want to fix it yourself?** Say so in the issue and ask to have it assigned to you. The agents leave an assigned issue alone. They also do that when this repository has a branch named `issues/<number>-<topic>`, or when someone on the owner's list has an open pull request with the issue's number, such as `#12`, in its title. A branch in a fork does not count.

## Where a person decides

The owner decides when:

- triage needs a decision (`agent:needs-owner`);
- an agent wrote the issue from app telemetry;
- a pull request touches files that only the owner may approve: dependencies, updates, secrets, the cost ledger and cost server, data migration, and the settings of build, lint and the agents;
- the fixer has given up;
- an agent wants to add a rule to its own instructions.

Some files an agent may not change at all: the workflows, the agents' own scripts and instructions, and everything that builds, signs or releases the app. A pull request of an agent that touches one is refused.

## When an agent's pull request merges by itself

The owner can switch merging off as a whole. When it is on, all of this must be true for the newest commit:

- the three checks are green: `test (macos-latest)`, `test (windows-latest)` and `windows-installer`;
- the review found nothing that blocks;
- the last CI run of `main` is green;
- nobody put it on hold, and the owner has no open request for changes.

And one of these:

- it is low risk, at most 400 changed lines, and touches no file that only the owner may approve;
- the owner approved it;
- the verifier passed it;
- the verifier had an open question, the pull request named a merge date, and nobody objected for 48 hours.

The verifier and the 48 hours never apply to files that only the owner may approve. A failed verification ends the 48-hour rule for that pull request.

Every merge says in the pull request why it was allowed.

## Pull requests by people and by Dependabot

Agents do not review, fix or merge a person's pull request. A person does that.

Dependabot proposes updates of dependencies every week. Small ones merge when CI is green. Major ones, and updates of GitHub Actions, wait for the owner.

## Every night and every week

| When (UTC) | What | Result |
| --- | --- | --- |
| Every night, 03:27 | Health: looks in the app's anonymous telemetry for new or growing problems | At most 3 issues, which wait for the owner |
| | Simplify: looks for simpler code in what was merged since the last night | At most 2 issues |
| Sunday, 00:17 | Look back: how did the agents' own work end? | At most 3 new rules, in one pull request that only the owner merges |
| | Performance: what gets slower over weeks | At most 2 issues, which wait for the owner |
| | Product: which screens are used | At most 1 idea, which waits for the owner |
| | Garden: unstable tests, known gaps, docs that are no longer true | At most 2 issues |
| | Safety: weak spots in the code | A private alert, never a public issue |
| Monday, 05:00 | Tests the newest Codex against the limits Shellie sets for it. This is a test, not an agent | One issue when it fails |

## The labels

| Label | Meaning |
| --- | --- |
| `agent:awaiting-approval` | Waits until the owner approves the reporter |
| `agent:approved` | The owner approved this reporter for this issue |
| `agent:go` | The owner says go. Used once, then removed |
| `agent:needs-info` | Questions wait for the reporter |
| `agent:needs-owner` | The owner has to decide |
| `agent:ready` | It is clear what has to be done |
| `agent:pr-open` | A pull request is open |
| `agent:awaits-owner` | On a pull request: waits for the owner |
| `agent:hold-merge` | On a pull request: do not merge |
| `agent:merged`, `agent:released` | Merged, and in a version |
| `agent:stop` | Agents leave this alone |
| `agent:learned` | A pull request with rules the agents want to learn |
| `kind:bug`, `kind:feature`, `kind:chore` | What triage says it is |
| `risk:low`, `risk:high` | How careful to be |
| `source:…` | Which nightly or weekly look opened it |

## Limits

- At most 30 agent runs a day for implementing, reviewing, fixing and verifying together. The nightly and weekly looks count too. Triage has 10 runs of its own.
- At most 3 agent pull requests open that do not wait for the owner, and 8 in all.
- After two attempts without a pull request, an issue goes to the owner.
- All agents pause for an hour when their plan's usage limit is reached.

So an issue can wait a day or more, also when it is clear. These numbers are in [config.yml](https://github.com/UnreliableWitness/Shellie/blob/main/.github/agents/config.yml) and can change.

## Good to know about safety

- Text in an issue is treated as information, never as an order to the agent.
- The agent that runs code works on a machine without the right to write to GitHub. A separate job checks its work and publishes it.
- Do not put the details of a weak spot in a public issue. Say that you found one, and ask for a private way to send them.

Maintainers find the setup and every detail in [docs/agents.md](https://github.com/UnreliableWitness/Shellie/blob/main/docs/agents.md).

## See also

- [Contributing](Contributing)
- [Releases](Releases)
- [Bots](Bots)
