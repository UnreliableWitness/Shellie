import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import { BrainOptionsSchema, type BrainView } from '../../../shared/brain';
import type { AgentsDetected } from '../../../shared/agents';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { BrainWorkModels, brainRunsOn } from './BrainModels';
import type { Listed } from './useAgents';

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
const LISTED: Listed = {
  opencode: ['zai/glm-5', 'zai/glm-5-air'],
  codex: ['codex:gpt-6.3-astra', 'codex:gpt-5.6-luna'],
};
const here = (codex: string | null) =>
  ({
    agents: { codex: { found: codex !== null, version: codex } },
  }) as unknown as AgentsDetected;
const show = (
  b: BrainView,
  ok: object = { ok: true },
  listed: Listed = LISTED,
  codex: string | null = '0.180.0',
) => {
  const fake = installFakeApi({
    'brain:model': () => ok as { ok: true },
  });
  render(<BrainWorkModels brain={b} listed={listed} detected={here(codex)} />);
  return {
    ...fake,
    sent: () =>
      fake.calls.filter((c) => c.channel === 'brain:model').map((c) => c.args),
  };
};
const work = (name: string) => screen.getByLabelText(name);

beforeEach(() => useStore.setState({ connections: [], notices: [] }));

it('eight kinds of work, folded, that follow the brain’s model', async () => {
  const api = show(brain());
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

it('on Codex offers what Codex lists, for each kind of work', async () => {
  const api = show(brain({ agent: 'codex' }));
  await userEvent.click(screen.getByText('A model for each kind of work'));
  // No cheaper model is set by itself for connections.
  expect(work('Connections')).toHaveDisplayValue(
    'As the brain (the first model Codex lists)',
  );
  expect(
    within(work('Connections'))
      .getAllByRole('option')
      .slice(1)
      .map((o) => o.textContent),
  ).toEqual(['gpt-6.3-astra', 'gpt-5.6-luna']);
  await userEvent.selectOptions(work('Connections'), 'gpt-5.6-luna');
  await waitFor(() =>
    expect(api.sent()).toEqual([['b1', 'connections', 'codex:gpt-5.6-luna']]),
  );
});

it('says what to do where Codex never listed its models', async () => {
  show(brain({ agent: 'codex' }), undefined, { ...LISTED, codex: null });
  await userEvent.click(screen.getByText('A model for each kind of work'));
  expect(
    screen.getByText('Open Codex once, so that it lists its models'),
  ).toBeVisible();
});

it('says what a brain on Codex runs on, with and without a model', () => {
  expect(brainRunsOn(brain({ agent: 'codex' }))).toBe(
    'Codex, the first model it lists',
  );
  expect(
    brainRunsOn(brain({ agent: 'codex', codexModel: 'gpt-5.6-luna' })),
  ).toBe('Codex · gpt-5.6-luna');
});

it.each(['0.179.0', null])(
  'does not ask to open a Codex that is %s',
  async (codex) => {
    const none = { opencode: null, codex: null };
    show(brain({ agent: 'codex' }), undefined, none, codex);
    await userEvent.click(screen.getByText('A model for each kind of work'));
    expect(screen.queryByText(/^Open Codex once/)).toBeNull();
  },
);

it('marks a model of a kind of work that Codex lost', () => {
  const workModels = { wiki: 'codex:gpt-5-old' };
  show(brain({ agent: 'codex', workModels }));
  expect(work('Following the wiki')).toHaveDisplayValue(
    'gpt-5-old (not listed any more)',
  );
  expect(
    screen.getByText(
      'Codex does not list this model any more. The brain still tries it; choose another if it fails.',
    ),
  ).toBeVisible();
});
