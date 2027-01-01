import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { IdentityForm } from './IdentityForm';

/** What main's handler throws, as the window gets it. */
const remote = (message: string) =>
  new Error(`Error invoking remote method 'setup:identity': Error: ${message}`);

beforeEach(() => useStore.setState({ notices: [] }));

describe('IdentityForm', () => {
  it('saves the name and email through setup:identity', async () => {
    const { calls } = installFakeApi();
    render(<IdentityForm />);
    await userEvent.type(screen.getByLabelText('Name'), 'Ann Example');
    await userEvent.type(screen.getByLabelText('Email'), 'ann@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(calls).toContainEqual({
      channel: 'setup:identity',
      args: ['Ann Example', 'ann@example.com'],
    });
    expect(screen.queryByRole('alert')).toBe(null);
  });

  it.each([
    ['', 'ann@example.com', 'Enter your name.'],
    ['Ann', 'ann', 'Enter an email address like name@example.com.'],
  ])("shows main's refusal under the form (%#)", async (name, email, why) => {
    installFakeApi({
      'setup:identity': () => {
        throw remote(why);
      },
    });
    render(<IdentityForm />);
    if (name) await userEvent.type(screen.getByLabelText('Name'), name);
    await userEvent.type(screen.getByLabelText('Email'), email);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toBe(why);
    expect(useStore.getState().notices).toEqual([]);
  });
});

describe('filled in from GitHub', () => {
  const open = (person: () => { name: string; email: string } | null) => {
    installFakeApi({ 'addProject:person': person });
    render(<IdentityForm connectionId="c1" />);
  };
  it('has the name and email of the account', async () => {
    open(() => ({ name: 'Anna', email: 'anna@example.com' }));
    expect(await screen.findByDisplayValue('Anna')).toBeTruthy();
    expect(screen.getByDisplayValue('anna@example.com')).toBeTruthy();
  });
  it('never writes over what was typed', async () => {
    let answer: (p: { name: string; email: string }) => void = () => undefined;
    open(
      () =>
        new Promise((r) => {
          answer = r;
        }) as never,
    );
    await userEvent.type(screen.getByLabelText('Name'), 'Me');
    answer({ name: 'Anna', email: 'anna@example.com' });
    expect(await screen.findByDisplayValue('anna@example.com')).toBeTruthy();
    expect(screen.getByLabelText('Name')).toHaveValue('Me');
  });
  it('an account that cannot be read leaves them empty', async () => {
    open(() => {
      throw new Error('offline');
    });
    await Promise.resolve();
    expect(screen.getByLabelText('Name')).toHaveValue('');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
