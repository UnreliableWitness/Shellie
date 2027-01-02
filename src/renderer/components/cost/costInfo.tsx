import type { CostKind } from '../../../shared/costReport';

/**
 * What the Cost page's figures are made of, in plain words, for the help buttons beside them (`HelpTip`). Each says
 * what the figure counts, what it leaves out and where it comes from. Keep them true when the report changes.
 */
export const TOTAL_INFO = (
  <>
    <p>
      Every AI request in the period, priced at the model&rsquo;s list price and
      turned into euros. Shellie reads the requests from Claude Code, Copilot
      CLI, OpenCode and Codex on this computer.
    </p>
    <p>
      With <b>Billable only</b> on, it counts billable work: people&rsquo;s
      tasks, bot runs and dreams. It leaves out own work: the brain, a
      bot&rsquo;s tries and questions, and sessions marked not billable.
    </p>
    <p>It is not the vendor&rsquo;s invoice, and no markup is added.</p>
  </>
);

export const REQUESTS_INFO = (
  <p>
    One request is one call to a model. A single prompt usually makes many: the
    agent calls the model again after every file it reads and every command it
    runs. Counted with the same period and filter as the total.
  </p>
);

export const CODEX_UNCOUNTED_INFO = (
  <p>
    A Codex from before version 0.153 does not write down what each request
    used, so its cost is missing from this page and its files. Update Codex to
    have it counted from then on. A session whose file cannot be read is in the
    number too. The number is of the sessions last used in this period.
  </p>
);
export const NOT_PRICED_INFO = (
  <p>
    Requests to a model Shellie has no price for yet. They count as €0 in every
    total until you set a price for the model under AI and cost › Prices; then
    they are priced, also the earlier ones.
  </p>
);

export const NOT_LINKED_INFO = (
  <>
    <p>
      AI use on this computer that belongs to no customer: an agent started
      outside a Shellie task, work in a repo with no task, and a task, dream or
      bot run whose project Shellie does not know.
    </p>
    <p>It is in the total, and in no row of a customer.</p>
  </>
);

export const KIND_INFO: Record<CostKind, string> = {
  person:
    'what the agents used in tasks that people started and steered, in the task’s tabs, and in a build of the Implementer while a person had it.',
  bot: 'runs a bot made by itself on a work item, a pull request or a failed build, and the builds of the Implementer, but for the time a person had one. A run is counted once, however many requests it made, and so is a build. Tries, questions to a bot and a build nobody used yet are own work and not counted.',
  dream:
    'an agent exploring a project’s repo by itself while nobody works on it. Billable, and counted under the project.',
  brain:
    'reading and writing the project’s brain. Own work, never billable, so not shown while Billable only is on.',
  other:
    'AI use on this computer in no task, bot run, dream or brain: an agent started outside Shellie, or work in a repo with no task. It has no customer, so it is part of Not linked to a task.',
};

export const COST_INFO = (
  <p>
    The model&rsquo;s list price per token, in dollars, turned into euros at the
    rate under Prices. A request keeps the euros it was priced at; a new rate
    changes only the current month. Prices you set yourself count for models
    without a list price.
  </p>
);

export const PERSON_HOURS_INFO = (
  <>
    <p>
      The time someone was active in the task in Shellie in the period: the
      window in front, the task on screen, the computer not idle. Work on the
      task outside Shellie is not in it.
    </p>
    <p>
      Only known for tasks that still exist. A dash means not measured, which is
      not zero.
    </p>
  </>
);

export const AGENT_HOURS_INFO = (
  <>
    <p>
      The time the agents were working. In a task&rsquo;s tabs: Claude Code,
      Copilot CLI, Codex, and OpenCode, whose part is an estimate. For bots,
      dreams and the brain: from the start of each agent to its end, without the
      time a run waited or Shellie ran the tests. Two agents working at once
      count twice.
    </p>
    <p>
      The hours of bots, dreams and the brain start on the day this computer got
      the version of Shellie that measures them. A dash means not measured. The
      brain&rsquo;s own terminal is not in it. The Summary and Work items files
      split the hours.
    </p>
  </>
);

export const TIME_INFO = (
  <>
    <p>
      The hours of every task in the period and filters above: the time people
      were active in their tasks in Shellie, and the time the agents were
      working, in tasks and in the runs of bots, dreams and the brain. The two
      are never added together.
    </p>
    <p>
      <b>Nobody attended</b>: all runs of bots, dreams and the brain, but not a
      question you ask the brain; and in a person&rsquo;s task, the time its
      agents worked while that person was not active in the task in Shellie.
    </p>
    <p>
      With <b>Billable only</b> on, a task whose AI use is all marked not
      billable is left out with its hours, and so is a run whose cost is own
      work. A build of the Implementer that nobody used yet is different: its AI
      use is left out, but the hours of the person and of the agents in their
      tabs count.
    </p>
  </>
);

export const EXPORTS_INFO = (
  <>
    <p>
      Three files for the period and filters above. Each adds up to this page.
    </p>
    <p>
      <b>Summary</b>: a line per task, bot and dream with its customer, project
      and work item, a task&rsquo;s person hours and hours per agent, and the
      hours of bots, dreams and the brain, with the hours nobody attended last.
    </p>
    <p>
      <b>Every request</b>: a line per request with its model, tokens, cost,
      kind of work, session and developer.
    </p>
    <p>
      <b>Work items</b>: a line per work item with the person&rsquo;s hours,
      each agent&rsquo;s hours in tasks, the booked hours, the estimate, the
      cost by kind, and the hours of bots, dreams and the brain in columns of
      their own at the end, with the hours nobody attended last. Person hours
      are the time someone was active in the task in Shellie; agent hours are
      the time each agent was working. They are never added together, and
      OpenCode&rsquo;s hours are an estimate. A task&rsquo;s hours are only
      known while it still exists. With Billable only on, a task whose AI use is
      all marked not billable is left out with its hours. A build of the
      Implementer that nobody used yet is different: its AI use is left out, but
      the hours of the person and of the agents in their tabs count.
    </p>
    <p>
      Its last column, <b>invoice text</b>, is what the customer reads: the
      texts of the tasks that finished in the period, once a person has read
      them.
    </p>
  </>
);
