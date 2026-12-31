import { describe, expect, it } from 'vitest';
import { botGrant, GRANT_BEFORE_BUILDS } from '../../../shared/bots';
import type { BotsView } from '../../../shared/botView';
import type { BuildingView } from '../../../shared/buildView';
import { buildingView, sampleBuilding } from '../../test-helpers/buildFixtures';
import { asksToBuild, buildLines } from './buildHere';

const lines = (v: BotsView) => buildLines(v, v.bots[0]);
const off = (v: BotsView): BotsView => ({
  ...v,
  settings: { ...v.settings, enabled: false },
});

/** With the person's OK for building. */
const allowed = (v: BotsView): BotsView => ({
  ...v,
  settings: {
    ...v.settings,
    accepted: { implementer: botGrant(v.bots[0].bot, v.bots[0].agent.model) },
  },
});

describe('what the page says of building here', () => {
  it('names the build that a bot that is off left, with its page', () => {
    const v = buildingView('waitsOff');
    for (const x of [v, off(v)])
      expect(lines(x)[0]).toMatchObject({
        tone: 'warn',
        text: expect.stringMatching(/The build of #1423 .* waits\. The bots/),
        runId: 'im1',
      });
    expect(lines(off(v))).toHaveLength(1);
  });
  it('says calmly that you have the build', () => {
    expect(lines(buildingView('youHaveIt'))[0]).toEqual({
      tone: 'calm',
      text: 'You have #1423 Discount is lost when the basket is edited. The bot waits, and nothing else is built on this computer.',
      runId: 'im1',
    });
  });
  it('says nothing of a build elsewhere while the bot is off here', () => {
    const v = buildingView('waitsOff');
    const current = { ...v.building!.current!, here: false };
    expect(lines(off({ ...v, building: { ...v.building!, current } }))).toEqual(
      [],
    );
  });
  it('says of every wait elsewhere which project, item and why', () => {
    const v = buildingView();
    const says = 'The bot is paused in Shop, with #7 Basket half built.';
    const current: BuildingView['current'] = {
      id: 'x',
      project: 'Shop',
      here: false,
      itemId: 7,
      itemTitle: 'Basket',
      going: false,
      waits: { why: 'paused', says, yours: false },
    };
    const of = (now: BuildingView['current']) =>
      lines({ ...v, building: sampleBuilding([], { current: now }) })[0].text;
    expect(of(current)).toBe(says);
    expect(of({ ...current, going: true, waits: null })).toBe(
      'This computer builds one item at a time, and #7 Basket in Shop has its turn.',
    );
  });
  it.each(['', GRANT_BEFORE_BUILDS])(
    'says with Codex why it does not build, and asks no OK for that (OK: "%s")',
    (grant) => {
      const v = buildingView();
      const model = 'codex:gpt-6.3-astra';
      const [card] = v.bots;
      const onCodex: BotsView = {
        ...v,
        bots: [{ ...card, agent: { own: model, model } }],
        settings: {
          ...v.settings,
          agents: { implementer: model },
          accepted: { implementer: grant || botGrant(card.bot) },
        },
      };
      expect(asksToBuild(onCodex, onCodex.bots[0])).toBe(false);
      expect(lines(onCodex)).toEqual([
        {
          tone: 'warn',
          text: 'The Implementer cannot build with Codex yet: building takes commands, and a bot on Codex cannot run any. With Codex the bot checks and asks, and what is clear waits. Choose Claude Code for it, and it builds too.',
          agent: true,
        },
      ]);
    },
  );
  it('leads to the build whose failed setup holds a repository', () => {
    const v = allowed(buildingView());
    const resting = [
      {
        repository: 'web',
        says: 'The last task in web could not be set up: npm ci failed',
        until: null,
        runId: 'im9',
      },
    ];
    expect(
      lines({ ...v, building: sampleBuilding([], { resting }) }),
    ).toContainEqual({
      tone: 'warn',
      text: 'The last task in web could not be set up: npm ci failed. Nothing is built there until you try that build again, or its setup changes.',
      runId: 'im9',
    });
  });
});
