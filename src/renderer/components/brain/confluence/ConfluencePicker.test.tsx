import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ConfluenceWiki } from '../../../../shared/brain';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { ConfluencePicker } from './ConfluencePicker';

const site = {
  siteUrl: 'https://acme.atlassian.net',
  email: 'ann@acme.example',
};
const spaces = [
  { id: '1', key: 'HB', name: 'Handbook' },
  { id: '2', key: 'OPS', name: 'Operations' },
];
const pages = [
  { id: '10', title: 'Welcome', depth: 0 },
  { id: '11', title: 'Architecture', depth: 1 },
];
const chosen = vi.fn();

function setup(over: Parameters<typeof installFakeApi>[0] = {}) {
  chosen.mockClear();
  const api = installFakeApi({
    'confluence:sites': () => [site],
    'confluence:spaces': () => spaces,
    'confluence:pages': () => pages,
    'confluence:connect': () => site,
    ...over,
  });
  function Host() {
    const [value, setValue] = useState<ConfluenceWiki | null>(null);
    return (
      <ConfluencePicker
        value={value}
        onChange={(v) => {
          chosen(v);
          setValue(v);
        }}
      />
    );
  }
  render(<Host />);
  return api;
}
const user = userEvent.setup();
const list = (name: string) => screen.findByRole('listbox', { name });
const names = (el: HTMLElement) =>
  within(el)
    .getAllByRole('option')
    .map((o) => o.textContent);

