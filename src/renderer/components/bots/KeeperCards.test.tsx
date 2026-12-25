import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { KeeperProposalView } from '../../../shared/botView';
import { botsView, keeperProposal } from '../../test-helpers/botFixtures';
import { installFakeApi, type FakeHandlers } from '../../test-helpers/fakeApi';
import { activateProject, PROJECT_ID } from '../../test-helpers/project';
import { ProposalCard } from './KeeperCards';

beforeEach(() => activateProject());

const show = (p: KeeperProposalView, extra: FakeHandlers = {}) => {
  const api = installFakeApi({ 'bot:get': () => botsView(), ...extra });
  render(<ProposalCard project={PROJECT_ID} p={p} />);
  return api;
};
const click = (name: string | RegExp) =>
  userEvent.click(screen.getByRole('button', { name }));

describe('a proposal of the Brain keeper', () => {
  it('says what would change, why and what it rests on', async () => {
    show(keeperProposal());
    const card = screen.getByRole('article', {
      name: 'Proposal for wiki/orders.md',
    });
    const c = within(card);
    expect(c.getByText(/Decided on the customer call/)).toBeVisible();
    const diff = c.getByLabelText('What would change');
    expect(diff.querySelector('del')?.textContent).toContain('every');
    expect(diff.querySelector('ins')?.textContent).toContain('only');
    const rests = within(c.getByRole('list', { name: 'What it rests on' }));
    expect(rests.getByText(/We agreed: only lines/)).toBeVisible();
    expect(rests.getByText('Tom Maes, on the work item')).toBeVisible();
    expect(rests.getByText('Pull request 318')).toBeVisible();
    expect(rests.getByText('shop/src/reorder.ts')).toBeVisible();
    expect(
      c.getByRole('link', { name: '#402 Reorder a past order' }),
    ).toHaveAttribute('href', expect.stringContaining('/edit/402'));
  });

  it('accept, accept as edited, and decline with a reason', async () => {
    const api = show(keeperProposal(), {
      'bot:proposal': () => 'ok',
    });
    await screen.findByRole('article', { name: /Proposal/ });
    await click('Accept');
    await click('Edit first');
    const field = screen.getByLabelText(/The passage as it will be/);
    await userEvent.clear(field);
    await userEvent.type(field, 'Only orderable lines.');
    await click('Accept as edited');
    // In the app the card goes once the answer is in; here the fake keeps it.
    await click('Cancel');
    await click('Decline');
    await userEvent.type(screen.getByLabelText(/Why not/), 'Not decided yet.');
    await click('Decline it');
    expect(
      api.calls
        .filter((x) => x.channel === 'bot:proposal')
        .map((x) => x.args.slice(1)),
    ).toEqual([
      ['p1', { accept: true }],
      ['p1', { accept: true, after: 'Only orderable lines.' }],
      ['p1', { accept: false, reason: 'Not decided yet.' }],
    ]);
  });

  it('a proposal the page moved away from can only be declined', async () => {
    show(keeperProposal({ fits: false }));
    expect(
      await screen.findByText(/The page changed since this was proposed/),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Accept' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit first' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeEnabled();
  });

  it('an accept that comes back stale, or answered by a colleague, says so', async () => {
    let answer: 'stale' | 'answered' = 'stale';
    show(keeperProposal(), {
      'bot:proposal': () => answer,
    });
    await screen.findByRole('article', { name: /Proposal/ });
    await click('Accept');
    expect(
      await screen.findByText(/The page changed since this was proposed/),
    ).toBeVisible();
    answer = 'answered';
    await click('Decline');
    await click('Decline it');
    expect(
      await screen.findByText('A colleague answered it first.'),
    ).toBeVisible();
  });

  it('a new page is shown as new', async () => {
    show(
      keeperProposal({
        before: '',
        after: '# Reorder\n\nHow it works.',
        page: 'wiki/reorder.md',
        pageTitle: null,
        section: null,
      }),
    );
    const card = await screen.findByRole('article', { name: /Proposal/ });
    expect(within(card).getByText(/^A new page/)).toBeVisible();
    expect(card.querySelector('del')).toBeNull();
  });
});
