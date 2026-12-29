import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { LineItem, LineStage, LineView } from '../../../shared/line';
import type { Connection } from '../../../shared/types';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { LineBand } from './LineBand';

const item = (over: Partial<LineItem>): LineItem => ({
  key: over.number ?? 'k',
  stage: 'building',
  number: null,
  title: 'Work',
  by: 'person',
  url: null,
  pull: null,
  taskId: null,
  runIds: [],
  at: '2026-12-20T00:00:00Z',
  took: null,
  steps: null,
  ...over,
});
const show = (over: Partial<LineView> = {}, stage?: LineStage) => {
  const fake = installFakeApi({
    'line:get': () => ({
      stages: ['to-size', 'sized', 'building', 'review', 'merged'],
      items: [
        item({ number: '#4', title: 'Login', stage: 'to-size', by: null }),
        item({
          number: '#9',
          title: 'Wrong VAT',
          stage: 'review',
          by: 'bot',
          runIds: ['r1'],
          pull: { id: 90, url: 'https://x/90' },
          took: {
            costEur: 2.1,
            unpriced: false,
            agentSeconds: 5040,
            personSeconds: null,
            parts: [
              {
                label: 'Bot: Triage',
                costEur: 0.1,
                agentSeconds: 60,
                personSeconds: null,
              },
            ],
          },
          steps: {
            answers: 1,
            triedAgain: false,
            tookOver: false,
            steered: 0,
            changes: 0,
          },
        }),
        item({ number: '#2', title: 'Old', stage: 'merged', by: 'bot' }),
      ],
      more: ['merged'],
      problem: null,
      readAt: '2026-12-25T00:00:00Z',
      ...over,
    }),
    'shell:openExternal': () => undefined,
  });
  render(<LineBand connection={{ id: 'c1' } as Connection} stage={stage} />);
  return fake;
};
afterEach(() => useStore.setState({ screen: { kind: 'home' } }));

describe('LineBand', () => {
  it('has nothing chosen when the project does not have that stage', async () => {
    show({ stages: ['building', 'review', 'merged'] }, 'sized');
    expect(await screen.findByText('#9 Wrong VAT')).toBeInTheDocument();
  });

  it('opens at the stage that was pressed on Home', async () => {
    show({}, 'merged');
    const merged = await screen.findByRole('button', { name: /Merged/ });
    expect(merged).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByText('#2 Old')).toBeInTheDocument();
  });

  it('counts each stage, and lists what goes on with what it took and where a person stepped in', async () => {
    const fake = show();
    const band = await screen.findByRole('region', {
      name: 'From item to merged',
    });
    const stages = await within(band).findByRole('group', { name: 'Stages' });
    expect(
      within(stages)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['1To size', '0Sized', '0Being built', '1In review', '1+Merged']);
    const rows = within(band).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('#9 Wrong VAT');
    expect(rows[0]).toHaveTextContent('Implementer');
    expect(rows[0]).toHaveTextContent('1.4 h agents · €2.10');
    expect(rows[0]).toHaveTextContent('1 question answered');
    expect(band).toHaveTextContent(
      'Of 1 merged, the bot built 1. Nobody had to step in.',
    );
    await userEvent.click(
      within(rows[0]).getByRole('button', { name: 'Pull request 90' }),
    );
    expect(fake.calls).toContainEqual({
      channel: 'shell:openExternal',
      args: ['https://x/90'],
    });
    await userEvent.click(
      within(rows[0]).getByRole('button', { name: '#9 Wrong VAT' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'bot-run',
      runId: 'r1',
    });
  });

  it.each([
    [1, 'steered'],
    [2, 'steered 2 times'],
  ])('says that a person steered it (%i)', async (steered, words) => {
    const steps = {
      answers: 0,
      triedAgain: false,
      tookOver: false,
      steered,
      changes: 0,
    };
    show({ items: [item({ number: '#9', by: 'bot', steps })] });
    const row = await screen.findByRole('listitem');
    expect(within(row).getByText(words)).toBeInTheDocument();
  });

  it('says in its information what steered is', async () => {
    show();
    await userEvent.click(
      await screen.findByRole('button', { name: /From item to merged/ }),
    );
    expect(
      screen.getByText(/Steered: a person took over a build of the bot/),
    ).toBeInTheDocument();
  });

  it('shows the items of the stage that is pressed, and all that goes on when it is pressed again', async () => {
    show();
    const first = await screen.findByRole('button', { name: /To size/ });
    await userEvent.click(first);
    expect(first).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('listitem')).toHaveTextContent('#4 Login');
    await userEvent.click(screen.getByRole('button', { name: /Sized/ }));
    expect(screen.getByText('Nothing is here now.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Sized/ }));
    expect(screen.getByRole('listitem')).toHaveTextContent('#9');
  });

  it('says what could not be read from the tracker', async () => {
    show({ problem: 'The token was refused.', items: [] });
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Not everything could be read from the tracker: The token was refused.',
    );
    expect(screen.getByText('Nothing is on the line now.')).toBeInTheDocument();
  });
});
