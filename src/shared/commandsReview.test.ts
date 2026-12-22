import { describe, expect, it } from 'vitest';
import { taskWaitSentence, type CommandsReview } from './commandsReview';

const review = (
  over: Partial<CommandsReview> & Pick<CommandsReview, 'state'>,
): CommandsReview => ({
  name: 'api',
  old: null,
  next: { setup: ['make'], run: { dev: 'make dev' }, apm: ['claude'] },
  ...over,
});

describe('taskWaitSentence', () => {
  it('never: the commands wait for someone to accept them', () => {
    expect(taskWaitSentence(review({ state: 'never' }))).toBe(
      "api's commands wait for someone to accept them in Shellie.",
    );
  });

  it('waiting with everything accepted before: the task uses those', () => {
    expect(
      taskWaitSentence(
        review({
          state: 'waiting',
          old: { setup: ['old'], run: { dev: 'old' }, apm: ['copilot'] },
        }),
      ),
    ).toBe("api's commands changed. This task uses the ones accepted before.");
  });

  it("waiting with no setup accepted: the setup was Shellie's default", () => {
    expect(
      taskWaitSentence(
        review({ state: 'waiting', old: { run: { dev: 'old' }, apm: null } }),
      ),
    ).toBe(
      "api's commands changed. Its setup was Shellie's default. No agent packages were installed.",
    );
    expect(
      taskWaitSentence(
        review({
          state: 'waiting',
          old: { setup: null, apm: ['copilot'] },
        }),
      ),
    ).toBe("api's commands changed. Its setup was Shellie's default.");
  });

  it('waiting with no packages accepted: none were installed', () => {
    expect(
      taskWaitSentence(
        review({ state: 'waiting', old: { setup: ['old'], apm: null } }),
      ),
    ).toBe("api's commands changed. No agent packages were installed.");
  });

  it('a field the page does not set, or this computer overrides, says nothing', () => {
    expect(
      taskWaitSentence(
        review({
          state: 'waiting',
          old: { run: {} },
          next: { run: { dev: 'make dev' } },
        }),
      ),
    ).toBe("api's commands changed. This task uses the ones accepted before.");
  });
});
