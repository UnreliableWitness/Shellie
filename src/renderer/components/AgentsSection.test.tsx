import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import { type AppSettings, defaultSettings } from '../../shared/usage';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { AgentsSection } from './AgentsSection';

let saved: AppSettings;
beforeEach(() => {
  const fresh = defaultSettings();
  saved = {
    ...fresh,
    onboarding: {
      ...fresh.onboarding,
      agentsCheckedAt: '2026-10-22T09:00:00.000Z',
    },
  };
  useStore.setState({ notices: [], settings: null });
  installFakeApi({
    'settings:get': () => saved,
    'settings:save': (s) => (saved = s),
  });
  render(<AgentsSection />);
});

it('saves the PR description model, Sonnet until chosen', async () => {
  const select = await screen.findByRole('combobox', {
    name: 'PR description model',
  });
  await waitFor(() => expect(select).not.toBeDisabled());
  expect(select).toHaveValue('sonnet');
  await userEvent.selectOptions(select, 'haiku');
  await waitFor(() => expect(saved.prSummaryModel).toBe('haiku'));
});

it('a new task opens a shell, or not, whatever its agent is', async () => {
  const shell = await screen.findByRole('checkbox', { name: 'Open a shell' });
  await waitFor(() => expect(shell).toBeEnabled());
  await userEvent.click(shell);
  await waitFor(() => expect(saved.defaultTerminals.shell).toBe(false));
  expect(saved.defaultTerminals.claude).toBe(true);
});
