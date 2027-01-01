import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { brainJobKey } from '../../../shared/askProgress';
import { useStore } from '../../store';
import { brainJob, brainView } from '../../test-helpers/brainFixture';
import { installFakeApi, type FakeHandlers } from '../../test-helpers/fakeApi';
import { forgetShareWaiting } from './share/shareWait';
import { ShareDialog } from './ShareDialog';

const connection = {
  id: 'c1',
  name: 'uw',
  organizationUrl: 'https://dev.azure.com/customerorg',
  project: 'Shellie',
  user: 'D',
  status: 'ok' as const,
  checkedAt: null,
  userUniqueName: null,
  provider: 'azure-devops' as const,
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
};
const company = {
  organizationUrl: 'https://dev.azure.com/acme',
  project: 'Brains',
  user: 'D',
};

beforeEach(() => {
  useStore.setState({ connections: [connection], askProgress: {} });
  forgetShareWaiting();
});

const setup = (over: FakeHandlers = {}) =>
  installFakeApi({ 'brainHome:get': () => null, ...over });

const githubConnection = {
  ...connection,
  organizationUrl: 'https://github.com/acme',
  project: 'Webshop board',
  provider: 'github' as const,
  github: { owner: 'acme', ownerKind: 'organization' as const, board: null },
};
const elsewhere = async () =>
  userEvent.click(await screen.findByRole('radio', { name: 'Somewhere else' }));

/** "Where it lives" is answered: the guide goes on to the check. */
const goOn = async () => {
  const button = await screen.findByRole('button', { name: 'Continue' });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
};

