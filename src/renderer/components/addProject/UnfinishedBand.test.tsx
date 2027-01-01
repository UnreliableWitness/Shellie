import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { defaultSettings } from '../../../shared/usage';
import { useStore } from '../../store';
import { project } from '../../test-helpers/addProjectFixture';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { UnfinishedBand } from './UnfinishedBand';

function open(setUpLeft: string[], only?: string) {
  const settings = defaultSettings();
  useStore.setState({
    screen: { kind: 'home' },
    connections: [project({ id: 'c1', project: 'Orders' })],
    settings: {
      ...settings,
      onboarding: { ...settings.onboarding, setUpLeft },
    },
  });
  installFakeApi({});
  render(<UnfinishedBand only={only} />);
}

it('leads back to a set-up that was left', async () => {
  open(['c1']);
  expect(screen.getByText('Setting up Orders is not finished')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Go on' }));
  expect(useStore.getState().screen).toEqual({
    kind: 'add-project',
    step: 'set-up',
    project: 'c1',
  });
});

it('is not there without one, or on the page of another project', () => {
  open([]);
  expect(screen.queryByText(/not finished/)).toBeNull();
  cleanup();
  open(['c1'], 'c2');
  expect(screen.queryByText(/not finished/)).toBeNull();
});
