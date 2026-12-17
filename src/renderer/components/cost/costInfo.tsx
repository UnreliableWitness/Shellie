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
      CLI and OpenCode on this computer.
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

export const NOT_PRICED_INFO = (
  <p>
    Requests to a model Shellie has no price for yet. They count as €0 in every
    total until you set a price for the model in Settings; then they are priced,
    also the earlier ones.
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
    'what the agents used in tasks that people started and steered, in the task’s tabs.',
  bot: 'runs a bot made by itself on a work item, a pull request or a failed build. A run is counted once, however many requests it made. Tries and questions to a bot are own work and not counted.',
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
    rate in Settings. A request keeps the euros it was priced at; a new rate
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
      The time the agents were working in the task&rsquo;s tabs: Claude Code,
      Copilot CLI and OpenCode added together, so two agents working at once
      count twice. OpenCode&rsquo;s part is an estimate.
    </p>
    <p>
      Bots, dreams and the brain are not measured: they show a dash. The Summary
      and Work items files have the hours per agent.
    </p>
  </>
);

export const TIME_INFO = (
  <>
    <p>
      The hours of every task in the period and filters above: the time people
      were active in their tasks in Shellie, and the time the agents were
      working in them. The two are never added together.
    </p>
    <p>
      With <b>Billable only</b> on, a task whose AI use is all marked not
      billable is left out with its hours. Bots, dreams and the brain are not
      measured.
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
      and work item, and a task&rsquo;s person hours and hours per agent.
    </p>
    <p>
      <b>Every request</b>: a line per request with its model, tokens, cost,
      kind of work, session and developer.
    </p>
    <p>
      <b>Work items</b>: a line per work item with the person&rsquo;s hours,
      each agent&rsquo;s hours, the booked hours, the estimate and the cost by
      kind. Person hours are the time someone was active in the task in Shellie;
      agent hours are the time each agent was working. They are never added
      together, and OpenCode&rsquo;s hours are an estimate. Hours are only known
      for tasks that still exist. With Billable only on, a task whose AI use is
      all marked not billable is left out with its hours.
    </p>
  </>
);
