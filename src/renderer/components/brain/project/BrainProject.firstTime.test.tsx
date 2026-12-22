import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSave, ProjectView } from '../../../../shared/projectView';
import { useStore } from '../../../store';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import {
  projectView,
  repoFacts,
  viewRepo,
} from '../../../test-helpers/projectViewFixture';
import { partOf, projectForm } from '../../../test-helpers/projectScreen';
import {
  pages,
  reportOf,
  signIn,
} from '../../../test-helpers/projectReportFixture';
import { BrainProject } from './BrainProject';

const found = (name: string, role: 'work' | 'reference' | null) =>
  viewRepo({
    name,
    path: `wiki/shellie-repo-${name}.md`,
    state: 'proposed',
    here: 'discovered',
    repoId: `r-${name}`,
    summary: name === 'old-shop' ? '' : `What ${name} does.`,
    facts: repoFacts({
      address: `https://dev.azure.com/acme/Shop/_git/${name}`,
      role,
    }),
  });

/** The first time: no project page, and every repository only found on this computer. */
const firstView = (over: Partial<ProjectView> = {}): ProjectView => {
  const v = projectView({
    repositories: [
      found('api', 'work'),
      found('web', 'work'),
      found('design-kit', null),
    ],
    ...over,
  });
  v.project = { ...v.project, state: 'proposed' };
  return v;
};

afterEach(() => useStore.setState({ repos: [], tasks: [] }));

function setup(
  first: ProjectView,
  handlers: FakeHandlers = {},
  next?: () => ProjectView,
) {
  let reads = 0;
  const go = vi.fn();
  useStore.setState({ go });
  const fake = installFakeApi({
    'brain:project:get': () => {
      reads += 1;
      return reads > 1 && next ? next() : first;
    },
    'brain:project:save': () => ({ saved: [], note: null }),
    ...handlers,
  });
  render(
    <BrainProject
      brainId="b1"
      connectionId="c1"
      templatesVersion={20}
      onOpenPage={vi.fn()}
      onUpdateSkills={vi.fn()}
    />,
  );
  const saves = () =>
    fake.calls
      .filter((c) => c.channel === 'brain:project:save')
      .map((c) => c.args as [string, ProjectSave]);
  const leftOutCalls = () =>
    fake.calls
      .filter((c) => c.channel === 'brain:project:setLeftOut')
      .map((c) => c.args);
  return { fake, go, saves, leftOutCalls };
}

const row = (name: string) =>
  screen.getByRole('group', { name: `Part ${name}` });
const tick = (name: string) =>
  within(row(name)).getByRole('checkbox', { name }) as HTMLInputElement;
const choice = (name: string, words: RegExp) =>
  within(row(name)).getByRole('radio', { name: words }) as HTMLInputElement;
const addButton = () =>
  screen.getByRole('button', {
    name: /^Add \d+ parts? to the project$/,
  }) as HTMLButtonElement;

