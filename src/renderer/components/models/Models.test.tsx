import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import { BrainOptionsSchema, type BrainView } from '../../../shared/brain';
import type { Connection } from '../../../shared/types';
import { useStore } from '../../store';
import { botCard, botsView } from '../../test-helpers/botFixtures';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { BrainModels } from './BrainModels';
import { Models } from './Models';

const brain = (options: object = {}) =>
  ({
    id: 'b1',
    name: 'Shellie',
    connectionId: 'c1',
    project: 'Shellie',
    path: '/b1',
    archived: false,
    templatesVersion: 99,
    options: BrainOptionsSchema.parse(options),
    health: null,
  }) as unknown as BrainView;
const show = (b: BrainView, ok: object = { ok: true }) => {
  const fake = installFakeApi({
    'agents:opencodeModels': () => ['zai/glm-5', 'zai/glm-5-air'],
    'brain:model': () => ok as { ok: true },
  });
  render(<BrainModels brain={b} />);
  return {
    ...fake,
    sent: () =>
      fake.calls.filter((c) => c.channel === 'brain:model').map((c) => c.args),
  };
};
const work = (name: string) => screen.getByLabelText(name);

beforeEach(() => useStore.setState({ connections: [], notices: [] }));

it('a brain has one model, and eight kinds of work folded under it that follow it', async () => {
  const api = show(brain());
  expect(screen.getByRole('combobox', { name: 'Model' })).toHaveDisplayValue(
    'Sonnet',
  );
  expect(document.querySelector('details')).not.toHaveAttribute('open');
  await userEvent.click(screen.getByText('A model for each kind of work'));
  expect(work('Answering questions')).toHaveDisplayValue(
    'As the brain (Sonnet)',
  );
  expect(work('Connections')).toHaveDisplayValue('Standard (Haiku)');
  await userEvent.selectOptions(work('Following the wiki'), 'Haiku');
  await waitFor(() =>
    expect(api.sent()).toEqual([['b1', 'wiki', 'claude-code:haiku']]),
  );
  expect(api.tracked).toContainEqual(
    expect.objectContaining({
      name: 'brain.model',
      props: { work: 'wiki', agent: 'claude', standard: false, ok: true },
    }),
  );
});

it('is open when one differs, and goes back to the brain’s without a test', async () => {
  const api = show(brain({ workModels: { wiki: 'claude-code:haiku' } }));
  expect(document.querySelector('details')).toHaveAttribute('open');
  expect(work('Following the wiki')).toHaveDisplayValue('Haiku');
  await userEvent.selectOptions(work('Following the wiki'), '');
  await waitFor(() => expect(api.sent()).toEqual([['b1', 'wiki', null]]));
});

it('says why a model was not kept', async () => {
  show(brain(), { ok: false, message: 'No such model' });
  await userEvent.click(screen.getByText('A model for each kind of work'));
  await userEvent.selectOptions(work('Structure'), 'Opus');
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Not changed: Claude Code · Opus failed the test (No such model).',
  );
  expect(work('Structure')).toHaveDisplayValue('As the brain (Sonnet)');
});

it('on OpenCode offers its models, and says which leave the choice to OpenCode', async () => {
  show(brain({ agent: 'opencode' }));
  expect(
    await screen.findByText(/OpenCode uses its own default model/),
  ).toBeVisible();
  await userEvent.click(screen.getByText('A model for each kind of work'));
  expect(work('Connections')).toHaveDisplayValue(
    'As the brain (OpenCode’s default)',
  );
  expect(
    within(work('Connections')).getByRole('option', { name: 'zai/glm-5-air' }),
  ).toBeInTheDocument();
  expect(
    screen.getByText('Pictures are read only by models that can see images.'),
  ).toBeVisible();
});

it('lists brains and bots with what they run on, and changes each where it stands', async () => {
  installFakeApi({
    'brain:list': () => [brain({ workModels: { wiki: 'claude-code:haiku' } })],
    'bot:get': () => {
      const v = botsView({ bots: [botCard()] });
      return {
        ...v,
        settings: {
          ...v.settings,
          enabled: true,
          model: 'claude-code:haiku',
          testedModel: 'claude-code:haiku',
          agents: {},
        },
      };
    },
  });
  useStore.setState({
    connections: [{ id: 'c1', name: 'Shellie' } as Connection],
  });
  render(<Models />);
  expect(
    await screen.findByText('Claude Code · Sonnet, another for 1 kind of work'),
  ).toBeVisible();
  expect(
    await screen.findByText(/^Claude Code · Haiku, in Shellie$/),
  ).toBeVisible();
  await userEvent.click(
    screen.getByRole('button', { name: 'Change the model of Brain Shellie' }),
  );
  expect(
    screen.getByRole('group', { name: 'Agent and model of Shellie' }),
  ).toBeVisible();
});
