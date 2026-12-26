import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WayRow, WaysView } from '../../../../shared/ways';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { BrainDreams } from '../dreams/BrainDreams';
import { BrainWays } from './BrainWays';
import { resetLooks } from './lookStore';
import { useWays } from './useWays';

/** The first step of every body drawn, and every text of a heading. */
const drawn = vi.hoisted(() => [] as string[]);
vi.mock('./WayText', async (original) => {
  const real = await original<typeof import('./WayText')>();
  return {
    ...real,
    WayText: (props: Parameters<typeof real.WayText>[0]) => {
      drawn.push(props.steps[0]?.do ?? '');
      return real.WayText(props);
    },
    Worded: (props: Parameters<typeof real.Worded>[0]) => {
      drawn.push(props.text);
      return real.Worded(props);
    },
  };
});

const steps = (what: string) => [{ do: what, needs: '', outside: false }];
const way = (page: string): WayRow => ({
  page: `wiki/way-${page}.md`,
  title: page,
  when: `it is ${page}`,
  steps: steps(`Do ${page}.`),
  ends: '',
  state: 'trying',
  setByPerson: false,
  record: { used: 0, good: 0, mixed: 0, bad: 0, open: 0, steps: [] },
  figures: {
    cost: null,
    time: null,
    dear: false,
    slow: false,
    rounds: null,
    given: 0,
    followed: 0,
    otherWay: { n: 0, good: 0 },
  },
  changed: null,
  into: null,
  merged: [],
  loose: false,
  seenIn: [],
});
const VIEW: WaysView = {
  ready: true,
  ways: ['a', 'b', 'c'].map(way),
  training: { state: 'idle', done: 0, of: 0, reason: null },
  staged: ['x', 'y'].map((id) => ({
    id: `s${id}`,
    work: `item-${id}`,
    title: id,
    from: 'finish',
    ways: [
      { id, known: null, when: `it is ${id}`, steps: steps(id), ends: '' },
    ],
  })),
  week: { proven: [], doubtful: [], cameBack: [] },
  notWanted: 0,
  waits: [],
  byItself: null,
};
const Host = () => {
  const ways = useWays('b1', true);
  return (
    <>
      <BrainWays
        brainId="b1"
        ways={ways}
        shown
        agent="claude"
        onLook={() => undefined}
        onUpdateSkills={() => undefined}
      />
      <BrainDreams brainId="b1" project={null} lessons={[]} ways={ways} shown />
    </>
  );
};

const rowOf = (when: string) =>
  screen.getByRole('button', { name: RegExp(`^When ${when}`) });

beforeEach(resetLooks);

describe('BrainWays: what is drawn again', () => {
  it.each([
    ['a row', 'When it is a', 'Change'],
    ['the look', 'When it is x', 'Change the words first'],
  ])(
    'typing in the form of %s draws no other row',
    async (_what, name, button) => {
      installFakeApi({ 'brain:ways:view': () => VIEW });
      render(<Host />);
      await screen.findByText(name);
      fireEvent.click(rowOf('it is a'));
      fireEvent.click(
        screen.getAllByRole('button', { name: button })[0] as HTMLElement,
      );
      const box = await screen.findByRole('textbox', {
        name: 'Ends well when',
      });
      await userEvent.click(box);
      drawn.length = 0;
      await userEvent.type(box, 'abcdefghij');
      expect(box).toHaveValue('abcdefghij');
      // Only the heading of the one being changed.
      expect(drawn.filter((text) => text !== name)).toEqual([]);
    },
  );

  it('reads the ways once for one action, though main reports the change too', async () => {
    const fake = installFakeApi({
      'brain:ways:view': () => VIEW,
      'brain:ways:set': () => fake.emit('brain:changed', { brainId: 'b1' }),
    });
    render(<Host />);
    await screen.findByText('When it is a');
    const reads = () =>
      fake.calls.filter((c) => c.channel === 'brain:ways:view').length;
    expect(reads()).toBe(1);
    fireEvent.click(rowOf('it is a'));
    await userEvent.click(
      screen.getByRole('button', { name: 'Make it a rule' }),
    );
    // Longer than the wait after a reported change.
    await new Promise((r) => setTimeout(r, 400));
    expect(reads()).toBe(2);
    // Someone else's change is read.
    fake.emit('brain:changed', { brainId: 'b1' });
    await vi.waitFor(() => expect(reads()).toBe(3));
  });
});
