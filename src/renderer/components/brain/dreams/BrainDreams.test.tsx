import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DreamView } from '../../../../shared/dreams';
import { useStore } from '../../../store';
import {
  botsView,
  keeperCard,
  keeperProposal,
} from '../../../test-helpers/botFixtures';
import {
  emptyState,
  result,
  viewOf,
} from '../../../test-helpers/dreamFixtures';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { activateProject, PROJECT_ID } from '../../../test-helpers/project';
import { resetLooks } from '../ways/lookStore';
import { useWays } from '../ways/useWays';
import { BrainDreams } from './BrainDreams';
import { resetKept } from './dreamLook';

/** One dream: two pages for the brain and a rule for the repository. */
const dreamt = (): DreamView => {
  const v = viewOf();
  const r = result('a', 'r1', ['Returns take 30 days', 'Who signs', 'A rule']);
  r.proposals[0].target = 'brain';
  r.proposals[1].target = 'brain';
  r.brain = {
    brainId: 'b1',
    brainName: 'Shop',
    worktreePath: '/w',
    branch: 'dream/x',
    baseSha: 'abc',
    note: 'sources/x.md',
    done: null,
  };
  v.repos[0].state = emptyState({ result: r });
  return v;
};

function Host({ project = PROJECT_ID }: { project?: string | null }) {
  const ways = useWays('b1', true);
  return <BrainDreams brainId="b1" project={project} ways={ways} shown />;
}

/** The tab over a view that keeps what is dropped, as main does. */
const setup = (over: FakeHandlers = {}) => {
  const now = { view: dreamt() };
  const fake = installFakeApi({
    'dream:get': () => structuredClone(now.view),
    'dream:diff': () => [],
    'dream:prTarget': () => ({ available: true, reason: null }),
    'dream:drop': (_repo, id, dropped) => {
      now.view.repos[0].state.result!.proposals.find(
        (p) => p.id === id,
      )!.dropped = dropped;
      setTimeout(() => act(() => fake.emit('dream:changed', {})));
    },
    'dream:toBrain': () => ({ added: 1, skipped: 0 }),
    'dream:pr': () => ({ kind: 'pr', id: 7, url: 'u' }),
    'dream:discard': () => undefined,
    ...over,
  });
  render(<Host />);
  return { ...fake, now };
};
const args = (calls: { channel: string; args: unknown[] }[], channel: string) =>
  calls.filter((c) => c.channel === channel).map((c) => c.args);
const button = (name: string | RegExp) => screen.findByRole('button', { name });

beforeEach(() => {
  activateProject();
  resetKept();
  resetLooks();
  useStore.setState({ askDrafts: {} });
});

describe('BrainDreams', () => {
  it('asks about one proposal at a time and sends what was kept only at the end', async () => {
    const { calls } = setup();
    expect(await screen.findByText('Proposal 1 of 2')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Returns take 30 days' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Who signs')).toBeNull();
    await userEvent.click(await button('Keep it'));
    expect(
      await screen.findByRole('heading', { name: 'Who signs' }),
    ).toBeInTheDocument();
    expect(args(calls, 'dream:toBrain')).toEqual([]);
    await userEvent.click(await button('Leave it out'));
    expect(args(calls, 'dream:drop')).toEqual([['r1', 'a-1', true]]);
    // The rule still waits, but what was kept here is sent first.
    expect(await screen.findByText(/1 kept, 1 left out/)).toBeInTheDocument();
    await userEvent.click(await button('Put 1 in the brain'));
    await waitFor(() => expect(args(calls, 'dream:toBrain')).toEqual([['r1']]));
  });

  it('sends nothing while something was not looked at', async () => {
    const { calls } = setup();
    await userEvent.click(await button('Later'));
    await userEvent.click(await button('To the end'));
    expect(
      await screen.findByText(/0 kept, 0 left out, 2 still to look at/),
    ).toBeInTheDocument();
    expect(await button('Put them in the brain')).toBeDisabled();
    expect(await button('Look at the rest')).toBeEnabled();
    expect(args(calls, 'dream:toBrain')).toEqual([]);
  });

  it('turns kept rules into a pull request', async () => {
    const { calls } = setup();
    await userEvent.click(await button(/^Rules for a repository/));
    expect(
      await screen.findByRole('heading', { name: 'A rule' }),
    ).toBeInTheDocument();
    await userEvent.click(await button('Keep it'));
    await userEvent.click(await button('Create the pull request'));
    await waitFor(() =>
      expect(args(calls, 'dream:pr')).toEqual([['r1', false]]),
    );
  });

  it('closes a dream of which nothing is kept', async () => {
    const now = dreamt();
    for (const p of now.repos[0].state.result!.proposals) p.dropped = true;
    const { calls } = setup({ 'dream:get': () => now });
    await userEvent.click(await button('Close this dream'));
    await waitFor(() => expect(args(calls, 'dream:discard')).toEqual([['r1']]));
  });

  it('asks about the Brain keeper’s changes here too, before the dreams’', async () => {
    const view = botsView({
      bots: [keeperCard()],
      proposals: [
        {
          ...keeperProposal(),
          pageTitle: 'Returns',
          itemUrl: null,
          fits: true,
        } as never,
      ],
    });
    const { calls } = setup({
      'bot:get': () =>
        ({ ...view, brain: { id: 'b1', name: 'Shop' } }) as never,
      'bot:proposal': () => 'done' as never,
    });
    expect(await screen.findByText('Proposal 1 of 3')).toBeInTheDocument();
    const card = screen.getByRole('article', { name: /^Proposal for/ });
    await userEvent.click(within(card).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(args(calls, 'bot:proposal')).toHaveLength(1));
  });

  it('says that nothing waits when nothing does', async () => {
    setup({ 'dream:get': () => viewOf() });
    expect(
      await screen.findByText(/^Nothing waits for your look/),
    ).toBeInTheDocument();
  });
});