describe('BrainProject the first time', () => {
  it('lists what Shellie found, ticked, with the choice preset from its role', async () => {
    setup(firstView());
    expect(
      await screen.findByRole('heading', {
        name: 'Which code belongs to Shop?',
      }),
    ).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /is made of/ })).toBeNull();
    expect(tick('api').checked).toBe(true);
    expect(tick('design-kit').checked).toBe(true);
    expect(choice('api', /^We work on it/).checked).toBe(true);
    expect(within(row('api')).getByText('What api does.')).toBeTruthy();
    // No role proposed: nothing chosen.
    expect(
      within(row('design-kit'))
        .getAllByRole('radio')
        .some((r) => (r as HTMLInputElement).checked),
    ).toBe(false);
    expect(
      within(row('design-kit')).getByRole('radio', {
        name: /^We only look things up in it/,
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Work items come from Azure DevOps: acme / Shop. That is already set up.',
      ),
    ).toBeTruthy();
  });

  it('keeps the button off until each ticked one has a choice, and with nothing ticked', async () => {
    setup(firstView());
    await screen.findByRole('heading', { name: 'Which code belongs to Shop?' });
    expect(addButton().textContent).toBe('Add 3 parts to the project');
    expect(addButton().disabled).toBe(true);
    expect(
      screen.getByText('First say what you do with design-kit.'),
    ).toBeTruthy();
    await userEvent.click(tick('design-kit'));
    expect(
      within(row('design-kit')).getByText('Not part of this project'),
    ).toBeTruthy();
    expect(addButton().textContent).toBe('Add 2 parts to the project');
    expect(addButton().disabled).toBe(false);
    expect(screen.getByText('You can change all of this later.')).toBeTruthy();
    await userEvent.click(tick('api'));
    expect(addButton().textContent).toBe('Add 1 part to the project');
    await userEvent.click(tick('web'));
    expect(addButton().disabled).toBe(true);
    expect(screen.getByText('Tick at least one.')).toBeTruthy();
  });

  it('saves the project and every ticked repository in one save, then leaves out the unticked and shows the every-day screen', async () => {
    const after = projectView({
      repositories: [
        viewRepo({ name: 'api' }),
        viewRepo({
          name: 'design-kit',
          path: 'wiki/shellie-repo-design-kit.md',
          facts: repoFacts({
            address: 'https://dev.azure.com/acme/Shop/_git/design-kit',
            role: 'reference',
          }),
        }),
        found('web', 'work'),
      ],
    });
    const view = firstView();
    const t = setup(view, {}, () => after);
    await screen.findByRole('heading', { name: 'Which code belongs to Shop?' });
    await userEvent.click(choice('design-kit', /^We only look things up/));
    await userEvent.click(tick('web'));
    await userEvent.click(addButton());
    await waitFor(() => expect(t.saves()).toHaveLength(1));
    const [brain, body] = t.saves()[0];
    expect(brain).toBe('b1');
    expect(body.project).toEqual({ facts: view.project.facts, base: null });
    expect(body.repositories.map((r) => [r.label, r.facts.role])).toEqual([
      ['api', 'work'],
      ['design-kit', 'reference'],
    ]);
    expect(body.repositories[0]).toMatchObject({
      name: 'api',
      path: 'wiki/shellie-repo-api.md',
      base: null,
      summaryBase: null,
      summary: 'What api does.',
    });
    await waitFor(() =>
      expect(t.leftOutCalls()).toEqual([
        ['b1', 'dev.azure.com/acme/shop/web', true],
      ]),
    );
    expect(
      await screen.findByRole('heading', { name: 'What Shop is made of' }),
    ).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /Which code/ })).toBeNull();
    expect(JSON.stringify(t.fake.tracked)).toContain('first-time');
    expect(JSON.stringify(t.fake.tracked)).not.toMatch(/design-kit|api"/);
  });

  it('a refused repository saves nothing, the sentence names it, and ticks and choices stay', async () => {
    const t = setup(firstView(), {
      'brain:project:save': () => {
        throw new Error(
          'The address of web is not an address Shellie can use.',
        );
      },
    });
    await screen.findByRole('heading', { name: 'Which code belongs to Shop?' });
    await userEvent.click(choice('design-kit', /^It is an example/));
    await userEvent.click(choice('web', /^We only look things up/));
    await userEvent.click(addButton());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(
      'The address of web is not an address Shellie can use.',
    );
    expect(alert.textContent).toContain('Nothing was saved.');
    expect(t.saves()).toHaveLength(1);
    // Nothing left out after a refusal.
    expect(t.leftOutCalls()).toEqual([]);
    expect(tick('api').checked).toBe(true);
    expect(tick('web').checked).toBe(true);
    expect(choice('design-kit', /^It is an example/).checked).toBe(true);
    expect(choice('web', /^We only look things up/).checked).toBe(true);
    expect(addButton().disabled).toBe(false);
    expect(
      screen.getByRole('heading', { name: 'Which code belongs to Shop?' }),
    ).toBeTruthy();
  });

  it('starts unticked what was left out here, and a ticked one left out is taken back after the save', async () => {
    const t = setup(firstView(), {
      'brain:project:leftOut': () => ['dev.azure.com/acme/shop/web'],
    });
    await screen.findByRole('heading', { name: 'Which code belongs to Shop?' });
    await waitFor(() => expect(tick('web').checked).toBe(false));
    await userEvent.click(tick('web'));
    await userEvent.click(choice('design-kit', /^It is an example/));
    await userEvent.click(addButton());
    await waitFor(() =>
      expect(t.leftOutCalls()).toEqual([
        ['b1', 'dev.azure.com/acme/shop/web', false],
      ]),
    );
    expect(t.saves()[0][1].repositories.map((r) => r.label)).toEqual([
      'api',
      'web',
      'design-kit',
    ]);
  });

  it('lists the folders that cannot be added, and Add a part opens the add screen and comes back', async () => {
    const t = setup(
      firstView({
        notProposed: [
          { folder: '/Users/me/code/notes', reason: 'It has no remote.' },
        ],
      }),
    );
    await screen.findByRole('heading', { name: 'Which code belongs to Shop?' });
    const not = screen.getByRole('region', { name: 'Not proposed' });
    expect(within(not).getByText('notes')).toBeTruthy();
    expect(within(not).getByText('It has no remote.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Add a part' }));
    expect(t.go).toHaveBeenCalledWith({
      kind: 'add-repo',
      from: 'settings',
      connectionId: 'c1',
      returnTo: { kind: 'brain', brainId: 'b1', focus: 'project' },
    });
  });

  it('asks before Add a part leaves changed ticks or choices', async () => {
    const t = setup(firstView());
    await screen.findByRole('heading', { name: 'Which code belongs to Shop?' });
    await userEvent.click(screen.getByRole('checkbox', { name: 'web' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add a part' }));
    const ask = screen.getByRole('alertdialog');
    expect(ask).toHaveTextContent('Your changes are not saved. Leave them?');
    expect(t.go).not.toHaveBeenCalled();
    await userEvent.click(within(ask).getByRole('button', { name: 'Stay' }));
    expect(
      (screen.getByRole('checkbox', { name: 'web' }) as HTMLInputElement)
        .checked,
    ).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Add a part' }));
    await userEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Leave',
      }),
    );
    expect(t.go).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'add-repo' }),
    );
  });

  it('drops a relation to a repository not ticked from the saved facts', async () => {
    const view = firstView({
      repositories: [
        viewRepo({
          ...found('api', 'work'),
          facts: repoFacts({
            dependsOnRepository: ['wiki/shellie-repo-web.md'],
            callsRepository: ['wiki/shellie-repo-design-kit.md'],
          }),
        }),
        found('web', 'work'),
        found('design-kit', 'reference'),
      ],
    });
    const t = setup(view);
    await screen.findByRole('heading', { name: 'Which code belongs to Shop?' });
    await userEvent.click(tick('web'));
    await userEvent.click(addButton());
    await waitFor(() => expect(t.saves()).toHaveLength(1));
    const api = t.saves()[0][1].repositories.find((r) => r.label === 'api')!;
    expect(api.facts.dependsOnRepository).toEqual([]);
    // A relation to a ticked one stays.
    expect(api.facts.callsRepository).toEqual([
      'wiki/shellie-repo-design-kit.md',
    ]);
  });

  it('shows this computer’s to-dos above it', async () => {
    setup(firstView(), {
      'project:report': () =>
        reportOf([
          pages,
          {
            ...signIn,
            state: 'signed-out',
            text: 'The sign-in for acme/Shop is refused.',
            fix: { kind: 'sign-in', connectionId: 'c1' },
          },
        ]),
    });
    await screen.findByRole('heading', { name: 'Which code belongs to Shop?' });
    const card = await screen.findByRole('group', {
      name: 'Sign in to Azure DevOps',
    });
    // Above the first time, in the page's order.
    expect(
      card.compareDocumentPosition(
        screen.getByRole('heading', { name: 'Which code belongs to Shop?' }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('says a ready computer without inviting a task while the project is set up', async () => {
    setup(firstView(), { 'project:report': () => reportOf([pages, signIn]) });
    await screen.findByRole('heading', { name: 'Which code belongs to Shop?' });
    expect(
      await screen.findByRole('heading', { name: 'This computer is ready' }),
    ).toBeTruthy();
    expect(screen.queryByText(/start a task/)).toBeNull();
  });

  it('part by part: the every-day screen, the project saved alone, and Leave out without a save', async () => {
    const view = firstView();
    const t = setup(view);
    await screen.findByRole('heading', { name: 'Which code belongs to Shop?' });
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Add only the project, or set it up part by part',
      }),
    );
    expect(
      await screen.findByRole('heading', { name: 'What Shop is made of' }),
    ).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /Which code/ })).toBeNull();
    expect(JSON.stringify(t.fake.tracked)).toContain('project-first-time-skip');

    const web = within(await partOf('web'));
    await userEvent.click(web.getByRole('button', { name: 'Leave out' }));
    await waitFor(() =>
      expect(t.leftOutCalls()).toEqual([
        ['b1', 'dev.azure.com/acme/shop/web', true],
      ]),
    );
    expect(t.saves()).toEqual([]);

    const project = await projectForm();
    await userEvent.click(
      within(project).getByRole('button', { name: 'Add to the brain' }),
    );
    await waitFor(() => expect(t.saves()).toHaveLength(1));
    expect(t.saves()[0][1]).toEqual({
      project: { facts: view.project.facts, base: null },
      repositories: [],
    });
  });

  it('is not shown once anything of the project is in the brain', async () => {
    const v = firstView();
    v.project = { ...v.project, state: 'there' };
    setup(v);
    expect(
      await screen.findByRole('heading', { name: 'What Shop is made of' }),
    ).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /Which code/ })).toBeNull();
  });
});
