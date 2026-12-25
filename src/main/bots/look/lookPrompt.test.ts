import { describe, expect, it } from 'vitest';
import { outsideSteps } from '../../brain/ways/offer';
import { lookPrompt } from '../implement/buildPrompts';

const ask = {
  itemFile: '/item.md',
  criteria: [],
  repositories: [{ name: 'shop', path: '/shop' }],
  minutes: 10,
};
const step = (what: string, outside = false) => ({
  do: what,
  needs: '',
  outside,
});

describe('what the agent that reads the log is asked', () => {
  it('has the steps of the given ways that the builder may not do', () => {
    const ways = [
      {
        page: 'wiki/way-a.md',
        steps: [
          step('Look at the errors of the app.', true),
          step('Write a test.'),
          step('Open https://portal.test and see the calls.'),
        ],
      },
      { page: 'wiki/way-b.md', steps: [step('Ask the other team.', true)] },
    ];
    const steps = outsideSteps(ways, [
      { page: 'wiki/way-a.md' },
      { page: 'wiki/gone.md' },
    ]);
    expect(steps).toEqual([
      'Look at the errors of the app.',
      'Open https://portal.test and see the calls.',
    ]);
    const text = lookPrompt({ ...ask, steps });
    expect(text).toContain('- Look at the errors of the app.');
    expect(text).not.toContain('Write a test.');
  });
  it('says nothing of steps when there are none', () => {
    expect(lookPrompt({ ...ask, steps: [] })).toBe(lookPrompt(ask));
    expect(lookPrompt(ask)).not.toContain('the team looks');
  });
});
