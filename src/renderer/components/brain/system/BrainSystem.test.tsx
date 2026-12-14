import type { ComponentProps } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrainPageRow } from '../../../../shared/brain';
import type {
  SystemEnvironment,
  SystemFact,
  SystemLine,
  SystemMap,
  SystemPart,
  SystemResource,
} from '../../../../shared/brainSystemMap';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { BrainSystem } from './BrainSystem';
import { useSystemMap } from './useSystemMap';

// ---------------------------------------------------------------- fixtures

const FILE: Record<string, string> = {
  'microsoft.app/containerapps': 'containerapps',
  'microsoft.app/managedenvironments': 'managedenvironments',
  'microsoft.sql/servers': 'servers',
  'microsoft.storage/storageaccounts': 'storageaccounts',
  'microsoft.servicebus/namespaces': 'namespaces',
  'microsoft.keyvault/vaults': 'vaults',
  'microsoft.apimanagement/service': 'service',
  'microsoft.containerregistry/registries': 'registries',
  'microsoft.insights/components': 'components',
  'microsoft.operationalinsights/workspaces': 'workspaces',
};
const CA = 'microsoft.app/containerapps';
const CAE = 'microsoft.app/managedenvironments';
const SQL = 'microsoft.sql/servers';
const ST = 'microsoft.storage/storageaccounts';
const SB = 'microsoft.servicebus/namespaces';
const KV = 'microsoft.keyvault/vaults';
const APIM = 'microsoft.apimanagement/service';
const ACR = 'microsoft.containerregistry/registries';
const APPI = 'microsoft.insights/components';
const LOG = 'microsoft.operationalinsights/workspaces';

const P = (
  kind: string,
  name: string,
  parts: SystemPart[] = [],
): SystemPart => ({ kind, name, facts: [], parts });

function res(
  slug: string,
  name: string,
  type: string,
  group: string,
  parts: SystemPart[] = [],
  facts: SystemFact[] = [],
): SystemResource {
  const base = `${FILE[type]}-${name}`;
  return {
    key: `${slug}/${base}`,
    file: `sources/azure/${slug}/${base}.md`,
    id: `/subscriptions/s/resourceGroups/${group}/providers/${type}/${name}`,
    name,
    type,
    group,
    location: 'westeurope',
    facts,
    parts,
    moreNotListed: [],
  };
}

const API_KEY = 'dev/containerapps-ca-orders-api';

function dev(): SystemEnvironment {
  const O = 'rg-orders-dev';
  const S = 'rg-shared-dev';
  const r = (
    ...a: Parameters<typeof res> extends [string, ...infer T] ? T : never
  ) => res('dev', ...a);
  const resources = [
    r(
      'ca-orders-api',
      CA,
      O,
      [P('container', 'orders-api'), P('scale rule', 'http-scale')],
      [
        { label: 'Ingress', text: 'external, port 8080' },
        { label: 'Scale', text: '1 to 5 replicas' },
        {
          label: 'May',
          text: 'Key Vault Secrets User on kv-orders-dev (resource)',
        },
        { label: 'May', text: 'Reader on kv-twice (resource)' },
        {
          label: 'May',
          text: 'Secrets Reader on kv-twice/db-pass (part of a resource)',
        },
      ],
    ),
    r('ca-orders-worker', CA, O, [P('container', 'orders-worker')]),
    r('ca-shop-web', CA, O),
    r('cae-orders-dev', CAE, O),
    r('sql-orders-dev', SQL, O, [P('database', 'orders')]),
    r('storordersdev', ST, O),
    {
      ...r('sb-orders-dev', SB, O, [P('queue', 'orders-in')]),
      moreNotListed: ['queue'],
    },
    r('kv-orders-dev', KV, O),
    r('apim-shop-dev', APIM, S, [P('backend', 'x')]),
    r('acrordersdev', ACR, S),
    r('appi-shop-dev', APPI, S),
    r('log-shop-dev', LOG, S),
  ];
  const key = (name: string) => resources.find((x) => x.name === name)!.key;
  const L = (
    kind: SystemLine['kind'],
    from: string,
    to: string,
    text: string,
  ): SystemLine => ({ kind, from: key(from), to: key(to), text });
  return {
    slug: 'dev',
    name: 'Dev',
    readOn: '2026-12-14 07:12 UTC',
    notRefreshed: false,
    subscription: 'Contoso dev',
    groups: [O, S],
    resources,
    lines: [
      L('runs-in', 'ca-orders-api', 'cae-orders-dev', 'runs in'),
      L('runs-in', 'ca-orders-worker', 'cae-orders-dev', 'runs in'),
      L('runs-in', 'ca-shop-web', 'cae-orders-dev', 'runs in'),
      L('may', 'ca-orders-api', 'kv-orders-dev', 'Key Vault Secrets User'),
      L('may', 'ca-orders-api', 'acrordersdev', 'AcrPull'),
      L('points-at', 'apim-shop-dev', 'ca-orders-api', 'backend x points at'),
    ],
    notReadable: [],
    failed: [],
  };
}

