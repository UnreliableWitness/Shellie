import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { ComputerScreen } from './ComputerScreen';

afterEach(cleanup);

describe('ComputerScreen', () => {
  it('opened from a brain job’s fix, Continue goes back to the brain as Back does', async () => {
    installFakeApi({});
    const brain = {
      kind: 'brain' as const,
      brainId: 'b1',
      focus: 'project' as const,
    };
    useStore.setState({ screen: brain, previous: null });
    useStore.getState().go({ kind: 'computer', from: 'job' });
    render(<ComputerScreen />);
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(useStore.getState().screen).toEqual(brain));
  });
});