describe('ShareDialog', () => {
  it('starts with the project, in Azure DevOps', async () => {
    const a = setup({
      'brain:share': () => ({ status: 'shared', joinLink: 'shellie://join?x' }),
    });
    render(
      <ShareDialog brain={brainView()} onClose={vi.fn()} onSources={vi.fn()} />,
    );
    expect(
      await screen.findByRole('radio', {
        name: 'With the project customerorg/Shellie Shellie makes a repo',
        checked: true,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Company brain home/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('radio', { name: /A repo I made/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Everyone with access to customerorg/Shellie in Azure DevOps can read it.',
      ),
    ).toBeInTheDocument();
    await goOn();
    expect(
      screen.getByText(
        'Everything in Sources goes along. To keep one out, remove it first.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(await screen.findByLabelText('Join link')).toBeInTheDocument();
    expect(a.calls).toContainEqual({
      channel: 'brain:share',
      args: [{ brainId: 'b1', home: 'customer', repoName: 'Acme' }],
    });
    // The project's access counts in Azure DevOps: there is nobody to give it to.
    expect(screen.queryByText('Who can use this brain')).toBeNull();
    expect(a.calls.some((c) => c.channel === 'brain:access')).toBe(false);
  });

  it('starts with the project on GitHub, and shares there', async () => {
    useStore.setState({ connections: [githubConnection] });
    const a = setup({
      'brain:share': () => ({ status: 'shared', joinLink: 'shellie://join?x' }),
    });
    render(
      <ShareDialog brain={brainView()} onClose={vi.fn()} onSources={vi.fn()} />,
    );
    expect(
      await screen.findByRole('radio', {
        name: 'With the project github.com/acme Shellie makes a private repo',
        checked: true,
      }),
    ).toBeInTheDocument();
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(
      await screen.findByText(/They need access to the repo\./),
    ).toBeInTheDocument();
    expect(a.calls).toContainEqual({
      channel: 'brain:share',
      args: [{ brainId: 'b1', home: 'customer', repoName: 'Acme' }],
    });
    expect(
      await screen.findByText('Who can use this brain'),
    ).toBeInTheDocument();
  });

  it('starts with the project also when a company home is set; Somewhere else then picks that home', async () => {
    const a = setup({
      'brainHome:get': () => company,
      'brain:share': () => ({ status: 'shared', joinLink: 'shellie://join?x' }),
    });
    render(
      <ShareDialog brain={brainView()} onClose={vi.fn()} onSources={vi.fn()} />,
    );
    expect(
      await screen.findByRole('radio', { name: /^With the project/ }),
    ).toBeChecked();
    await elsewhere();
    expect(
      await screen.findByRole('radio', {
        name: 'Company brain home (acme)',
        checked: true,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('radio', {
        name: 'A repo I made (GitHub or another git host)',
      }),
    ).not.toBeChecked();
    expect(
      screen.getByText(
        'Everyone with access to acme/Brains in Azure DevOps can read it.',
      ),
    ).toBeInTheDocument();
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:share',
        args: [{ brainId: 'b1', home: 'company', repoName: 'Acme' }],
      }),
    );
    expect(await screen.findByLabelText('Join link')).toHaveValue(
      'shellie://join?x',
    );
  });

  it("shares to a repo of the person's own by its address", async () => {
    const link = 'shellie://join?url=https%3A%2F%2Fgithub.com%2Facme%2Fbrain';
    const a = setup({
      'brain:share': () => ({ status: 'shared', joinLink: link }),
    });
    render(
      <ShareDialog brain={brainView()} onClose={vi.fn()} onSources={vi.fn()} />,
    );
    // Without a company home it is the only other place.
    await elsewhere();
    expect(
      await screen.findByRole('radio', {
        name: 'A repo I made (GitHub or another git host)',
      }),
    ).toBeChecked();
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await userEvent.type(
      screen.getByLabelText('Repo address'),
      ' https://github.com/acme/brain ',
    );
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:share',
        args: [
          {
            brainId: 'b1',
            home: 'repo',
            repoName: 'Acme',
            repoUrl: 'https://github.com/acme/brain',
          },
        ],
      }),
    );
    expect(await screen.findByLabelText('Join link')).toHaveValue(link);
    expect(
      screen.getByText(/They need access to the repo/),
    ).toBeInTheDocument();
  });

  it('asks for a token when nothing on the machine opens the repo, and shares with it', async () => {
    let asked = 0;
    const a = setup({
      'brain:share': () =>
        asked++ === 0
          ? {
              status: 'needsToken',
              host: 'github.com',
              tried: [
                'git as it is signed in on this machine',
                'the GitHub CLI account personal',
              ],
            }
          : { status: 'shared', joinLink: 'shellie://join?url=x' },
    });
    render(
      <ShareDialog brain={brainView()} onClose={vi.fn()} onSources={vi.fn()} />,
    );
    // Without a company home it is the only other place.
    await elsewhere();
    expect(
      await screen.findByRole('radio', {
        name: 'A repo I made (GitHub or another git host)',
      }),
    ).toBeChecked();
    await userEvent.type(
      screen.getByLabelText('Repo address'),
      'https://github.com/acme/brain',
    );
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(
      await screen.findByText(
        /Nothing on this machine can open that repo on github.com\. Tried: git as it is signed in on this machine; the GitHub CLI account personal\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Share' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Token'), 'github_pat_1');
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:share',
        args: [
          {
            brainId: 'b1',
            home: 'repo',
            repoName: 'Acme',
            repoUrl: 'https://github.com/acme/brain',
            repoToken: 'github_pat_1',
          },
        ],
      }),
    );
    expect(await screen.findByLabelText('Join link')).toHaveValue(
      'shellie://join?url=x',
    );
  });

  it('lists the files that may hold a secret', async () => {
    setup({
      'brain:share': () => ({
        status: 'secrets',
        files: ['sources/a.md', 'wiki/b.md'],
      }),
    });
    render(
      <ShareDialog brain={brainView()} onClose={vi.fn()} onSources={vi.fn()} />,
    );
    await goOn();
    await userEvent.click(await screen.findByRole('button', { name: 'Share' }));
    expect(
      await screen.findByText(
        'Possible secrets in these files. Scrub them, then share.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('sources/a.md')).toBeInTheDocument();
    expect(screen.getByText('wiki/b.md')).toBeInTheDocument();
  });

  it('says what the share is doing while it waits, then gives the link in a box to copy', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText } });
    let done: (r: { status: 'shared'; joinLink: string }) => void = () =>
      undefined;
    const a = setup({
      'brain:share': () =>
        new Promise<{ status: 'shared'; joinLink: string }>((resolve) => {
          done = resolve;
        }),
    });
    render(
      <ShareDialog brain={brainView()} onClose={vi.fn()} onSources={vi.fn()} />,
    );
    await goOn();
    await userEvent.click(await screen.findByRole('button', { name: 'Share' }));
    expect(await screen.findByText('Starting…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sharing…' })).toBeDisabled();
    act(() =>
      a.emit('brain:shareProgress', {
        brainId: 'other',
        step: 'uploading',
        percent: 90,
      }),
    );
    expect(screen.getByText('Starting…')).toBeInTheDocument();
    act(() =>
      a.emit('brain:shareProgress', {
        brainId: 'b1',
        step: 'checking',
        percent: null,
      }),
    );
    expect(
      screen.getByText('Checking the brain for changes and secrets…'),
    ).toBeInTheDocument();
    act(() =>
      a.emit('brain:shareProgress', {
        brainId: 'b1',
        step: 'uploading',
        percent: 42,
      }),
    );
    expect(screen.getByText('Uploading the brain: 42%…')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '42',
    );
    await act(async () =>
      done({ status: 'shared', joinLink: 'shellie://join?z' }),
    );
    expect(await screen.findByLabelText('Join link')).toHaveValue(
      'shellie://join?z',
    );
    // Shared to the customer project: the same way in for colleagues as for a repo of one's own.
    expect(
      screen.getByText(/They need access to the project in Azure DevOps\./),
    ).toHaveTextContent(/they choose Add project and paste it there/);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('shellie://join?z');
    expect(
      await screen.findByRole('button', { name: 'Copied' }),
    ).toBeInTheDocument();
  });

  it('shows Syncing first and asks again when the sync job ends', async () => {
    let n = 0;
    const a = setup({
      'brain:share': () =>
        ++n === 1
          ? { status: 'syncing' }
          : { status: 'shared', joinLink: 'shellie://join?y' },
    });
    const running = brainView({
      jobs: [brainJob({ id: 's', kind: 'sync', status: 'running' })],
    });
    const { rerender } = render(
      <ShareDialog brain={running} onClose={vi.fn()} onSources={vi.fn()} />,
    );
    await goOn();
    await userEvent.click(await screen.findByRole('button', { name: 'Share' }));
    expect(
      await screen.findByText(
        'Syncing first. Shellie shares when that is done…',
      ),
    ).toBeInTheDocument();
    expect(a.calls.filter((c) => c.channel === 'brain:share')).toHaveLength(1);
    rerender(
      <ShareDialog
        brain={brainView({
          jobs: [
            brainJob({
              id: 's',
              kind: 'sync',
              status: 'done',
              endedAt: new Date(Date.now() + 1000).toISOString(),
            }),
          ],
        })}
        onClose={vi.fn()}
        onSources={vi.fn()}
      />,
    );
    expect(await screen.findByLabelText('Join link')).toHaveValue(
      'shellie://join?y',
    );
    expect(a.calls.filter((c) => c.channel === 'brain:share')).toHaveLength(2);
  });

  const ended = (status: 'done' | 'failed') =>
    brainView({
      jobs: [
        brainJob({
          id: 's',
          kind: 'sync',
          status,
          endedAt: new Date(Date.now() + 1000).toISOString(),
        }),
      ],
    });
  const syncFirst = async (share: FakeHandlers['brain:share']) => {
    const a = setup({ 'brain:share': share });
    const { rerender, unmount } = render(
      <ShareDialog
        brain={brainView({
          jobs: [brainJob({ id: 's', kind: 'sync', status: 'running' })],
        })}
        onClose={vi.fn()}
        onSources={vi.fn()}
      />,
    );
    await goOn();
    await userEvent.click(await screen.findByRole('button', { name: 'Share' }));
    expect(
      await screen.findByText(
        'Syncing first. Shellie shares when that is done…',
      ),
    ).toBeInTheDocument();
    return { a, rerender, unmount };
  };
  const shares = (a: { calls: { channel: string }[] }) =>
    a.calls.filter((c) => c.channel === 'brain:share').length;

  it('does not ask again when the sync fails, and says so', async () => {
    const { a, rerender } = await syncFirst(() => ({
      status: 'syncing' as const,
    }));
    rerender(
      <ShareDialog
        brain={ended('failed')}
        onClose={vi.fn()}
        onSources={vi.fn()}
      />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The sync before sharing failed. Look at the job in Add, Activity, then share again.',
    );
    expect(shares(a)).toBe(1);
  });

  it('asks again only once, and says so when the brain changed meanwhile: never another sync', async () => {
    const { a, rerender } = await syncFirst((input) => ({
      status: input.afterSync ? ('changed' as const) : ('syncing' as const),
    }));
    rerender(
      <ShareDialog
        brain={ended('done')}
        onClose={vi.fn()}
        onSources={vi.fn()}
      />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The brain changed while it synced. Share again.',
    );
    expect(shares(a)).toBe(2);
    expect(
      screen.queryByText('Syncing first. Shellie shares when that is done…'),
    ).not.toBeInTheDocument();
  });
  it('shows the sync it waits on, and comes back with it after the card was left', async () => {
    let n = 0;
    const { a, unmount } = await syncFirst(() =>
      ++n === 1
        ? { status: 'syncing' as const }
        : { status: 'shared' as const, joinLink: 'shellie://join?w' },
    );
    expect(screen.getByText(/^The sync is running/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sharing…' })).toBeDisabled();
    // Leaving the page unmounts the card; opening the brain again brings it back, still waiting.
    unmount();
    const { rerender } = render(
      <ShareDialog
        brain={brainView({
          jobs: [brainJob({ id: 's', kind: 'sync', status: 'queued' })],
        })}
        onClose={vi.fn()}
        onSources={vi.fn()}
      />,
    );
    expect(
      screen.getByText('Syncing first. Shellie shares when that is done…'),
    ).toBeInTheDocument();
    expect(screen.getByText('The sync is queued')).toBeInTheDocument();
    rerender(
      <ShareDialog
        brain={ended('done')}
        onClose={vi.fn()}
        onSources={vi.fn()}
      />,
    );
    expect(await screen.findByLabelText('Join link')).toHaveValue(
      'shellie://join?w',
    );
    expect(shares(a)).toBe(2);
  });

  it('says when the daily limit paused the sync, and resumes it', async () => {
    const { a, rerender } = await syncFirst(() => ({
      status: 'syncing' as const,
    }));
    rerender(
      <ShareDialog
        brain={brainView({
          jobs: [brainJob({ id: 's', kind: 'sync', status: 'paused' })],
        })}
        onClose={vi.fn()}
        onSources={vi.fn()}
      />,
    );
    expect(
      screen.getByText(
        /The sync is paused: this brain reached its daily limit \(12 345 of 500 000 tokens today\)/,
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(a.calls).toContainEqual({
      channel: 'brain:resumeQueue',
      args: ['b1'],
    });
  });

  it('stops waiting when the sync is stopped', async () => {
    const { a, rerender } = await syncFirst(() => ({
      status: 'syncing' as const,
    }));
    rerender(
      <ShareDialog
        brain={brainView({
          jobs: [
            brainJob({
              id: 's',
              kind: 'sync',
              status: 'stopped',
              endedAt: new Date(Date.now() + 1000).toISOString(),
            }),
          ],
        })}
        onClose={vi.fn()}
        onSources={vi.fn()}
      />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The sync before sharing was stopped.',
    );
    expect(shares(a)).toBe(1);
  });

  it('Stop waiting forgets the share', async () => {
    const first = await syncFirst(() => ({ status: 'syncing' as const }));
    first.unmount();
    const onClose = vi.fn();
    const second = render(
      <ShareDialog
        brain={brainView({
          jobs: [brainJob({ id: 's', kind: 'sync', status: 'running' })],
        })}
        onClose={onClose}
        onSources={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Stop waiting' }));
    expect(onClose).toHaveBeenCalled();
    second.unmount();
    render(
      <ShareDialog brain={brainView()} onClose={vi.fn()} onSources={vi.fn()} />,
    );
    await goOn();
    expect(
      await screen.findByRole('button', { name: 'Share' }),
    ).toBeInTheDocument();
  });

  it('Scrub them redacts what the check found, then shares again', async () => {
    let n = 0;
    const a = setup({
      'brain:share': () =>
        ++n === 1
          ? { status: 'secrets' as const, files: ['sources/wiki/Setup.md'] }
          : { status: 'shared' as const, joinLink: 'shellie://join?s' },
      'brain:scrubFound': () => ({ values: 1, files: 2 }),
    });
    render(
      <ShareDialog brain={brainView()} onClose={vi.fn()} onSources={vi.fn()} />,
    );
    await goOn();
    await userEvent.click(await screen.findByRole('button', { name: 'Share' }));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Scrub them' }),
    );
    expect(await screen.findByLabelText('Join link')).toHaveValue(
      'shellie://join?s',
    );
    expect(a.calls).toContainEqual({
      channel: 'brain:scrubFound',
      args: ['b1', ['sources/wiki/Setup.md']],
    });
  });

  it('says so when Scrub them finds nothing, and does not share', async () => {
    const a = setup({
      'brain:share': () => ({
        status: 'secrets' as const,
        files: ['sources/wiki/Setup.md'],
      }),
      'brain:scrubFound': () => ({ values: 0, files: 0 }),
    });
    render(
      <ShareDialog brain={brainView()} onClose={vi.fn()} onSources={vi.fn()} />,
    );
    await goOn();
    await userEvent.click(await screen.findByRole('button', { name: 'Share' }));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Scrub them' }),
    );
    expect(
      await screen.findByText(/Nothing to scrub was found in those files/),
    ).toBeInTheDocument();
    expect(a.calls.filter((c) => c.channel === 'brain:share')).toHaveLength(1);
  });

  // What App's one `ask:progress` listener does with a running job's steps.
  const jobSteps = () =>
    act(() =>
      useStore.getState().setAskProgress(brainJobKey('s'), {
        steps: [
          { kind: 'read', label: 'Read sources/wiki/Setup.md' },
          { kind: 'edit', label: 'Edited wiki/setup.md' },
        ],
        earlier: 10,
        text: '',
      }),
    );

  it('shows the steps of the running sync it waits on', async () => {
    await syncFirst(() => ({ status: 'syncing' as const }));
    jobSteps();
    expect(await screen.findByText('Edited wiki/setup.md')).toBeInTheDocument();
    expect(screen.getByText(/of at most 60:00 · 12 steps/)).toBeInTheDocument();
  });

  it('still shows the latest step when the card opens again mid-run', async () => {
    const first = await syncFirst(() => ({ status: 'syncing' as const }));
    jobSteps();
    first.unmount();
    render(
      <ShareDialog
        brain={brainView({
          jobs: [brainJob({ id: 's', kind: 'sync', status: 'running' })],
        })}
        onClose={vi.fn()}
        onSources={vi.fn()}
      />,
    );
    expect(await screen.findByText('Edited wiki/setup.md')).toBeInTheDocument();
    expect(screen.getByText(/of at most 60:00 · 12 steps/)).toBeInTheDocument();
  });
});
