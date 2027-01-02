# Words

One word per thing, on screen, in docs and in what agents are told. When a text needs one of these things, it uses
the word in the first column. The second column lists words that meant the same and are no longer used.

The story these words serve is at the top of `CLAUDE.md`.

| Word | Means | Not |
| --- | --- | --- |
| project | What a team works on: one tracker project, or one or several GitHub repositories of one owner, with its brain and bots. | workspace (that is a task's checkout) |
| My work | The page Shellie opens on: what needs you, your tasks and pull requests, across every project. | Home (that is a project's), dashboard |
| Home | A project's page with what goes on in it: the line, sprint, brains, bots, repositories. It defines nothing. A brain has a Home tab of its own. | Overview, Project page |
| the line | A project's work from item to merged, in five stages: to size, sized, being built, in review, merged. | pipeline (that is a build in Azure DevOps), board |
| brain | The project's memory and definition: pages, sources, structure, ways of working, the project's repositories. | wiki (that is the tracker's or Confluence's own), knowledge base |
| page | One Markdown page in a brain. | article, note, doc |
| repository | One git repository of a project. In the brain's map a repository is drawn as a part. | repo (on screen) |
| source | What the brain's pages rest on: documents, mails, the team's wiki, Azure, traffic. The brain's index says what each holds. | input, data source |
| service | Something of the project that runs in an environment: an app Azure lists, or one that logs to Application Insights. In the brain it has a page. | app, component, resource (a resource is anything in Azure) |
| system | A database, queue, storage or the like in an environment, or an outside system a service uses. In the brain it has a page. | dependency, external |
| part | A piece of the code that the Security auditor looks at in one go: some folders of one repository. The brain's map also calls a repository a part; the word has no third use. | area, module, section |
| task | One piece of work with its own checkout, branch and terminals, started by a person or a bot. | job (that is a brain's own run), session |
| work item | The tracker's item a task is for. On GitHub the screen says issue. | ticket, PBI |
| agent | A coding tool that does the work: Claude Code, GitHub Copilot CLI, OpenCode, Codex. | AI, assistant, model (a model is what an agent runs on) |
| bot | An agent with one small job that Shellie starts by itself. | automation, keeper (a keeper is a bot's name) |
| finding | A weak spot the Security auditor reports; it waits for a person. | alert, vulnerability, issue |
| hand back | Give a build that you took over for a while back to its bot, which goes on in the same conversation. What you keep is not handed back: that task is yours. | return, give back, release |
| steered | A person took a build over for a while, said or changed something, and handed it back. The bot goes on with that. | corrected, redirected |
| dreaming | Shellie looking back at finished work. A dream is one such look. | look back, reflect, lessons (as a feature's name) |
| way of working | One of the things a dream concludes: how a kind of work goes well in this project. An idea an agent may beat, unless it is pinned. | habit, procedure, playbook |
| rule | What a dream concludes for the agents in one repository: a rule or skill file there. | |
| Needs you | The list of things that wait for a person, wherever it is shown. One thing in it "waits for you". | Waiting for you (as a list's name), For you, inbox |
| daily limit | The most that unattended work may use in a day, in tokens or euros. | cap, daily budget, limit a day |
| monthly budget | The amount a person or company set for a month of use with one provider: Claude, Copilot, OpenAI or Other. | |
| today's share | What was left of a monthly budget this morning, spread over the days left, today included. Once it is used, unattended work waits until tomorrow. | daily budget, allowance |
| AI cost | What the agents' requests cost, in euros, at Shellie's price table. | spend, usage (usage is tokens and sessions) |
| person hours | A person's own time on a task. | active time (on new screens) |
| agent hours | The time agents worked on a task; each agent's own hours added together. | agent time (on new screens) |
| billable | Counts for the customer. | invoiced |
| text for the invoice | What the customer reads about a task. | invoice line, customer summary |

## Rules

- Every comment Shellie or a bot writes (on a work item, a pull request or a build) is short and explained as to an
  18-year-old: everyday words, the point first. Prompts take the line `COMMENT_WORDS` (`src/shared/commentWords.ts`).
- A figure says what it is made of, behind a `HelpTip`.
- Person hours and agent hours are never added into one figure.
- A new word for an existing thing is a defect; add a row here first when a new thing needs a name.
