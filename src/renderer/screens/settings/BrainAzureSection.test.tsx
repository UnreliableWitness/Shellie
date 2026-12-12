import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  TWO_IN_ONE_FOLDER,
  type AzureConfig,
  type AzureReadResult,
  type AzureStatus,
} from '../../../shared/brainAzure';
import { useStore } from '../../store';
import { brainView } from '../../test-helpers/brainFixture';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { BrainAzureSection } from './BrainAzureSection';

const SUB = '11111111-2222-3333-4444-555555555555';
const production = {
  name: 'production',
  subscriptionId: SUB,
  subscriptionName: 'Acme Prod',
  resourceGroups: ['rg-orders'],
};
const status = (over: Partial<AzureStatus> = {}): AzureStatus => ({
  az: 'ok',
  account: 'ann@acme.com',
  config: { environments: [] },
  last: null,
  reading: null,
  ...over,
});
const choices = (_id: string, sub: string | null) => ({
  subscriptions: [{ id: SUB, name: 'Acme Prod' }],
  groups: sub ? ['rg-orders', 'rg-web'] : [],
});
/** A brain on skills v17, the first that read Azure. */
const ready: typeof brainView = (over = {}) =>
  brainView({ templatesVersion: 17, ...over });
const GROUP_RULE =
  'A resource group name can hold letters, digits, - _ . and brackets.';

beforeEach(() => useStore.setState({ screen: { kind: 'home' } }));

