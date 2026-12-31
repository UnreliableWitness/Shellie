import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TokenCheck } from '../../../shared/ipc';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { TokenGuide } from './TokenGuide';

const good: TokenCheck = {
  user: 'Anna',
  ok: true,
  problem: null,
  lines: [
    {
      permission: 'Work Items',
      state: 'read-only-checked',
      say: 'can read; writing is not checked',
    },
    { permission: 'Project and Team', state: 'ok', say: '' },
  ],
};
const ORG = 'https://dev.azure.com/contoso';
const field = () => screen.getByLabelText('Personal access token');
const check = () => screen.getByRole('button', { name: 'Check' });

beforeEach(() => useStore.setState({ notices: [], connections: [] }));

function ado(
  answer: TokenCheck | (() => Promise<TokenCheck>) = good,
  over: { organizationUrl?: string | null; first?: boolean } = {},
) {
  const api = installFakeApi({
    'token:check': typeof answer === 'function' ? answer : async () => answer,
    'shell:openExternal': async () => undefined,
  });
  const onToken = vi.fn();
  const onEdit = vi.fn();
  render(
    <TokenGuide
      host="azure-devops"
      organizationUrl={
        over.organizationUrl === undefined ? ORG : over.organizationUrl
      }
      first={over.first ?? true}
      onToken={onToken}
      onEdit={onEdit}
    />,
  );
  return { api, onToken, onEdit };
}

describe('the token guide for Azure DevOps', () => {
  it('shows the steps, what to fill in and what to tick', async () => {
    const { api } = ado();
    expect(screen.getByText('Make a token for contoso')).toBeVisible();
    const steps = screen.getAllByRole('listitem').map((x) => x.textContent);
    expect(steps).toHaveLength(4);
    expect(steps[0]).toContain('Open the tokens page');
    expect(steps[1]).toContain('Choose + New Token');
    expect(steps[1]).toContain('not "All accessible organizations"');
    expect(steps[1]).toContain('the latest date your company allows');
    expect(steps[2]).toContain('Tick these, and nothing else');
    expect(
      within(screen.getByRole('table', { name: 'What to tick' }))
        .getAllByRole('row')
        .map((r) =>
          within(r)
            .getAllByRole('cell')
            .map((x) => x.textContent),
        ),
    ).toEqual([
      ['Work Items', 'Read & write', 'to read items and move them on'],
      ['Code', 'Read & write', 'to download, push and open pull requests'],
      ['Project and Team', 'Read', 'to list your projects'],
      ['Wiki', 'Read', "to read the team's wiki into the brain"],
      ['Build', 'Read', 'for the bot that repairs builds'],
    ]);
    expect(steps[3]).toContain('Azure DevOps shows it only once');
    await userEvent.click(
      screen.getByRole('button', { name: /Open Azure DevOps/ }),
    );
    expect(api.calls.at(-1)).toMatchObject({
      channel: 'shell:openExternal',
      args: [`${ORG}/_usersSettings/tokens`],
    });
  });

  it('asks for the organization first', async () => {
    ado(good, { organizationUrl: null });
    expect(screen.getByText('Fill in the organization first.')).toBeVisible();
    expect(
      screen.getByRole('button', { name: /Open Azure DevOps/ }),
    ).toBeDisabled();
    await userEvent.type(field(), 'abc');
    expect(check()).toBeDisabled();
  });

  it('hands the token on after a good check, with a line per permission', async () => {
    const { onToken, api } = ado();
    expect(field()).toHaveAttribute('type', 'password');
    await userEvent.type(field(), ' abc ');
    await userEvent.click(check());
    await waitFor(() => expect(onToken).toHaveBeenCalledWith('abc'));
    expect(api.calls.at(-1)?.args).toEqual([
      { host: 'azure-devops', organizationUrl: ORG, pat: 'abc' },
    ]);
    expect(screen.getByText(/Signed in as Anna/)).toBeVisible();
    expect(screen.getByTestId('token-lines')).toHaveTextContent(
      'Work Items: can read; writing is not checked',
    );
  });

  it('clears the lines when the text changes', async () => {
    const { onEdit } = ado();
    await userEvent.type(field(), 'abc');
    await userEvent.click(check());
    await screen.findByTestId('token-lines');
    onEdit.mockClear();
    await userEvent.type(field(), 'd');
    expect(screen.queryByTestId('token-lines')).toBeNull();
    expect(onEdit).toHaveBeenCalled();
  });

  it('keeps a token that lacks something until the person says so', async () => {
    const { onToken } = ado({
      ...good,
      ok: false,
      lines: [
        {
          permission: 'Project and Team',
          state: 'missing',
          say: 'Read is missing. Edit the token, tick it, save, then Check again.',
        },
      ],
    });
    await userEvent.type(field(), 'abc');
    await userEvent.click(check());
    expect(await screen.findByText(/Read is missing/)).toBeVisible();
    expect(onToken).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Use it anyway' }),
    );
    expect(onToken).toHaveBeenCalledWith('abc');
  });

  it('asks too when a permission could not be checked', async () => {
    const { onToken } = ado({
      ...good,
      lines: [{ permission: 'Code', state: 'unknown', say: 'Not checked.' }],
    });
    await userEvent.type(field(), 'abc');
    await userEvent.click(check());
    await screen.findByRole('button', { name: 'Use it anyway' });
    expect(onToken).not.toHaveBeenCalled();
  });

  it('says what a token that will do still lacks before it goes on', async () => {
    const { onToken } = ado({
      ...good,
      lines: [
        { permission: 'Wiki', state: 'missing', say: 'Read is missing.' },
      ],
    });
    await userEvent.type(field(), 'abc');
    await userEvent.click(check());
    expect(await screen.findByText(/Read is missing/)).toBeVisible();
    expect(onToken).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Use it anyway' })).toBeVisible();
  });

  it('says why a token cannot be used, and never shows it', async () => {
    ado(async () => {
      throw new Error('could not send s3cret');
    });
    await userEvent.type(field(), 's3cret');
    await userEvent.click(check());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('could not send ***');
    expect(screen.queryByRole('button', { name: 'Use it anyway' })).toBeNull();
  });

  it('is folded after the first time, with the field still there', async () => {
    ado(good, { first: false });
    expect(screen.getByText('Make a token for contoso')).toBeVisible();
    expect(screen.getByRole('group')).not.toHaveAttribute('open');
    expect(field()).toBeVisible();
  });
});

describe('the token guide for GitHub', () => {
  it('names the scopes with what each is for and opens the filled-in page', async () => {
    const api = installFakeApi({
      'token:check': async () => good,
      'shell:openExternal': async () => undefined,
    });
    const onToken = vi.fn();
    render(<TokenGuide host="github" owner="acme" first onToken={onToken} />);
    expect(
      within(screen.getByRole('table', { name: 'What to tick' }))
        .getAllByRole('row')
        .map((r) => within(r).getAllByRole('cell')[0].textContent),
    ).toEqual(['repo', 'project', 'read:org', 'workflow']);
    expect(screen.getByText(/Generate token/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /Open GitHub/ }));
    expect(String(api.calls.at(-1)?.args[0])).toMatch(
      /^https:\/\/github\.com\/settings\/tokens\/new\?scopes=repo,project,workflow,read:org/,
    );
    await userEvent.type(field(), 'ghp_x');
    await userEvent.click(check());
    await waitFor(() => expect(onToken).toHaveBeenCalledWith('ghp_x'));
    expect(api.calls.at(-1)?.args).toEqual([
      { host: 'github', pat: 'ghp_x', owner: 'acme' },
    ]);
  });
});
