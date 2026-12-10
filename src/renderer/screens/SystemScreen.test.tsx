import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  PageEnvironment,
  SystemComponent,
  SystemFlow,
  SystemMap,
} from '../../shared/systemMap';
import type {
  SceneHandlers,
  SceneView,
  SystemScene,
} from '../components/system/SystemScene';
import { useStore } from '../store';
import { brainView } from '../test-helpers/brainFixture';
import { installFakeApi } from '../test-helpers/fakeApi';
import { SystemScreen } from './SystemScreen';

/** A scene that draws nothing and remembers what it was shown. */
class FakeScene {
  static made: FakeScene[] = [];
  static fail = false;
  view: SceneView | null = null;
  constructor(
    _host: HTMLElement,
    readonly handlers: SceneHandlers,
  ) {
    if (FakeScene.fail) throw new Error('Error creating WebGL context');
    FakeScene.made.push(this);
  }
  setView(view: SceneView) {
    this.view = view;
  }
  setTheme() {}
  dispose() {}
}
const scene = () => FakeScene.made[FakeScene.made.length - 1];
const loadScene = () =>
  Promise.resolve({ SystemScene: FakeScene as unknown as typeof SystemScene });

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
});

const setup = (
  map: SystemMap = acme(),
  brain = brainView({ templatesVersion: 12 }),
) =>
  installFakeApi({
    'brain:get': () => brain,
    'brain:list': () => [brain],
    'brain:system': () => map,
  });
const show = async (map?: SystemMap) => {
  const a = setup(map);
  render(<SystemScreen brainId="b1" loadScene={loadScene} />);
  await waitFor(() =>
    expect(scene()?.view?.boxes.length ?? 0).toBeGreaterThan(0),
  );
  return a;
};
const ids = () => scene().view!.boxes.map((b) => b.id);
const pick = (id: string) =>
  act(() => scene().handlers.onPick({ kind: 'component', id }));
const strip = () => screen.getByRole('region', { name: 'Selected' });

beforeEach(() => {
  FakeScene.made = [];
  FakeScene.fail = false;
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
      scene()
        .view!.routes.map((r) => [r.from, r.to, r.inferred])
        .sort(),
    ).toEqual([
      ['component-sap', 'component-ecom', true],
      ['component-website', 'component-ecom', false],
    ]);
    expect(
      scene().view!.boxes.find((b) => b.id === 'component-sap')!.inferred,
    ).toBe(true);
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

  it('a block without parts has no Look inside; opening it from the map does nothing', async () => {
    await show();
    pick('component-ecom');
    expect(
      within(strip()).queryByRole('button', { name: 'Look inside' }),
    ).toBeNull();
    act(() => scene().handlers.onOpen('component-ecom'));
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
    act(() => scene().handlers.onOpen('component-website'));
    pick('component-ai');
    await userEvent.click(
      within(envs).getByRole('button', { name: 'Production' }),
    );
    expect(strip()).toHaveTextContent('appi-acme-web-prod');
    expect(strip()).toHaveTextContent('rg-acme-prod');
    await userEvent.click(within(envs).getByRole('button', { name: 'QA' }));
    expect(strip()).toHaveTextContent('Does not exist in QA');
    expect(
      scene().view!.boxes.find((b) => b.id === 'component-ai')!.faded,
    ).toBe(true);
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
    act(() =>
      scene().handlers.onPick({
        kind: 'flow',
        id: 'component-sap>component-ecom',
      }),
    );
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

  it('without WebGL the flat map shows the same blocks', async () => {
    FakeScene.fail = true;
    setup();
    render(<SystemScreen brainId="b1" loadScene={loadScene} />);
    const map = await screen.findByRole('group', { name: 'Map' });
    expect(
      within(map)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(expect.arrayContaining([expect.stringContaining('Website')]));
    await userEvent.click(within(map).getByRole('button', { name: /Website/ }));
    expect(strip()).toHaveTextContent('Website');
  });

  it('a brain that knows no parts says what the map is made from', async () => {
    setup({ components: [], flows: [], environments: [], roots: [] });
    render(<SystemScreen brainId="b1" loadScene={loadScene} />);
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
});
