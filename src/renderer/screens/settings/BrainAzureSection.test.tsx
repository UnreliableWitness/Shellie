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
import { readsTraffic, withTraffic } from '../../../shared/running';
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
  overviews: [],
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

  it('no environments and no press: one quiet Add environment line, no word about Azure CLI', async () => {
    const { calls } = installFakeApi({
      'brain:azure:status': (_id, ask) =>
        status({ az: ask ? 'missing' : 'unknown', account: null }),
    });
    render(<BrainAzureSection brain={ready()} />);
    expect(
      await screen.findByRole('button', { name: 'Add environment' }),
    ).toBeInTheDocument();
    // Not even asked: no environments, no press.
    expect(
      calls
        .filter((c) => c.channel === 'brain:azure:status')
        .map((c) => c.args),
    ).toEqual([['b1', false]]);
    expect(screen.queryByText(/Azure CLI/)).toBeNull();
    expect(screen.queryByText(/Signed in as/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Read now' })).toBeNull();
    expect(screen.queryByText(/Read-only\. Secrets/)).toBeNull();
    expect(calls.some((c) => c.channel === 'brain:azure:choices')).toBe(false);
  });

  it('Add environment with Azure CLI missing: the install step in place, Check again and Cancel', async () => {
    let az: AzureStatus['az'] = 'missing';
    const { calls } = installFakeApi({
      'brain:azure:status': (_id, ask) =>
        status({
          az: ask ? az : 'unknown',
          account: ask && az === 'ok' ? 'ann@acme.com' : null,
        }),
      'brain:azure:choices': choices,
    });
    const user = userEvent.setup();
    render(<BrainAzureSection brain={ready()} />);
    await user.click(
      await screen.findByRole('button', { name: 'Add environment' }),
    );
    expect(
      await screen.findByText('Azure CLI is not installed on this computer.'),
    ).toBeInTheDocument();
    expect(
      calls.filter((c) => c.channel === 'brain:azure:status').at(-1)?.args,
    ).toEqual(['b1', true]);
    expect(
      screen.getByText(
        'Install it from https://learn.microsoft.com/en-us/cli/azure/install-azure-cli, then check again.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open setup' })).toBeNull();
    expect(screen.queryByLabelText('Environment name')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(/Azure CLI/)).toBeNull();
    // Installed meanwhile: Check again asks once more and the form opens.
    await user.click(screen.getByRole('button', { name: 'Add environment' }));
    az = 'ok';
    const before = calls.filter((c) => c.channel === 'brain:azure:status');
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() =>
      expect(
        calls.filter((c) => c.channel === 'brain:azure:status').length,
      ).toBe(before.length + 1),
    );
    expect(
      await screen.findByLabelText('Environment name'),
    ).toBeInTheDocument();
  });

  it('environments but signed out: the sign-in step in place, nothing else', async () => {
    installFakeApi({
      'brain:azure:status': () =>
        status({
          az: 'signed-out',
          account: null,
          config: { environments: [production] },
        }),
    });
    render(<BrainAzureSection brain={ready()} />);
    expect(
      await screen.findByText('You are not signed in to Azure.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Run az login in a terminal, then check again.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Copy command' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open setup' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Read now' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Add environment' }),
    ).toBeNull();
  });

  it('environments: the account, the list, the note and Read now', async () => {
    installFakeApi({
      'brain:azure:status': () =>
        status({ config: { environments: [production] } }),
    });
    render(<BrainAzureSection brain={ready()} />);
    expect(
      await screen.findByText('Signed in as ann@acme.com'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Read now' })).toBeEnabled();
    expect(
      screen.getByText(
        'Read-only. Secrets are kept by name only. Every environment is shared with the brain.',
      ),
    ).toBeInTheDocument();
  });

  it('Open on an environment opens its overview in the brain\u2019s Read view', async () => {
    installFakeApi({
      'brain:azure:status': () =>
        status({
          config: {
            environments: [
              { ...production, name: 'Prod EU' },
              { ...production, name: 'qa' },
            ],
          },
          overviews: ['prod-eu'],
        }),
    });
    render(<BrainAzureSection brain={ready()} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Open Prod EU' }),
    );
    // Never read: no overview to open.
    expect(screen.queryByRole('button', { name: 'Open qa' })).toBeNull();
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'b1',
      open: {
        path: 'sources/azure/prod-eu/overview.md',
        n: expect.any(Number),
      },
    });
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
      await screen.findByText('production: 1 changed'),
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
              {
                name: 'qa',
                resources: 3,
                changed: 0,
                added: 0,
                removed: 0,
                notRefreshed: null,
                failed: [],
                notReadable: [],
                genericOnly: [],
              },
              {
                name: 'test',
                resources: 3,
                changed: 0,
                added: 0,
                removed: 2,
                notRefreshed: null,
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
      within(result).getByText('dev: 2 changed, 1 new'),
    ).toBeInTheDocument();
    expect(
      within(result).getByText('qa: nothing changed.'),
    ).toBeInTheDocument();
    expect(within(result).getByText('test: 2 removed')).toBeInTheDocument();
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

  describe('traffic', () => {
    const dev = {
      name: 'dev',
      subscriptionId: SUB,
      subscriptionName: 'Acme Dev',
      resourceGroups: ['rg-orders'],
    };
    const show = (
      env: AzureConfig['environments'][number],
      over: Parameters<typeof brainView>[0] = {},
      last: AzureReadResult | null = null,
    ) => {
      const saved: AzureConfig[] = [];
      let config: AzureConfig = { environments: [env] };
      installFakeApi({
        'brain:azure:status': () => status({ config, last }),
        'brain:azure:save': (_id, c) => {
          saved.push(c);
          config = c;
          return status({ config, last });
        },
      });
      render(
        <BrainAzureSection
          brain={brainView({ templatesVersion: 33, ...over })}
        />,
      );
      return saved;
    };

    it('is off at first, and switching saves a yes for this place, or takes it back', async () => {
      const saved = show(dev);
      const box = await screen.findByRole('switch', {
        name: 'Read the traffic of dev',
      });
      expect(box).not.toBeChecked();
      await userEvent.click(box);
      expect(readsTraffic(saved[0].environments[0])).toBe(true);
      expect(await screen.findByText('Read with the next read.')).toBeVisible();
      await userEvent.click(box);
      expect(saved[1].environments[0]).toEqual(dev);
    });

    it('asks once more for production', async () => {
      const saved = show(production);
      const box = await screen.findByRole('switch');
      await userEvent.click(box);
      expect(saved).toEqual([]);
      await userEvent.click(screen.getByRole('button', { name: 'No' }));
      expect(box).not.toBeChecked();
      expect(saved).toEqual([]);
      await userEvent.click(box);
      await userEvent.click(
        screen.getByRole('button', { name: 'Yes, read it' }),
      );
      expect(readsTraffic(saved[0].environments[0])).toBe(true);
    });

    it('is off again when the place changed since the yes', async () => {
      show({ ...withTraffic(dev, true), resourceGroups: ['rg-other'] });
      expect(await screen.findByRole('switch')).not.toBeChecked();
    });

    it('needs the skills that know what a service is', async () => {
      show(dev, { templatesVersion: 32 });
      expect(
        await screen.findByText(
          "Update this brain's skills to read its traffic.",
        ),
      ).toBeVisible();
      expect(screen.queryByRole('switch')).toBeNull();
    });

    it.each([
      [{ logs: 1, services: 2, notRefreshed: null }, '2 services seen.'],
      [
        { logs: 0, services: 0, notRefreshed: null },
        'There is no Application Insights in these resource groups.',
      ],
      [
        { logs: 1, services: 2, notRefreshed: 'forbidden' as const },
        /^Its traffic was not read: /,
      ],
    ])('says how the last read went: %o', async (traffic, words) => {
      show(
        withTraffic(dev, true),
        {},
        {
          at: '2026-12-29T09:00:00Z',
          ok: true,
          problem: null,
          environments: [
            {
              name: 'dev',
              resources: 1,
              changed: 0,
              added: 0,
              removed: 0,
              notRefreshed: null,
              failed: [],
              notReadable: [],
              genericOnly: [],
              traffic,
            },
          ],
          committed: true,
        },
      );
      expect(await screen.findByText(words)).toBeVisible();
    });
  });
});
