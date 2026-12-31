import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { useStore } from '../../store';
import { BotsLoading } from './BotsLoading';

describe('a bot page before its view is there', () => {
  it('says a project is needed when there is none, and leads to adding one', async () => {
    render(
      <BotsLoading
        title="Bots"
        failed={false}
        retry={() => undefined}
        noProject
      />,
    );
    expect(
      screen.getByText('Bots belong to a project. Add a project first.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Loading/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Add a project' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'add-project',
      returnTo: expect.anything(),
    });
  });

  it('says Loading while a project loads', () => {
    render(<BotsLoading title="Bots" failed={false} retry={() => undefined} />);
    expect(screen.getByText(/Loading/)).toBeInTheDocument();
  });
});