function prod(): SystemEnvironment {
  return {
    slug: 'prod',
    name: 'Production',
    readOn: '2026-12-13 07:00 UTC',
    notRefreshed: true,
    subscription: 'Contoso prod',
    groups: ['rg-orders-prod'],
    resources: [res('prod', 'kv-orders-prod', KV, 'rg-orders-prod')],
    lines: [],
    notReadable: ['rg-secret', 'rg-hidden'],
    failed: ['rg-broken'],
  };
}

const PAGE_PATHS = Array.from({ length: 7 }, (_, i) => `wiki/orders-${i}.md`);

function sample(): SystemMap {
  return {
    environments: [dev(), prod()],
    pagesByResource: { 'ca-orders-api': PAGE_PATHS },
    resourcesByPage: Object.fromEntries(
      PAGE_PATHS.map((p) => [p, ['ca-orders-api']]),
    ),
  };
}

const row = (path: string, title: string): BrainPageRow => ({
  path,
  title,
  summary: '',
  type: 'other',
  lastUpdated: null,
  confidence: null,
  verified: null,
  changedSinceVerified: false,
  sources: [],
  linkedFrom: [],
  pictures: [],
});
const PAGES = PAGE_PATHS.map((p, i) => row(p, `Orders page ${i}`));

function setup({
  map = sample(),
  resource,
}: { map?: SystemMap; resource?: string } = {}) {
  const fake = installFakeApi({ 'brain:azure:map': () => map });
  const onOpenPage = vi.fn();
  const onOpenSource = vi.fn();
  const onOpenAzure = vi.fn();
  const view = render(
    <WithMap
      brainId="b1"
      pages={PAGES}
      resource={resource}
      onOpenPage={onOpenPage}
      onOpenSource={onOpenSource}
      onOpenAzure={onOpenAzure}
    />,
  );
  return { ...fake, ...view, onOpenPage, onOpenSource, onOpenAzure };
}

const strip = () => screen.getByRole('region', { name: 'Details' });
const trail = () => screen.getByRole('navigation', { name: 'Where you are' });
const card = (name: string | RegExp) =>
  screen.getByRole('button', {
    name: typeof name === 'string' ? new RegExp(`^${name}\\b`) : name,
  });
const findCard = async (name: string) =>
  screen.findByRole('button', { name: new RegExp(`^${name}\\b`) });

async function openOrdersGroup() {
  await userEvent.click(await findCard('rg-orders-dev'));
  await userEvent.click(card('rg-orders-dev'));
}

beforeEach(() => {
  localStorage.clear();
});

/** What the Brain screen does: loads the map once and hands it down. */
function WithMap(
  props: Omit<ComponentProps<typeof BrainSystem>, 'map' | 'failed' | 'onRetry'>,
) {
  const { map, failed, reload } = useSystemMap(props.brainId);
  return <BrainSystem {...props} map={map} failed={failed} onRetry={reload} />;
}