describe('BrainAzureSection', () => {
  it('on skills before v17: only the sentence and Update skills', async () => {
    let asked = 0;
    let statusAsked = 0;
    installFakeApi({
      'brain:azure:status': () => {
        statusAsked++;
        return status({ config: { environments: [production] } });
      },
    });
    render(
      <BrainAzureSection
        brain={brainView({ templatesVersion: 16 })}
        onUpdateSkills={() => asked++}
      />,
    );
    expect(
      screen.getByText("Update this brain's skills to read Azure."),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Read now' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Add environment' }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Update skills to read Azure' }),
    );
    expect(asked).toBe(1);
    expect(statusAsked).toBe(0);
  });

  it('signed out: only the sentence and the way to the setup list', async () => {
    installFakeApi({
      'brain:azure:status': () => status({ az: 'signed-out', account: null }),
    });
    render(<BrainAzureSection brain={ready()} />);
    expect(
      await screen.findByText('You are not signed in to Azure.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Read now' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Add environment' }),
    ).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Open setup' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      section: 'user-computer',
    });
  });

  it('az missing: says so, nothing else', async () => {
    installFakeApi({
      'brain:azure:status': () => status({ az: 'missing', account: null }),
    });
    render(<BrainAzureSection brain={ready()} />);
    expect(
      await screen.findByText('Azure CLI is not installed on this computer.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Read now' })).toBeNull();
  });

  it('no environments yet: the account, an empty list and Read now that waits for one', async () => {
    installFakeApi({ 'brain:azure:status': () => status() });
    render(<BrainAzureSection brain={ready()} />);
    expect(
      await screen.findByText('Signed in as ann@acme.com'),
    ).toBeInTheDocument();
    expect(screen.getByText('No environments yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Read now' })).toBeDisabled();
    expect(
      screen.getByText(
        'Read-only. Secrets are kept by name only. Every environment is shared with the brain.',
      ),
    ).toBeInTheDocument();
  });

  it('adds an environment: the typed name, the subscription and the ticked and typed groups', async () => {
    let saved: AzureConfig | null = null;
    const { calls, tracked } = installFakeApi({
      'brain:azure:status': () => status(),
      'brain:azure:choices': choices,
      'brain:azure:save': (_id, config) => {
        saved = config;
        return status({ config });
      },
    });
    const user = userEvent.setup();
    render(<BrainAzureSection brain={ready()} />);
    await user.click(
      await screen.findByRole('button', { name: 'Add environment' }),
    );
    await user.type(screen.getByLabelText('Environment name'), 'production');
    await user.selectOptions(
      await screen.findByLabelText('Subscription'),
      'Acme Prod',
    );
    await user.click(await screen.findByLabelText('rg-orders'));
    await user.type(screen.getByLabelText('Another resource group'), 'rg-x');
    await user.click(screen.getByRole('button', { name: 'Save environment' }));
    await waitFor(() => expect(saved).not.toBeNull());
    expect(saved).toEqual({
      environments: [
        {
          name: 'production',
          subscriptionId: SUB,
          subscriptionName: 'Acme Prod',
          resourceGroups: ['rg-orders', 'rg-x'],
        },
      ],
    });
    expect(
      calls.find((c) => c.channel === 'brain:azure:choices')?.args,
    ).toEqual(['b1', null]);
    expect(tracked).toContainEqual(
      expect.objectContaining({
        name: 'settings.brain',
        props: { action: 'azure-save' },
      }),
    );
    // The form closes and the new environment is listed.
    expect(await screen.findByText('production')).toBeInTheDocument();
    expect(screen.queryByLabelText('Environment name')).toBeNull();
  });

  it('a typed group Azure would refuse: says why, and nothing is saved', async () => {
    const { calls } = installFakeApi({
      'brain:azure:status': () => status(),
      'brain:azure:choices': choices,
      'brain:azure:save': (_id, config) => status({ config }),
    });
    const user = userEvent.setup();
    render(<BrainAzureSection brain={ready()} />);
    await user.click(
      await screen.findByRole('button', { name: 'Add environment' }),
    );
    await user.type(screen.getByLabelText('Environment name'), 'dev');
    await user.selectOptions(
      await screen.findByLabelText('Subscription'),
      'Acme Prod',
    );
    await user.click(await screen.findByLabelText('rg-web'));
    await user.type(screen.getByLabelText('Another resource group'), 'rg&calc');
    expect(screen.getByText(GROUP_RULE)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save environment' }));
    expect(calls.some((c) => c.channel === 'brain:azure:save')).toBe(false);
  });

  it('two names that would share a folder: the schema sentence, no save', async () => {
    const { calls } = installFakeApi({
      'brain:azure:status': () =>
        status({ config: { environments: [production] } }),
      'brain:azure:choices': choices,
    });
    const user = userEvent.setup();
    render(<BrainAzureSection brain={ready()} />);
    await user.click(
      await screen.findByRole('button', { name: 'Add environment' }),
    );
    await user.type(screen.getByLabelText('Environment name'), 'Production');
    expect(screen.getByText(TWO_IN_ONE_FOLDER)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Save environment' }),
    ).toBeDisabled();
    expect(calls.some((c) => c.channel === 'brain:azure:save')).toBe(false);
  });

  it('removes an environment after asking once, and says its files stay', async () => {
    let saved: AzureConfig | null = null;
    const { calls, tracked } = installFakeApi({
      'brain:azure:status': () =>
        status({ config: { environments: [production] } }),
      'brain:azure:save': (_id, config) => {
        saved = config;
        return status({ config });
      },
    });
    const user = userEvent.setup();
    render(<BrainAzureSection brain={ready()} />);
    await user.click(
      await screen.findByRole('button', { name: 'Remove production' }),
    );
    expect(
      screen.getByText(
        'Remove production? Its files stay in the brain until you delete the folder.',
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep' }));
    expect(calls.some((c) => c.channel === 'brain:azure:save')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Remove production' }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(saved).toEqual({ environments: [] }));
    expect(
      await screen.findByText(
        'Its files stay in the brain until you delete the folder sources/azure/production.',
      ),
    ).toBeInTheDocument();
    expect(tracked).toContainEqual(
      expect.objectContaining({
        name: 'settings.brain',
        props: { action: 'azure-remove' },
      }),
    );
  });

  it('a group Azure CLI offers that Shellie will not pass: shown, not tickable, never saved', async () => {
    let saved: AzureConfig | null = null;
    installFakeApi({
      'brain:azure:status': () => status(),
      'brain:azure:choices': (_id, sub) => ({
        subscriptions: [{ id: SUB, name: 'Acme Prod' }],
        groups: sub ? ['rg-é', 'rg-orders'] : [],
      }),
      'brain:azure:save': (_id, config) => {
        saved = config;
        return status({ config });
      },
    });
    const user = userEvent.setup();
    render(<BrainAzureSection brain={ready()} />);
    await user.click(
      await screen.findByRole('button', { name: 'Add environment' }),
    );
    await user.type(screen.getByLabelText('Environment name'), 'dev');
    await user.selectOptions(
      await screen.findByLabelText('Subscription'),
      'Acme Prod',
    );
    const odd = await screen.findByRole('checkbox', { name: /rg-é/ });
    expect(odd).toBeDisabled();
    expect(
      screen.getByText(
        'cannot be read: its name holds characters Shellie will not pass to Azure CLI',
      ),
    ).toBeInTheDocument();
    await user.click(odd);
    await user.click(screen.getByLabelText('rg-orders'));
    await user.click(screen.getByRole('button', { name: 'Save environment' }));
    await waitFor(() =>
      expect(saved?.environments[0].resourceGroups).toEqual(['rg-orders']),
    );
  });

  it('a config the schema refuses is not sent, and says why', async () => {
    const { calls } = installFakeApi({
      'brain:azure:status': () => status(),
      // Not a GUID: Azure CLI never gets it.
      'brain:azure:choices': (_id, sub) => ({
        subscriptions: [{ id: 'not-a-guid', name: 'Odd' }],
        groups: sub ? ['rg-orders'] : [],
      }),
    });
    const user = userEvent.setup();
    render(<BrainAzureSection brain={ready()} />);
    await user.click(
      await screen.findByRole('button', { name: 'Add environment' }),
    );
    await user.type(screen.getByLabelText('Environment name'), 'dev');
    await user.selectOptions(
      await screen.findByLabelText('Subscription'),
      'Odd',
    );
    await user.click(await screen.findByLabelText('rg-orders'));
    await user.click(screen.getByRole('button', { name: 'Save environment' }));
    expect(
      await screen.findByText(
        'Each environment needs a name, a subscription and at least one resource group, each a name Azure allows.',
      ),
    ).toBeInTheDocument();
    expect(calls.some((c) => c.channel === 'brain:azure:save')).toBe(false);
  });

  it('subscriptions that could not be read: says so with Try again', async () => {
    let fail = true;
    installFakeApi({
      'brain:azure:status': () => status(),
      'brain:azure:choices': (id, sub) =>
        fail
          ? Promise.reject(new Error('Azure: the read failed'))
          : choices(id, sub),
    });
    const user = userEvent.setup();
    render(<BrainAzureSection brain={ready()} />);
    await user.click(
      await screen.findByRole('button', { name: 'Add environment' }),
    );
    expect(
      await screen.findByText('Your subscriptions could not be read.'),
    ).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await user.selectOptions(
      await screen.findByLabelText('Subscription'),
      'Acme Prod',
    );
    expect(
      screen.queryByText('Your subscriptions could not be read.'),
    ).toBeNull();
  });

  it('a typed group already ticked in another case is not added twice', async () => {
    let saved: AzureConfig | null = null;
    installFakeApi({
      'brain:azure:status': () => status(),
      'brain:azure:choices': choices,
      'brain:azure:save': (_id, config) => {
        saved = config;
        return status({ config });
      },
    });
    const user = userEvent.setup();
    render(<BrainAzureSection brain={ready()} />);
    await user.click(
      await screen.findByRole('button', { name: 'Add environment' }),
    );
    await user.type(screen.getByLabelText('Environment name'), 'dev');
    await user.selectOptions(
      await screen.findByLabelText('Subscription'),
      'Acme Prod',
    );
    await user.click(await screen.findByLabelText('rg-orders'));
    await user.type(
      screen.getByLabelText('Another resource group'),
      'RG-Orders',
    );
    await user.click(screen.getByRole('button', { name: 'Save environment' }));
    await waitFor(() =>
      expect(saved?.environments[0].resourceGroups).toEqual(['rg-orders']),
    );
  });

  it('after Read now the last read shows, even without the closing progress event', async () => {
    let done = false;
    const last: AzureReadResult = {
      ok: true,
      problem: null,
      at: '2026-12-12T10:00:00.000Z',
      committed: true,
      environments: [
        {
          name: 'production',
          resources: 4,
          changed: 1,
          added: 0,
          removed: 0,
          notRefreshed: null,
          failed: [],
          notReadable: [],
          genericOnly: [],
        },
      ],
    };
    installFakeApi({
      'brain:azure:status': () =>
        status({
          config: { environments: [production] },
          last: done ? last : null,
        }),
      'brain:azure:read': () => {
        done = true;
        return last;
      },
    });
    render(<BrainAzureSection brain={ready()} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Read now' }),
    );
    expect(
      await screen.findByText('production: 1 changed, 0 added, 0 removed.'),
    ).toBeInTheDocument();
  });

  it('Read now: reads, shows the progress, and Stop stops it', async () => {
    let finish: (r: AzureReadResult) => void = () => undefined;
    const { calls, emit, tracked } = installFakeApi({
      'brain:azure:status': () =>
        status({ config: { environments: [production] } }),
      'brain:azure:read': () =>
        new Promise<AzureReadResult>((resolve) => (finish = resolve)),
      'brain:azure:stop': () => undefined,
    });
    render(<BrainAzureSection brain={ready()} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Read now' }),
    );
    expect(calls.some((c) => c.channel === 'brain:azure:read')).toBe(true);
    // Another brain's read is not this one's.
    act(() =>
      emit('brain:azure:progress', {
        id: 'other',
        progress: { environment: 'dev', done: 1, total: 2 },
      }),
    );
    expect(screen.queryByText('Reading dev: 1 of 2')).toBeNull();
    act(() =>
      emit('brain:azure:progress', {
        id: 'b1',
        progress: { environment: 'production', done: 31, total: 48 },
      }),
    );
    expect(
      screen.getByText('Reading production: 31 of 48'),
    ).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '31',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(calls.some((c) => c.channel === 'brain:azure:stop')).toBe(true);
    await act(async () => {
      emit('brain:azure:progress', { id: 'b1', progress: null });
      finish({
        ok: false,
        problem: null,
        at: '2026-12-12T10:00:00.000Z',
        environments: [],
        committed: false,
      });
    });
    expect(
      await screen.findByText('Stopped. Nothing was written.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    for (const action of ['azure-read', 'azure-stop'])
      expect(tracked).toContainEqual(
        expect.objectContaining({
          name: 'settings.brain',
          props: { action },
        }),
      );
  });

  it('a read in progress when the section opens shows its progress', async () => {
    installFakeApi({
      'brain:azure:status': () =>
        status({
          config: { environments: [production] },
          reading: { environment: 'production', done: 3, total: 10 },
        }),
    });
    render(<BrainAzureSection brain={ready()} />);
    expect(
      await screen.findByText('Reading production: 3 of 10'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
  });

  it('the last result in plain words: one environment not refreshed, the rest counted', async () => {
    const dev = { ...production, name: 'dev', resourceGroups: ['rg-dev'] };
    installFakeApi({
      'brain:azure:status': () =>
        status({
          config: { environments: [dev, production] },
          last: {
            ok: true,
            problem: null,
            at: '2026-12-12T10:00:00.000Z',
            committed: true,
            environments: [
              {
                name: 'dev',
                resources: 12,
                changed: 2,
                added: 1,
                removed: 0,
                notRefreshed: null,
                failed: [],
                notReadable: ['ca-orders-api: sign-in'],
                genericOnly: ['Microsoft.Foo/bars'],
              },
              {
                name: 'production',
                resources: 0,
                changed: 0,
                added: 0,
                removed: 0,
                notRefreshed: 'forbidden',
                failed: [],
                notReadable: [],
                genericOnly: [],
              },
            ],
          },
        }),
    });
    render(<BrainAzureSection brain={ready()} />);
    const result = await screen.findByRole('region', { name: 'Last read' });
    expect(
      within(result).getByText('dev: 2 changed, 1 added, 0 removed.'),
    ).toBeInTheDocument();
    expect(
      within(result).getByText('You have no access to production.'),
    ).toBeInTheDocument();
    expect(
      within(result).getByText(
        'Not readable with your rights: ca-orders-api: sign-in',
      ),
    ).toBeInTheDocument();
    expect(
      within(result).getByText('Only a general read: Microsoft.Foo/bars'),
    ).toBeInTheDocument();
    // The rows say it too: a count and the day, or the reason.
    const rows = screen.getByRole('list', { name: 'Azure environments' });
    expect(within(rows).getByText(/12 resources, read on/)).toBeInTheDocument();
    expect(
      within(rows).getByText('You have no access to production.'),
    ).toBeInTheDocument();
    // Never a raw problem code.
    expect(screen.queryByText(/forbidden/)).toBeNull();
  });

  it('a shared brain kept by someone else: read-only, but Read now stays', async () => {
    installFakeApi({
      'brain:azure:status': () =>
        status({ config: { environments: [production] } }),
    });
    const brain = ready({
      sharing: {} as never,
      keeper: { me: false, name: 'Bo', members: [] } as never,
    });
    render(<BrainAzureSection brain={brain} />);
    expect(await screen.findByText('production')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Add environment' }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Remove production' }),
    ).toBeNull();
    expect(screen.getByRole('button', { name: 'Read now' })).toBeEnabled();
    expect(
      screen.getByText('Bo, who keeps this brain, chooses its environments.'),
    ).toBeInTheDocument();
  });

  it('an archived brain: read-only, and no read', async () => {
    installFakeApi({
      'brain:azure:status': () =>
        status({ config: { environments: [production] } }),
    });
    render(<BrainAzureSection brain={ready({ archived: true })} />);
    expect(await screen.findByText('production')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Add environment' }),
    ).toBeNull();
    expect(screen.getByRole('button', { name: 'Read now' })).toBeDisabled();
  });
});
