import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { BrainLog } from './BrainLog';

afterEach(cleanup);

describe('BrainLog', () => {
  it('a log that cannot be read says so, with Try again, never that it is empty', async () => {
    let fail = true;
    installFakeApi({
      'brain:read': () =>
        fail
          ? Promise.reject(new Error('EACCES'))
          : ({ text: '## 2026-11-29\nAdded a page' } as never),
    });
    render(<BrainLog brainId="b1" />);
    expect(
      await screen.findByText('The log could not be read.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('The log is empty.')).toBeNull();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Added a page')).toBeInTheDocument();
  });

  it('an empty log says so', async () => {
    installFakeApi({ 'brain:read': () => ({ text: '' }) as never });
    render(<BrainLog brainId="b1" />);
    expect(await screen.findByText('The log is empty.')).toBeInTheDocument();
  });
});
