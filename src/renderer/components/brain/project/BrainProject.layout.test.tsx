import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrainPageRow } from '../../../../shared/brain';
import type { ProjectView } from '../../../../shared/projectView';
import { useStore } from '../../../store';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import {
  projectView,
  repoFacts,
  viewRepo,
} from '../../../test-helpers/projectViewFixture';
import {
  partMap,
  partOf,
  projectForm,
} from '../../../test-helpers/projectScreen';
import { BrainProject } from './BrainProject';

const API = 'wiki/shellie-repo-api.md';
const WEB = 'wiki/shellie-repo-web.md';
const KIT = 'wiki/shellie-repo-design-kit.md';

const api = viewRepo({
  repoId: 'r-api',
  facts: repoFacts({ needs: [{ tool: 'node', range: '>= 22' }] }),
});
const web = viewRepo({
  name: 'web',
  path: WEB,
  repoId: 'r-web',
  summary: 'The shop front.',
  facts: repoFacts({
    address: 'https://dev.azure.com/acme/Shop/_git/web',
    callsRepository: [API],
    dependsOnRepository: [KIT],
  }),
});
const kit = viewRepo({
  name: 'design-kit',
  path: KIT,
  summary: 'Buttons and colours.',
  facts: repoFacts({
    address: 'https://dev.azure.com/acme/Shop/_git/design-kit',
    role: 'reference',
  }),
});

afterEach(() => useStore.setState({ repos: [], tasks: [] }));

function setup(
  first: ProjectView,
  over: {
    part?: string;
    showRepoId?: string;
    pageRows?: BrainPageRow[];
    next?: () => ProjectView;
  } = {},
) {
  let reads = 0;
  const go = vi.fn();
  useStore.setState({ go });
  const fake = installFakeApi({
    'brain:project:get': () => {
      reads += 1;
      return reads > 1 && over.next ? over.next() : first;
    },
  });
  const props = {
    brainId: 'b1',
    connectionId: 'c1',
    templatesVersion: 20,
    onOpenPage: vi.fn(),
    onUpdateSkills: vi.fn(),
    part: over.part,
    showRepoId: over.showRepoId,
    pageRows: over.pageRows,
  };
  render(<BrainProject {...props} />);
  /** The brain changed: the view is read again. */
  const changed = async () => {
    const before = reads;
    act(() => fake.emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() => expect(reads).toBe(before + 1));
  };
  const chosen = async () =>
    within(await partMap())
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-pressed') === 'true')
      .map((b) => b.getAttribute('aria-label'));
  return { fake, go, props, changed, chosen };
}

const row = (path: string, title: string, about: string[]): BrainPageRow =>
  ({
    path,
    title,
    summary: '',
    type: 'subject',
    lastUpdated: null,
    confidence: null,
    verified: null,
    changedSinceVerified: false,
    sources: [],
    linkedFrom: [],
    pictures: [],
    repositories: about,
    repository: null,
  }) as BrainPageRow;

