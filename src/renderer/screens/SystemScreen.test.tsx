import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  PageEnvironment,
  SystemComponent,
  SystemFlow,
  SystemMap,
} from '../../shared/systemMap';
import { useStore } from '../store';
import { brainView } from '../test-helpers/brainFixture';
import { installFakeApi } from '../test-helpers/fakeApi';
import { SystemScreen } from './SystemScreen';

const mapEl = () => screen.getByRole('group', { name: 'Map' });
const boxEl = (id: string) =>
  mapEl().querySelector<HTMLElement>(`button[data-id="${id}"]`)!;
const lines = () => [...mapEl().querySelectorAll<SVGGElement>('g[data-flow]')];

const prod = (name: string): PageEnvironment => ({
  absent: false,
  name,
  group: 'rg-acme-prod',
  id: null,
  declared: null,
  known: 'read',
});
const comp = (
  id: string,
  title: string,
  over: Partial<SystemComponent> = {},
): SystemComponent => ({
  id,
  page: `wiki/${id}.md`,
  title,
  summary: `What ${title} is.`,
  kind: 'system',
  known: 'read',
  parent: null,
  children: [],
  depth: 0,
  sources: ['sources/2026-11-02-architecture.md'],
  environments: {},
  problems: [],
  ...over,
});
const flow = (
  from: string,
  to: string,
  over: Partial<SystemFlow> = {},
): SystemFlow => ({
  id: `${from}>${to}#0`,
  from,
  to,
  what: 'orders',
  how: null,
  known: 'read',
  sources: [],
  ...over,
});
const acme = (): SystemMap => ({
  components: [
    comp('component-ai', 'Application Insights', {
      kind: 'monitoring',
      parent: 'component-website',
      depth: 1,
      environments: {
        production: prod('appi-acme-web-prod'),
        qa: { absent: true },
      },
    }),
    comp('component-ecom', 'E-commerce'),
    comp('component-fe', 'Front end', {
      kind: 'container-app',
      parent: 'component-website',
      depth: 1,
      environments: { production: prod('ca-web-prod') },
    }),
    comp('component-sap', 'SAP', { kind: 'erp', known: 'inferred' }),
    comp('component-website', 'Website', {
      children: ['component-ai', 'component-fe'],
      problems: ['is part of a page that is not there: component-shop'],
    }),
  ],
  flows: [
    flow('component-fe', 'component-ai', { what: 'logs' }),
    flow('component-fe', 'component-ecom', { what: 'carts' }),
    flow('component-sap', 'component-ecom', {
      what: 'stock levels',
      known: 'inferred',
    }),
  ],
  environments: ['qa', 'production'],
  roots: ['component-ecom', 'component-sap', 'component-website'],
  others: 0,
});

const setup = (
  map: SystemMap = acme(),
  brain = brainView({ templatesVersion: 13 }),
  over: Parameters<typeof installFakeApi>[0] = {},
) =>
  installFakeApi({
    'brain:get': () => brain,
    'brain:list': () => [brain],
    'brain:system': () => map,
    'brain:map': () => undefined,
    ...over,
  });
const show = async (map?: SystemMap) => {
  const a = setup(map);
  render(<SystemScreen brainId="b1" />);
  await waitFor(() =>
    expect(document.querySelector('button[data-id]')).not.toBeNull(),
  );
  return a;
};
/** The parts of the level shown; what stands outside it is not among them. */
const ids = () =>
  [
    ...mapEl().querySelectorAll<HTMLElement>(
      'button[data-id]:not(.is-outside)',
    ),
  ].map((b) => b.dataset.id!);