describe('BrainSystem', () => {
  it('opens on the overview of the first environment, with one switch button per environment', async () => {
    setup();
    await findCard('rg-orders-dev');
    expect(card('rg-shared-dev')).toBeInTheDocument();
    const envs = within(
      screen.getByRole('group', { name: 'Environment' }),
    ).getAllByRole('button');
    expect(envs.map((b) => b.textContent)).toEqual(['Dev', 'Production']);
    expect(envs[0]).toHaveAttribute('aria-pressed', 'true');
    expect(envs[1]).toHaveAttribute('aria-pressed', 'false');
    // Nothing selected: the strip shows the environment.
    expect(within(strip()).getByText('Dev')).toBeInTheDocument();
  });

  it('opens on the environment remembered for this brain when it still exists', async () => {
    localStorage.setItem('shellie.brain.system.env.b1', 'prod');
    setup();
    await findCard('rg-orders-prod');
    expect(screen.getByRole('button', { name: 'Production' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('ignores a remembered environment that is gone, and remembers the one chosen', async () => {
    localStorage.setItem('shellie.brain.system.env.b1', 'gone');
    setup();
    await findCard('rg-orders-dev');
    await userEvent.click(screen.getByRole('button', { name: 'Production' }));
    await findCard('rg-orders-prod');
    expect(localStorage.getItem('shellie.brain.system.env.b1')).toBe('prod');
  });

  it('a click selects a group, a second click opens it, the trail goes back', async () => {
    const { tracked } = setup();
    await userEvent.click(await findCard('rg-orders-dev'));
    expect(card('rg-orders-dev')).toHaveAttribute('aria-pressed', 'true');
    expect(within(strip()).getByText('rg-orders-dev')).toBeInTheDocument();
    expect(within(strip()).getByText(/8 resources/)).toBeInTheDocument();
    await userEvent.click(card('rg-orders-dev'));
    await findCard('ca-orders-api');
    expect(trail()).toHaveTextContent('Dev›rg-orders-dev');
    expect(tracked.some((t) => t.props?.action === 'system-look-inside')).toBe(
      true,
    );
    await userEvent.click(within(trail()).getByRole('button', { name: 'Dev' }));
    await findCard('rg-shared-dev');
    expect(screen.queryByRole('button', { name: /^ca-orders-api/ })).toBeNull();
  });

  it('Look inside and Enter open the selected group; Escape goes back', async () => {
    setup();
    await userEvent.click(await findCard('rg-orders-dev'));
    await userEvent.click(
      within(strip()).getByRole('button', { name: 'Look inside' }),
    );
    await findCard('ca-orders-api');
    await userEvent.keyboard('{Escape}');
    await findCard('rg-shared-dev');
    card('rg-shared-dev').focus();
    await userEvent.keyboard('{Enter}');
    await findCard('apim-shop-dev');
    expect(trail()).toHaveTextContent('Dev›rg-shared-dev');
  });

  it('a selected resource shows its kind, file, facts, what was read and the pages that name it', async () => {
    const { onOpenPage, onOpenSource, tracked } = setup();
    await openOrdersGroup();
    await userEvent.click(card('ca-orders-api'));
    const s = within(strip());
    expect(s.getByText('ca-orders-api')).toBeInTheDocument();
    expect(s.getByText('container app')).toBeInTheDocument();
    expect(
      s.getByText('sources/azure/dev/containerapps-ca-orders-api.md'),
    ).toBeInTheDocument();
    expect(
      s.getByText('Ingress: external, port 8080 · Scale: 1 to 5 replicas'),
    ).toBeInTheDocument();
    expect(s.queryByText(/^May:/)).toBeNull();
    expect(s.getByText('Read from Azure:')).toBeInTheDocument();
    for (const words of [
      'may use kv-orders-dev as Key Vault Secrets User',
      'runs in cae-orders-dev',
      'backend x of apim-shop-dev points at this',
      // A role whose target was not drawn (its name is not one resource of the environment) still shows.
      'may use kv-twice as Reader',
      // In the same words as a drawn one.
      'may use kv-twice as Secrets Reader on db-pass',
    ])
      expect(s.getByText(words)).toBeInTheDocument();
    expect(s.getByText('Pages that name this resource:')).toBeInTheDocument();
    for (let i = 0; i < 5; i++)
      expect(
        s.getByRole('button', { name: `Orders page ${i}` }),
      ).toBeInTheDocument();
    expect(s.queryByRole('button', { name: 'Orders page 5' })).toBeNull();
    expect(s.getByText('and 2 more')).toBeInTheDocument();

    await userEvent.click(s.getByRole('button', { name: 'Orders page 2' }));
    expect(onOpenPage).toHaveBeenCalledWith('wiki/orders-2.md');
    expect(tracked.some((t) => t.props?.action === 'system-open-page')).toBe(
      true,
    );
    // No resource, page, group or environment name goes out.
    expect(JSON.stringify(tracked)).not.toMatch(/orders|rg-|Dev/);

    await userEvent.click(s.getByRole('button', { name: 'Open in the brain' }));
    expect(onOpenSource).toHaveBeenCalledWith(
      'sources/azure/dev/containerapps-ca-orders-api.md',
    );
  });

  it('a resource no page names says so, and one without parts offers no Look inside', async () => {
    setup();
    await openOrdersGroup();
    await userEvent.click(card('kv-orders-dev'));
    const s = within(strip());
    expect(s.getByText('No page names this resource.')).toBeInTheDocument();
    expect(s.queryByRole('button', { name: 'Look inside' })).toBeNull();
  });

  it('a resource with parts opens to its parts; a cut list says more exist', async () => {
    setup();
    await openOrdersGroup();
    await userEvent.click(card('sb-orders-dev'));
    await userEvent.click(
      within(strip()).getByRole('button', { name: 'Look inside' }),
    );
    await findCard('orders-in');
    expect(trail()).toHaveTextContent('Dev›rg-orders-dev›sb-orders-dev');
    expect(
      screen.getByText('More queues exist than are listed here.'),
    ).toBeInTheDocument();
    await userEvent.click(card('orders-in'));
    expect(within(strip()).getByText('queue')).toBeInTheDocument();
    expect(
      within(strip()).getByText(
        'read from sources/azure/dev/namespaces-sb-orders-dev.md',
      ),
    ).toBeInTheDocument();
    await userEvent.click(
      within(strip()).getByRole('button', { name: 'Back one level' }),
    );
    await findCard('kv-orders-dev');
  });

  it('a host frame label selects the host', async () => {
    setup();
    await openOrdersGroup();
    await userEvent.click(
      screen.getByRole('button', { name: /^cae-orders-dev ·/ }),
    );
    expect(
      within(strip()).getByText('ca-orders-api runs in this'),
    ).toBeInTheDocument();
  });

  it('says when the environment was read, what was not, and links to Sources', async () => {
    const { onOpenAzure } = setup();
    await findCard('rg-orders-dev');
    expect(
      screen.getByText('Read on 2026-12-14 07:12 UTC'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Not refreshed on the last read')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Production' }));
    await findCard('rg-orders-prod');
    expect(
      screen.getByText('Read on 2026-12-13 07:00 UTC'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Not refreshed on the last read'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Not readable: rg-secret, rg-hidden'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Failed on the last read: rg-broken'),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Read now in Sources' }),
    );
    expect(onOpenAzure).toHaveBeenCalled();
  });

  it('shows the legend in plain words', async () => {
    setup();
    await findCard('rg-orders-dev');
    for (const words of [
      'may use: a role read from Azure',
      'address points at',
      'frame: runs in',
      'dashed card: outside this group',
    ])
      expect(screen.getByText(words)).toBeInTheDocument();
  });

  it('a resource route opens its environment and group with it selected', async () => {
    setup({ resource: API_KEY });
    await findCard('ca-orders-api');
    expect(card('ca-orders-api')).toHaveAttribute('aria-pressed', 'true');
    expect(trail()).toHaveTextContent('Dev›rg-orders-dev');
    expect(
      within(strip()).getByText('runs in cae-orders-dev'),
    ).toBeInTheDocument();
  });

  it('a resource route in another environment opens that one', async () => {
    setup({ resource: 'prod/vaults-kv-orders-prod' });
    await findCard('kv-orders-prod');
    expect(
      within(screen.getByRole('group', { name: 'Environment' })).getByRole(
        'button',
        { name: 'Production' },
      ),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('an unknown resource route opens the overview', async () => {
    setup({ resource: 'dev/containerapps-nope' });
    await findCard('rg-orders-dev');
    expect(screen.queryByRole('button', { name: /^ca-orders-api/ })).toBeNull();
  });

  it('with no environments says Azure was not read and links to Sources', async () => {
    const { onOpenAzure } = setup({
      map: { environments: [], pagesByResource: {}, resourcesByPage: {} },
    });
    expect(
      await screen.findByText('Shellie has not read Azure for this brain yet.'),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Set up in Sources' }),
    );
    expect(onOpenAzure).toHaveBeenCalled();
  });

  it('has a help tip next to the title on what the map is drawn from', async () => {
    setup();
    await findCard('rg-orders-dev');
    await userEvent.hover(screen.getByRole('button', { name: /^Help: / }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Drawn from the files Shellie wrote when it last read Azure. Arrows are role assignments and addresses that were read; nothing is inferred.',
    );
  });

  it('draws the arrows in one hidden svg, the selected ones last and bright', async () => {
    const { container } = setup();
    await openOrdersGroup();
    const svgs = container.querySelectorAll('svg.brain-system-arrows');
    expect(svgs).toHaveLength(1);
    expect(svgs[0]).toHaveAttribute('aria-hidden', 'true');
    await userEvent.click(card('kv-orders-dev'));
    const paths = [...svgs[0].querySelectorAll('path')];
    const hot = paths.filter((p) => p.classList.contains('is-hot'));
    expect(hot.length).toBeGreaterThan(0);
    expect(paths.slice(-hot.length)).toEqual(hot);
    expect(paths.some((p) => p.classList.contains('is-dim'))).toBe(true);
  });
});

describe('useSystemMap', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function Probe({ brainId }: { brainId: string }) {
    const { map, failed } = useSystemMap(brainId);
    return (
      <span>
        {failed ? 'failed' : map ? `${map.environments.length} envs` : 'none'}
      </span>
    );
  }

  it('loads on mount and again when this brain changes, not another', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let n = 0;
    const fake = installFakeApi({
      'brain:azure:map': () => {
        n++;
        return sample();
      },
    });
    render(<Probe brainId="b1" />);
    expect(await screen.findByText('2 envs')).toBeInTheDocument();
    expect(n).toBe(1);
    act(() => fake.emit('brain:changed', { brainId: 'b2' }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(n).toBe(1);
    act(() => fake.emit('brain:changed', { brainId: 'b1' }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    await waitFor(() => expect(n).toBe(2));
  });

  it('asks for nothing while it is not enabled, and asks once it is', async () => {
    const fake = installFakeApi({ 'brain:azure:map': () => sample() });
    function Off({ on }: { on: boolean }) {
      const { map } = useSystemMap('b1', on);
      return <span>{map ? 'loaded' : 'none'}</span>;
    }
    const { rerender } = render(<Off on={false} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(fake.calls.filter((c) => c.channel === 'brain:azure:map')).toEqual(
      [],
    );
    rerender(<Off on />);
    expect(await screen.findByText('loaded')).toBeInTheDocument();
  });

  it('says when the map could not be read', async () => {
    installFakeApi({
      'brain:azure:map': () => {
        throw new Error('no');
      },
    });
    render(<Probe brainId="b1" />);
    expect(await screen.findByText('failed')).toBeInTheDocument();
  });
});

describe('BrainSystem focus, reload and labels', () => {
  const noop = () => undefined;
  const view = (map: SystemMap | null, failed = false) => (
    <BrainSystem
      brainId="b1"
      map={map}
      failed={failed}
      onRetry={noop}
      pages={PAGES}
      resource={undefined}
      onOpenPage={noop}
      onOpenSource={noop}
      onOpenAzure={noop}
    />
  );
  const heading = () => within(trail()).getByRole('heading');

  it('going in puts the focus on the level heading; going back on the card just left', async () => {
    installFakeApi();
    render(view(sample()));
    await userEvent.click(card('rg-orders-dev'));
    await userEvent.click(card('rg-orders-dev'));
    await waitFor(() => expect(heading()).toHaveFocus());
    expect(heading()).toHaveTextContent('rg-orders-dev');
    await userEvent.click(card('sb-orders-dev'));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(heading()).toHaveTextContent('sb-orders-dev'));
    expect(heading()).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(card('sb-orders-dev')).toHaveFocus());
    // The trail back to the overview: the group card left.
    await userEvent.click(within(trail()).getByRole('button', { name: 'Dev' }));
    await waitFor(() => expect(card('rg-orders-dev')).toHaveFocus());
  });

  it('expanding a bundle focuses its first card, showing it as one card again focuses the bundle', async () => {
    installFakeApi();
    const map = sample();
    const d = map.environments[0];
    for (const n of ['stora1', 'stora2', 'stora3', 'stora4', 'stora5'])
      d.resources.push(res('dev', n, ST, 'rg-orders-dev'));
    render(view(map));
    await userEvent.click(card('rg-orders-dev'));
    await userEvent.click(card('rg-orders-dev'));
    await userEvent.click(card(/^6 storage accounts/));
    await waitFor(() => expect(card('stora1')).toHaveFocus());
    await userEvent.click(card('stora1'));
    await userEvent.click(
      within(strip()).getByRole('button', { name: 'Show them as one card' }),
    );
    await waitFor(() => expect(card(/^6 storage accounts/)).toHaveFocus());
  });

  it('a new map without the open group falls back to the overview', async () => {
    installFakeApi();
    const { rerender } = render(view(sample()));
    await userEvent.click(card('rg-orders-dev'));
    await userEvent.click(card('rg-orders-dev'));
    await userEvent.click(card('sb-orders-dev'));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(heading()).toHaveTextContent('sb-orders-dev'));
    const next = sample();
    const d = next.environments[0];
    d.resources = d.resources.filter((r) => r.group !== 'rg-orders-dev');
    d.lines = [];
    d.groups = ['rg-shared-dev'];
    rerender(view(next));
    expect(heading()).toHaveTextContent('Dev');
    expect(within(trail()).queryAllByRole('button')).toHaveLength(0);
    expect(card('rg-shared-dev')).toBeInTheDocument();
  });

  it('a new map without the open resource goes to its group; a gone selection is cleared', async () => {
    installFakeApi();
    const { rerender } = render(view(sample()));
    await userEvent.click(card('rg-orders-dev'));
    await userEvent.click(card('rg-orders-dev'));
    await userEvent.click(card('sb-orders-dev'));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(heading()).toHaveTextContent('sb-orders-dev'));
    const without = (names: string[]) => {
      const next = sample();
      const d = next.environments[0];
      d.resources = d.resources.filter((r) => !names.includes(r.name));
      d.lines = d.lines.filter(
        (l) =>
          d.resources.some((r) => r.key === l.from) &&
          d.resources.some((r) => r.key === l.to),
      );
      return next;
    };
    rerender(view(without(['sb-orders-dev'])));
    expect(heading()).toHaveTextContent('rg-orders-dev');
    await userEvent.click(card('kv-orders-dev'));
    expect(within(strip()).getByText('kv-orders-dev')).toBeInTheDocument();
    rerender(view(without(['sb-orders-dev', 'kv-orders-dev'])));
    expect(screen.queryByRole('button', { name: /^kv-orders-dev/ })).toBeNull();
    expect(
      screen
        .getAllByRole('button', { pressed: true })
        .filter((b) => b.classList.contains('brain-system-card')),
    ).toHaveLength(0);
    expect(within(strip()).getByText('resource group')).toBeInTheDocument();
  });

  it('Escape with a help tip open closes the tip and stays on the level', async () => {
    installFakeApi();
    render(view(sample()));
    await userEvent.click(card('rg-orders-dev'));
    await userEvent.click(card('rg-orders-dev'));
    await userEvent.hover(screen.getByRole('button', { name: /^Help: / }));
    await screen.findByRole('tooltip');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    expect(heading()).toHaveTextContent('rg-orders-dev');
  });

  it('a reload that fails after a map was shown keeps the map and says so', async () => {
    installFakeApi();
    const map = sample();
    const { rerender } = render(view(map));
    expect(screen.queryByRole('status')).toBeNull();
    rerender(view(map, true));
    expect(screen.getByRole('status')).toHaveTextContent(
      'It could not be read again.',
    );
    expect(card('rg-orders-dev')).toBeInTheDocument();
  });

  it('keeps arrow labels inside the map', async () => {
    installFakeApi();
    const { container } = render(view(sample()));
    const canvas = container.querySelector(
      '.brain-system-canvas',
    ) as HTMLElement;
    const width = parseFloat(canvas.style.width);
    const labels = [
      ...container.querySelectorAll<HTMLElement>('.brain-system-label'),
    ];
    expect(labels.length).toBeGreaterThan(0);
    for (const l of labels) {
      const left = parseFloat(l.style.left);
      expect(left).toBeGreaterThanOrEqual(0);
      expect(left + parseFloat(l.style.width)).toBeLessThanOrEqual(width);
    }
  });
});