describe('the Project screen: the map and the chosen part', () => {
  it('opens on the first part in the map, or on the first one with a flag', async () => {
    const t = setup(projectView({ repositories: [kit, api, web] }));
    // The map's order: web (people use it), api (the work behind it), design-kit (looked up in).
    expect(await t.chosen()).toEqual(['web']);
    document.body.innerHTML = '';
    const t2 = setup(
      projectView({
        repositories: [kit, { ...api, here: 'not-here' }, web],
      }),
    );
    expect(await t2.chosen()).toEqual(['api']);
  });

  it('opens on the part asked for from outside, by page or by repository', async () => {
    const t = setup(projectView({ repositories: [kit, api, web] }), {
      part: KIT,
    });
    expect(await t.chosen()).toEqual(['design-kit']);
    document.body.innerHTML = '';
    const t2 = setup(projectView({ repositories: [kit, api, web] }), {
      showRepoId: 'r-api',
    });
    expect(await t2.chosen()).toEqual(['api']);
  });

  it('keeps the chosen part when the view is read again, and moves to the next when it goes', async () => {
    let now = projectView({ repositories: [kit, api, web] });
    const t = setup(now, { next: () => now });
    await partOf('api', { change: false });
    await t.changed();
    expect(await t.chosen()).toEqual(['api']);
    now = projectView({ repositories: [kit, web] });
    await t.changed();
    await waitFor(async () => expect(await t.chosen()).toEqual(['design-kit']));
    expect(
      screen.getByRole('region', { name: 'Part design-kit' }),
    ).toBeTruthy();
  });

  it('flags each part in words: not downloaded, found here, left out here, not saved', async () => {
    localStorage.clear();
    const found = viewRepo({
      name: 'mobile',
      path: 'wiki/shellie-repo-mobile.md',
      state: 'proposed',
      here: 'discovered',
      summary: '',
      facts: repoFacts({
        address: 'https://dev.azure.com/acme/Shop/_git/mobile',
        role: null,
      }),
    });
    const t = setup(
      projectView({
        repositories: [
          api,
          { ...web, here: 'not-here', repoId: undefined },
          found,
        ],
      }),
    );
    const map = within(await partMap());
    const said = (name: string) =>
      map.getByRole('button', { name }).getAttribute('aria-describedby') &&
      map.getByRole('button', { name });
    expect(said('web')).toHaveAccessibleDescription(
      'The shop front. Not downloaded',
    );
    expect(said('mobile')).toHaveAccessibleDescription(
      'Nothing written down yet. Found on this computer',
    );
    expect(said('api')).toHaveAccessibleDescription(
      'The shop backend. web gets its data from it.',
    );

    const form = within(await partOf('api'));
    await userEvent.click(
      form.getByRole('radio', { name: /^It is an example/ }),
    );
    expect(said('api')).toHaveAccessibleDescription(
      'The shop backend. Not saved',
    );

    // A page in the brain left out here keeps its place, flagged.
    const w = within(await partOf('web'));
    await userEvent.click(
      w.getByRole('button', { name: 'Leave web out on this computer' }),
    );
    await waitFor(() =>
      expect(said('web')).toHaveAccessibleDescription(
        'The shop front. Left out here',
      ),
    );
    expect(
      t.fake.calls.some((c) => c.channel === 'brain:project:setLeftOut'),
    ).toBe(true);
  });

  it('reads a part in plain words, with how it fits as sentences whose parts choose them', async () => {
    setup(projectView({ repositories: [kit, api, web] }));
    const w = within(await partOf('web', { change: false }));
    expect(w.getByRole('heading', { name: 'web' })).toBeTruthy();
    expect(w.getByText('The shop front.')).toBeTruthy();
    expect(w.getByText('We work on it.')).toBeTruthy();
    expect(w.getByText('Tasks change this part.')).toBeTruthy();
    expect(
      within(w.getByRole('group', { name: 'On this computer' })).getByText(
        'On this computer',
        { selector: 'p' },
      ),
    ).toBeTruthy();
    expect(
      w.getByText('https://dev.azure.com/acme/Shop/_git/web'),
    ).toBeTruthy();
    const fits = w.getAllByRole('listitem').map((l) => l.textContent);
    expect(fits).toEqual([
      'Gets its data from api',
      'Cannot work without design-kit',
    ]);
    // No form until Change.
    expect(w.queryByRole('radio')).toBeNull();

    await userEvent.click(w.getByRole('button', { name: 'api' }));
    const a = within(screen.getByRole('region', { name: 'Part api' }));
    expect(a.getByText('Node 22 or newer')).toBeTruthy();
    expect(a.getAllByRole('listitem').map((l) => l.textContent)).toEqual([
      'web gets its data from it.',
    ]);
    expect(screen.queryByRole('region', { name: 'Part web' })).toBeNull();
  });

  it('says so when nothing is written down about how a part fits', async () => {
    setup(projectView({ repositories: [api] }));
    const a = within(await partOf('api', { change: false }));
    expect(a.getAllByText('Nothing written down yet.').length).toBeGreaterThan(
      0,
    );
  });

  it('keeps an unsaved form when another part is chosen and when the view is read again', async () => {
    const t = setup(projectView({ repositories: [kit, api, web] }), {
      next: () => projectView({ repositories: [kit, api, web] }),
    });
    const a = within(await partOf('api'));
    await userEvent.click(a.getByRole('radio', { name: /^It is an example/ }));
    await partOf('web', { change: false });
    await t.changed();
    // Back on api: its form is still open, with the change.
    const again = within(await partOf('api', { change: false }));
    expect(
      (
        again.getByRole('radio', {
          name: /^It is an example/,
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      (again.getByRole('button', { name: 'Save' }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    // No Close while it holds a change: Cancel drops it and reads the part again.
    expect(again.queryByRole('button', { name: 'Close' })).toBeNull();
    await userEvent.click(again.getByRole('button', { name: 'Cancel' }));
    expect(again.queryByRole('radio')).toBeNull();
    expect(again.getByRole('button', { name: 'Change' })).toBeTruthy();
  });

  it('moves the focus to the form’s heading on Change, and back to Change on Close', async () => {
    setup(projectView({ repositories: [api] }));
    const a = await partOf('api', { change: false });
    await userEvent.click(within(a).getByRole('button', { name: 'Change' }));
    expect(document.activeElement).toBe(
      within(a).getByRole('heading', { name: 'Change api' }),
    );
    await userEvent.click(within(a).getByRole('button', { name: 'Close' }));
    expect(document.activeElement).toBe(
      within(a).getByRole('button', { name: 'Change' }),
    );
  });

  it('starts a task on any part that is on this computer, and only there', async () => {
    const t = setup(
      projectView({
        repositories: [
          { ...kit, repoId: 'r-kit' },
          api,
          { ...web, here: 'not-here', repoId: undefined },
        ],
      }),
    );
    const a = within(await partOf('api', { change: false }));
    await userEvent.click(
      a.getByRole('button', { name: 'Start a task on api' }),
    );
    expect(t.go).toHaveBeenCalledWith({
      kind: 'new-task',
      repoId: 'r-api',
      connectionId: 'c1',
    });
    expect(JSON.stringify(t.fake.tracked)).toContain('project-start-task');
    expect(JSON.stringify(t.fake.tracked)).not.toMatch(/api|r-api/);
    // A part we only look things up in is offered too.
    const k = within(await partOf('design-kit', { change: false }));
    await userEvent.click(
      k.getByRole('button', { name: 'Start a task on design-kit' }),
    );
    expect(t.go).toHaveBeenLastCalledWith({
      kind: 'new-task',
      repoId: 'r-kit',
      connectionId: 'c1',
    });
    // Not on this computer: nothing to start a task in.
    expect(
      within(await partOf('web', { change: false })).queryByRole('button', {
        name: /^Start a task/,
      }),
    ).toBeNull();
  });

  it('opens no form when suggestions arrive: the card says how many questions, and the focus stays on the map', async () => {
    const API_ID = 'dev.azure.com/acme/shop/api';
    let answer!: (v: unknown) => void;
    const later = new Promise((r) => (answer = r));
    useStore.setState({ go: vi.fn() });
    installFakeApi({
      'brain:project:get': () => projectView({ repositories: [api] }),
      'brain:project:suggestions': () => later as never,
    });
    render(
      <BrainProject
        brainId="b1"
        templatesVersion={20}
        onOpenPage={vi.fn()}
        onUpdateSkills={vi.fn()}
      />,
    );
    const card = within(await partMap()).getByRole('button', { name: 'api' });
    card.focus();
    // The agent's suggestion arrives: it is asked, never laid into a form.
    await act(async () => {
      answer({
        suggestions: {
          format: 1,
          at: '2026-12-20T10:00:00.000Z',
          repositories: [
            {
              repository: API_ID,
              read: true,
              role: null,
              summary: null,
              needs: [{ tool: 'dotnet', range: '9', reason: 'A .csproj.' }],
              relations: [],
            },
          ],
        },
        lastPass: null,
      });
      await later;
    });
    const part = screen.getByRole('region', { name: 'Part api' });
    await waitFor(() =>
      expect(
        within(part).getByRole('group', {
          name: 'Is this right? api needs .NET 9 or newer.',
        }),
      ).toBeTruthy(),
    );
    expect(card).toHaveAccessibleDescription(
      expect.stringContaining('1 question'),
    );
    expect(
      within(part).queryByRole('heading', { name: 'Change api' }),
    ).toBeNull();
    expect(document.activeElement).toBe(card);
  });

  it('a part chosen from the questions line gets the focus on its card, and its detail says the count once', async () => {
    useStore.setState({ go: vi.fn() });
    installFakeApi({
      'brain:project:get': () => projectView({ repositories: [api, web] }),
      'brain:project:suggestions': () => ({
        suggestions: {
          format: 1,
          at: '2026-12-20T10:00:00.000Z',
          repositories: [
            {
              repository: 'dev.azure.com/acme/shop/web',
              read: true,
              role: null,
              summary: null,
              needs: [{ tool: 'dotnet', range: '9', reason: 'A .csproj.' }],
              relations: [],
            },
          ],
        },
        lastPass: null,
      }),
    });
    render(
      <BrainProject
        brainId="b1"
        templatesVersion={20}
        onOpenPage={vi.fn()}
        onUpdateSkills={vi.fn()}
      />,
    );
    const relate = await screen.findByRole('region', {
      name: 'How the parts fit',
    });
    const line = await within(relate).findByText(
      /Shellie has a question about/,
    );
    await userEvent.click(within(line).getByRole('button', { name: 'web' }));
    const card = within(await partMap()).getByRole('button', { name: 'web' });
    await waitFor(() => expect(document.activeElement).toBe(card));
    expect(card).toHaveAccessibleDescription(
      expect.stringContaining('1 question'),
    );
    const part = screen.getByRole('region', { name: 'Part web' });
    expect(within(part).queryByText('1 question')).toBeNull();
    expect(
      within(part).getByRole('group', {
        name: 'Is this right? web needs .NET 9 or newer.',
      }),
    ).toBeTruthy();
  });

  it('says there are no parts only when there is nothing at all, not when all are left out or not proposed', async () => {
    localStorage.clear();
    const scratch = viewRepo({
      name: 'scratch',
      path: 'wiki/shellie-repo-scratch.md',
      state: 'proposed',
      summary: '',
      facts: repoFacts({ address: 'https://github.com/acme/scratch.git' }),
    });
    const fake = installFakeApi({
      'brain:project:get': () => projectView({ repositories: [scratch] }),
      'brain:project:leftOut': () => ['github.com/acme/scratch'],
    });
    const props = {
      brainId: 'b1',
      templatesVersion: 20,
      onOpenPage: vi.fn(),
      onUpdateSkills: vi.fn(),
    };
    render(<BrainProject {...props} />);
    expect(await screen.findByText('1 part left out.')).toBeTruthy();
    expect(screen.queryByText(/No parts yet/)).toBeNull();
    expect(screen.queryByText(/Click one to see what it does/)).toBeNull();
    expect(fake.calls.length).toBeGreaterThan(0);

    document.body.innerHTML = '';
    installFakeApi({
      'brain:project:get': () =>
        projectView({
          notProposed: [
            {
              folder: '/code/scratch',
              reason: 'This folder has no git address.',
            },
          ],
        }),
    });
    render(<BrainProject {...props} />);
    expect(
      await screen.findByRole('region', { name: 'Not proposed' }),
    ).toBeTruthy();
    expect(screen.queryByText(/No parts yet/)).toBeNull();
    expect(screen.queryByText(/Click one to see what it does/)).toBeNull();

    document.body.innerHTML = '';
    installFakeApi({ 'brain:project:get': () => projectView() });
    render(<BrainProject {...props} />);
    expect(
      await screen.findByText(
        'No parts yet. Add a part and Shellie proposes it here.',
      ),
    ).toBeTruthy();
  });

  it('lists what the brain knows about the chosen part, and opens a page', async () => {
    const rows = [
      row('wiki/checkout.md', 'Checkout', [API]),
      row('wiki/payments.md', 'Payments', [API, WEB]),
      row('wiki/cart.md', 'Cart', [WEB]),
      row('wiki/stock.md', 'Stock', [API]),
      row('wiki/returns.md', 'Returns', [API]),
      row('wiki/shipping.md', 'Shipping', [API]),
    ];
    const t = setup(projectView({ repositories: [api, web] }), {
      pageRows: rows,
    });
    const a = within(await partOf('api', { change: false }));
    const pages = () =>
      a
        .getAllByRole('button')
        .map((b) => b.textContent)
        .filter((x) =>
          [
            'Checkout',
            'Payments',
            'Cart',
            'Stock',
            'Returns',
            'Shipping',
          ].includes(x ?? ''),
        );
    expect(pages()).toEqual(['Checkout', 'Payments', 'Stock', 'Returns']);
    await userEvent.click(a.getByRole('button', { name: 'Show all 5' }));
    expect(pages()).toHaveLength(5);
    await userEvent.click(a.getByRole('button', { name: 'Payments' }));
    expect(t.props.onOpenPage).toHaveBeenCalledWith('wiki/payments.md');
  });

  it('says what is good to know, and Change these opens the project’s form beside the map', async () => {
    setup(projectView({ repositories: [api] }));
    const good = within(
      await screen.findByRole('region', { name: 'Good to know' }),
    );
    expect(good.getByText('Azure DevOps: acme / Shop')).toBeTruthy();
    expect(good.getByText('Azure DevOps (acme)')).toBeTruthy();
    expect(good.getByText('Scope guard')).toBeTruthy();
    const form = within(await projectForm());
    expect(form.getByRole('checkbox', { name: 'Scope guard' })).toBeTruthy();
    // The part steps aside while the project's form is open, and comes back with Close.
    expect(screen.queryByRole('region', { name: 'Part api' })).toBeNull();
    await userEvent.click(
      within(
        screen.getByRole('region', { name: 'Project' }).parentElement!,
      ).getByRole('button', { name: 'Close' }),
    );
    expect(screen.queryByRole('region', { name: 'Project' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Part api' })).toBeTruthy();
  });

  it('asks before Add a part or Start a task leaves a change that is not saved: Stay keeps it, Leave goes', async () => {
    const t = setup(
      projectView({ repositories: [api, { ...kit, repoId: 'r-kit' }] }),
    );
    const a = await partOf('api');
    const what = within(a).getByLabelText('What is api for?');
    await userEvent.type(what, ' More.');
    await userEvent.click(screen.getByRole('button', { name: 'Add a part' }));
    let ask = screen.getByRole('alertdialog');
    expect(ask).toHaveTextContent(
      'api has a change that is not saved. Leave it?',
    );
    expect(document.activeElement).toBe(
      within(ask).getByRole('button', { name: 'Stay' }),
    );
    await userEvent.click(within(ask).getByRole('button', { name: 'Stay' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(t.go).not.toHaveBeenCalled();
    expect(
      (within(a).getByLabelText('What is api for?') as HTMLInputElement).value,
    ).toBe('The shop backend. More.');

    const k = await partOf('design-kit', { change: false });
    await userEvent.click(
      within(k).getByRole('button', { name: 'Start a task on design-kit' }),
    );
    ask = within(k).getByRole('alertdialog');
    expect(ask).toHaveTextContent(
      'api has a change that is not saved. Leave it?',
    );
    expect(t.go).not.toHaveBeenCalled();
    await userEvent.click(within(ask).getByRole('button', { name: 'Leave' }));
    expect(t.go).toHaveBeenCalledWith({
      kind: 'new-task',
      repoId: 'r-kit',
      connectionId: 'c1',
    });
  });

  it('says "Your changes" when more than one thing is not saved', async () => {
    const t = setup(projectView({ repositories: [api, kit] }));
    await userEvent.type(
      within(await partOf('api')).getByLabelText('What is api for?'),
      '!',
    );
    await userEvent.type(
      within(await partOf('design-kit')).getByLabelText(
        'What is design-kit for?',
      ),
      '!',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Add a part' }));
    const ask = screen.getByRole('alertdialog');
    expect(ask).toHaveTextContent('Your changes are not saved. Leave them?');
    await userEvent.click(within(ask).getByRole('button', { name: 'Leave' }));
    expect(t.go).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'add-repo' }),
    );
  });

  it('heads the map with the project’s name, and Add a part opens the add screen and comes back', async () => {
    const t = setup(projectView({ repositories: [kit, api, web] }));
    expect(
      await screen.findByRole('heading', { name: 'What Shop is made of' }),
    ).toBeTruthy();
    expect(screen.getByText(/^3 parts that work together\./)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Add a part' }));
    expect(t.go).toHaveBeenCalledWith({
      kind: 'add-repo',
      from: 'settings',
      connectionId: 'c1',
      returnTo: { kind: 'brain', brainId: 'b1', focus: 'project' },
    });
    expect(JSON.stringify(t.fake.tracked)).toContain('project-add-part');
  });
});