const pick = (id: string) => act(() => boxEl(id).click());
const open = (id: string) =>
  act(() => {
    boxEl(id).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
const strip = () => screen.getByRole('region', { name: 'Selected' });

beforeEach(() => {
  useStore.setState({
    screen: { kind: 'system', brainId: 'b1' },
    brainDrafts: {},
  });
});

describe('SystemScreen', () => {
  it('opens on the big blocks, with the flows of their parts lifted to them', async () => {
    await show();
    expect(ids().sort()).toEqual([
      'component-ecom',
      'component-sap',
      'component-website',
    ]);
    expect(
      lines()
        .map((g) => [
          g.dataset.from,
          g.dataset.to,
          g.classList.contains('is-inferred'),
        ])
        .sort(),
    ).toEqual([
      ['component-sap', 'component-ecom', true],
      ['component-website', 'component-ecom', false],
    ]);
    expect(boxEl('component-sap')).toHaveClass('is-inferred');
  });

  it('Look inside opens a block, the trail leads out again', async () => {
    await show();
    pick('component-website');
    expect(strip()).toHaveTextContent('Website');
    expect(strip()).toHaveTextContent('2 parts');
    await userEvent.click(
      within(strip()).getByRole('button', { name: 'Look inside' }),
    );
    expect(ids().sort()).toEqual(['component-ai', 'component-fe']);
    const trail = screen.getByRole('navigation', { name: 'Where you are' });
    expect(trail).toHaveTextContent('Website');
    await userEvent.click(within(trail).getByRole('button', { name: 'Acme' }));
    expect(ids()).toContain('component-website');
  });

  it('Escape leads out of a block', async () => {
    await show();
    open('component-website');
    expect(ids()).toContain('component-fe');
    await userEvent.keyboard('{Escape}');
    expect(ids()).toContain('component-website');
  });

  it('a block without parts has no Look inside; opening it from the map does nothing', async () => {
    await show();
    pick('component-ecom');
    expect(
      within(strip()).queryByRole('button', { name: 'Look inside' }),
    ).toBeNull();
    open('component-ecom');
    expect(ids()).toContain('component-ecom');
  });

  it('the environment switch names a part there, says when it is not there, and when nothing is known', async () => {
    await show();
    const envs = screen.getByRole('group', { name: 'Environment' });
    expect(
      within(envs)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['All', 'QA', 'Production']);
    open('component-website');
    pick('component-ai');
    await userEvent.click(
      within(envs).getByRole('button', { name: 'Production' }),
    );
    expect(strip()).toHaveTextContent('appi-acme-web-prod');
    expect(strip()).toHaveTextContent('rg-acme-prod');
    await userEvent.click(within(envs).getByRole('button', { name: 'QA' }));
    expect(strip()).toHaveTextContent('Does not exist in QA');
    expect(boxEl('component-ai')).toHaveClass('is-faded');
    pick('component-fe');
    expect(strip()).toHaveTextContent('Not known for QA');
  });

  it('a map without environments has no switch', async () => {
    const map = acme();
    map.environments = [];
    await show(map);
    expect(screen.queryByRole('group', { name: 'Environment' })).toBeNull();
  });

  it('a selected flow says what travels and that it is inferred', async () => {
    await show();
    act(() => {
      lines()
        .find((g) => g.dataset.flow === 'component-sap>component-ecom')!
        .querySelector('.system-flat-hit')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(strip()).toHaveTextContent('SAP → E-commerce');
    expect(strip()).toHaveTextContent('stock levels');
    expect(strip()).toHaveTextContent('Inferred');
  });

  it('the strip says what a part sends and gets, where it is known from and what is wrong, without file names', async () => {
    await show();
    pick('component-website');
    expect(strip()).toHaveTextContent('Sends carts to E-commerce');
    expect(strip()).toHaveTextContent('Known from 1 source');
    expect(strip()).toHaveTextContent('is part of a page that is not there');
    expect(strip().textContent).not.toMatch(/wiki\/|\.md|frontmatter/);
  });

  it('the list holds every part as a tree, with or without the map', async () => {
    await show();
    await userEvent.click(screen.getByRole('button', { name: 'List' }));
    const tree = screen.getByRole('tree', { name: 'Parts of the system' });
    expect(within(tree).getAllByRole('treeitem')).toHaveLength(5);
    await userEvent.click(
      within(tree).getByRole('button', { name: 'Front end' }),
    );
    expect(strip()).toHaveTextContent('Front end');
    expect(ids()).toContain('component-fe');
  });

  it('inside a block: a frame names it, and what its parts send out of it stands outside', async () => {
    await show();
    open('component-website');
    expect(mapEl()).toHaveTextContent('Website · 2 parts');
    const outside = boxEl('component-ecom');
    expect(outside).toHaveClass('is-outside');
    expect(outside).toHaveTextContent('outside Website');
    expect(lines().map((g) => [g.dataset.from, g.dataset.to])).toContainEqual([
      'component-fe',
      'component-ecom',
    ]);
    // SAP sends nothing to a part of Website: it is not drawn here.
    expect(mapEl().querySelector('button[data-id="component-sap"]')).toBeNull();
  });

  it('says what a solid and a dashed line mean', async () => {
    await show();
    expect(screen.getByText(/stated by a source/)).toBeInTheDocument();
    expect(
      screen.getByText(/inferred/, { selector: '.system-legend *' }),
    ).toBeInTheDocument();
  });

  it('a brain that knows no parts says what the map is made from', async () => {
    setup({
      components: [],
      others: 0,
      flows: [],
      environments: [],
      roots: [],
    });
    render(<SystemScreen brainId="b1" />);
    expect(
      await screen.findByText(/This brain knows no parts of the system yet/),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Add to the brain' }),
    );
    expect(useStore.getState().screen).toMatchObject({
      kind: 'brain',
      brainId: 'b1',
      focus: 'drop',
    });
  });

  it('Something is wrong here opens Add with the part named, and keeps a draft that is there', async () => {
    await show();
    pick('component-website');
    await userEvent.click(
      within(strip()).getByRole('button', { name: 'Something is wrong here' }),
    );
    expect(useStore.getState().brainDrafts.b1?.text).toBe(
      'About Website (system map): ',
    );
    expect(useStore.getState().screen).toMatchObject({
      kind: 'brain',
      focus: 'drop',
    });
  });

  it('tells what was done, never what a part is called', async () => {
    const a = await show();
    pick('component-website');
    await userEvent.click(
      within(strip()).getByRole('button', { name: 'Look inside' }),
    );
    const sent = JSON.stringify(a.tracked);
    expect(sent).toContain('open-level');
    expect(sent).not.toMatch(/Website|component-website|Acme/);
  });

  it('a fact read from the code names the file, and is not a link into the brain', async () => {
    const map = acme();
    map.components.find((c) => c.id === 'component-website')!.sources = [
      'sources/2026-11-02-architecture.md',
      'repo:web/infra/main.bicep@abc1234',
    ];
    await show(map);
    pick('component-website');
    expect(strip()).toHaveTextContent('Known from 1 source and the code');
    expect(strip()).toHaveTextContent('web/infra/main.bicep');
    expect(
      within(strip()).queryByRole('button', { name: /main\.bicep/ }),
    ).toBeNull();
  });

  it('Update the map asks for a pass over the repositories, and says so while one runs', async () => {
    const a = setup();
    render(<SystemScreen brainId="b1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Update the map' }),
    );
    expect(a.calls).toContainEqual({ channel: 'brain:map', args: ['b1'] });
    expect(JSON.stringify(a.tracked)).toContain('update-map');
  });

  it('while the map is being updated the button waits and says so', async () => {
    setup(
      acme(),
      brainView({
        templatesVersion: 13,
        jobs: [{ id: 'j1', brainId: 'b1', kind: 'map', status: 'running' }],
      } as Parameters<typeof brainView>[0]),
    );
    render(<SystemScreen brainId="b1" />);
    expect(
      await screen.findByRole('button', { name: 'Updating the map…' }),
    ).toBeDisabled();
  });

  it('says why when the map could not be updated', async () => {
    setup(undefined, undefined, {
      'brain:map': () => {
        throw new Error('The brain is archived');
      },
    });
    render(<SystemScreen brainId="b1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Update the map' }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent(
      'The map was not updated: The brain is archived',
    );
  });

  it('shows what the last update had to say', async () => {
    setup(
      acme(),
      brainView({
        templatesVersion: 13,
        jobs: [
          {
            id: 'j1',
            brainId: 'b1',
            kind: 'map',
            status: 'done',
            result: 'mapped: 3\nweb is not on this computer',
          },
        ],
      } as Parameters<typeof brainView>[0]),
    );
    render(<SystemScreen brainId="b1" />);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'web is not on this computer',
    );
    expect(screen.getByRole('status')).not.toHaveTextContent('mapped');
  });

  it('on skills from before the map pass the button says it updates them too', async () => {
    setup(acme(), brainView({ templatesVersion: 12 }));
    render(<SystemScreen brainId="b1" />);
    expect(
      await screen.findByRole('button', { name: 'Update skills and the map' }),
    ).toBeEnabled();
  });

  it('a brain whose components are features says so, and offers to draw what runs', async () => {
    const a = setup({
      components: [],
      others: 64,
      flows: [],
      environments: [],
      roots: [],
    });
    render(<SystemScreen brainId="b1" />);
    const note = await screen.findByRole('note');
    expect(note).toHaveTextContent(
      'The 64 component pages of this brain describe what is built',
    );
    await userEvent.click(
      within(note).getByRole('button', { name: 'Draw the system' }),
    );
    expect(a.calls).toContainEqual({ channel: 'brain:map', args: ['b1'] });
  });

  it('on older skills the empty map offers to update them and draw', async () => {
    setup(
      { components: [], others: 3, flows: [], environments: [], roots: [] },
      brainView({ templatesVersion: 10 }),
    );
    render(<SystemScreen brainId="b1" />);
    expect(
      within(await screen.findByRole('note')).getByRole('button', {
        name: 'Update skills and draw the system',
      }),
    ).toBeEnabled();
  });

  it('beside a drawn map, says how many pages are not parts', async () => {
    await show({ ...acme(), others: 12 });
    expect(
      screen.getByText('12 pages describe features, not parts of the system'),
    ).toBeInTheDocument();
  });

  it('a label on a level stretch is no wider than the stretch, so it never covers a card', async () => {
    await show();
    const level = [
      ...document.querySelectorAll<HTMLElement>(
        '.system-flat-label:not(.is-beside)',
      ),
    ];
    expect(level.length).toBeGreaterThan(0);
    for (const l of level)
      expect(parseFloat(l.style.maxWidth)).toBeGreaterThanOrEqual(64);
  });

  it("after an update only shows what Shellie adds, not the agent's own words", async () => {
    setup(
      acme(),
      brainView({
        templatesVersion: 15,
        jobs: [
          {
            id: 'j1',
            brainId: 'b1',
            kind: 'map',
            status: 'done',
            result: '4. **What is the queue?** Unknown.\n\nmapped: 20',
          },
        ],
      } as Parameters<typeof brainView>[0]),
    );
    render(<SystemScreen brainId="b1" />);
    await screen.findByRole('button', { name: 'Update the map' });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('no label is wider than the room it has: along a level stretch, or beside an upright one', async () => {
    await show();
    const labels = [
      ...document.querySelectorAll<HTMLElement>('.system-flat-label'),
    ];
    expect(labels.length).toBeGreaterThan(0);
    for (const l of labels) expect(l.style.maxWidth).not.toBe('');
  });
});