describe('ConfluencePicker', () => {
  it('follows a whole space, or one page of it', async () => {
    setup();
    const s = await list('Spaces');
    expect(names(s)).toEqual(['HandbookHB', 'OperationsOPS']);
    await user.click(within(s).getByRole('option', { name: /Handbook/ }));
    expect(chosen).toHaveBeenLastCalledWith({
      kind: 'confluence',
      siteUrl: site.siteUrl,
      spaceId: '1',
      spaceKey: 'HB',
      spaceName: 'Handbook',
      rootPageId: null,
      rootTitle: null,
    });
    const p = await list('Pages');
    expect(names(p)).toEqual(['Whole space', 'Welcome', 'Architecture']);
    expect(within(p).getByRole('option', { selected: true })).toHaveTextContent(
      'Whole space',
    );
    await user.click(within(p).getByRole('option', { name: 'Architecture' }));
    expect(chosen).toHaveBeenLastCalledWith(
      expect.objectContaining({ rootPageId: '11', rootTitle: 'Architecture' }),
    );
    // Another space starts whole again.
    await user.click(screen.getByRole('option', { name: /Operations/ }));
    expect(chosen).toHaveBeenLastCalledWith(
      expect.objectContaining({ spaceId: '2', rootPageId: null }),
    );
  });

  it('finds a space by name or key, and a page by title', async () => {
    setup();
    await list('Spaces');
    await user.type(screen.getByLabelText('Space'), 'ops');
    expect(names(await list('Spaces'))).toEqual(['OperationsOPS']);
    await user.click(screen.getByRole('option', { name: /Operations/ }));
    await list('Pages');
    await user.type(screen.getByLabelText('Start at'), 'archi');
    expect(names(await list('Pages'))).toEqual(['Architecture']);
    await user.type(screen.getByLabelText('Start at'), 'zzz');
    expect(screen.getByText('Nothing found.')).toBeInTheDocument();
  });

  it('leaves out the key of a person’s own space', async () => {
    setup({
      'confluence:spaces': () => [{ id: '3', key: '~71202', name: 'Ann' }],
    });
    expect(names(await list('Spaces'))).toEqual(['Ann']);
  });

  it('shows the first 50 of many', async () => {
    setup({
      'confluence:spaces': () =>
        Array.from({ length: 312 }, (_, i) => ({
          id: `${i}`,
          key: `K${i}`,
          name: `Space ${i}`,
        })),
    });
    expect(names(await list('Spaces'))).toHaveLength(50);
    expect(
      screen.getByText('Showing 50 of 312: type to narrow'),
    ).toBeInTheDocument();
  });

  it('can be used with the keyboard', async () => {
    setup();
    await list('Spaces');
    await user.click(screen.getByLabelText('Space'));
    await user.keyboard('{Tab}{Enter}');
    expect(chosen).toHaveBeenLastCalledWith(
      expect.objectContaining({ spaceName: 'Handbook' }),
    );
  });

  it('asks to connect when no site is', async () => {
    let sites: (typeof site)[] = [];
    const { calls } = setup({
      'confluence:sites': () => sites,
      'confluence:connect': () => {
        sites = [site];
        return site;
      },
    });
    const token = await screen.findByLabelText('API token');
    expect(token).toHaveAttribute('type', 'password');
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    const connect = screen.getByRole('button', { name: 'Connect' });
    expect(connect).toBeDisabled();
    await user.type(
      screen.getByLabelText('Site address'),
      'acme.atlassian.net',
    );
    await user.type(screen.getByLabelText('Email'), site.email);
    await user.type(token, 'secret');
    await user.click(connect);
    await list('Spaces');
    expect(calls.find((c) => c.channel === 'confluence:connect')?.args).toEqual(
      [{ siteUrl: 'acme.atlassian.net', email: site.email, token: 'secret' }],
    );
  });

  it('empties the token of a refused sign-in, and says why', async () => {
    setup({
      'confluence:sites': () => [],
      'confluence:connect': () => {
        throw new Error('acme.atlassian.net did not accept the sign-in');
      },
    });
    await user.type(
      await screen.findByLabelText('Site address'),
      'acme.atlassian.net',
    );
    await user.type(screen.getByLabelText('Email'), site.email);
    // Enter in the last field connects too, and sends no form around it.
    await user.type(screen.getByLabelText('API token'), 'wrong{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'did not accept the sign-in',
    );
    expect(screen.getByLabelText('API token')).toHaveValue('');
    expect(screen.getByLabelText('Email')).toHaveValue(site.email);
  });

  it('opens the page where a token is made', async () => {
    const { calls } = setup({
      'confluence:sites': () => [],
      'shell:openExternal': () => undefined,
    });
    await user.click(
      await screen.findByRole('button', { name: /Create a token/ }),
    );
    expect(calls.find((c) => c.channel === 'shell:openExternal')?.args).toEqual(
      ['https://id.atlassian.com/manage-profile/security/api-tokens'],
    );
  });

  it('tries a failed list again, or takes a new token', async () => {
    let fail = true;
    setup({
      'confluence:spaces': () => {
        if (fail) throw new Error('Could not reach acme.atlassian.net');
        return spaces;
      },
    });
    expect(
      await screen.findByText(/Could not reach acme\.atlassian\.net/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Enter a new token' }));
    expect(screen.getByLabelText('Site address')).toHaveValue(
      'acme.atlassian.net',
    );
    expect(screen.getByLabelText('Email')).toHaveValue(site.email);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await list('Spaces');
  });

  it('connects another site next to the one there, and forgets the space', async () => {
    const other = { siteUrl: 'https://b.atlassian.net', email: site.email };
    const there = [site];
    setup({
      'confluence:sites': () => [...there],
      'confluence:connect': () => {
        there.push(other);
        return other;
      },
    });
    const s = await list('Spaces');
    await user.click(within(s).getByRole('option', { name: /Handbook/ }));
    await user.click(
      screen.getByRole('button', { name: 'Connect another site' }),
    );
    expect(screen.getByLabelText('Site address')).toHaveValue('');
    await user.type(screen.getByLabelText('Site address'), 'b.atlassian.net');
    await user.type(screen.getByLabelText('Email'), site.email);
    await user.type(screen.getByLabelText('API token'), 'x{Enter}');
    await waitFor(() =>
      expect(screen.getByLabelText('Site')).toHaveValue(other.siteUrl),
    );
    expect(chosen).toHaveBeenLastCalledWith(null);
  });
});
