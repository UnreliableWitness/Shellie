import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectSave, ProjectView } from '../../../../shared/projectView';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import {
  projectView,
  repoFacts,
  viewRepo,
} from '../../../test-helpers/projectViewFixture';
import { BrainProject } from './BrainProject';

function setup(
  view: ProjectView = projectView(),
  over: { templatesVersion?: number } = {},
  handlers: FakeHandlers = {},
) {
  const fake = installFakeApi({
    'brain:project:get': () => view,
    'brain:project:save': () => ({
      saved: ['wiki/shellie-repo-api.md'],
      note: null,
    }),
    ...handlers,
  });
  const props = {
    brainId: 'b1',
    templatesVersion: over.templatesVersion ?? 20,
    onOpenPage: vi.fn(),
    onUpdateSkills: vi.fn(),
  };
  render(<BrainProject {...props} />);
  return { ...props, fake };
}
const saves = (fake: ReturnType<typeof installFakeApi>) =>
  fake.calls
    .filter((c) => c.channel === 'brain:project:save')
    .map((c) => c.args as [string, ProjectSave]);
const card = (name: string) =>
  screen.findByRole('region', { name: `Repository ${name}` });

const web = viewRepo({
  name: 'web',
  path: 'wiki/shellie-repo-web.md',
  facts: repoFacts({ address: 'https://dev.azure.com/acme/Shop/_git/web' }),
  summary: 'The shop front.',
});

describe('BrainProject', () => {
  it('shows the project and each repository in plain words, never type or file names', async () => {
    setup(
      projectView({
        repositories: [
          viewRepo({
            facts: repoFacts({
              needs: [{ tool: 'node', range: '>= 22' }],
              callsRepository: ['wiki/shellie-repo-web.md'],
            }),
          }),
          web,
        ],
      }),
    );
    const project = await screen.findByRole('region', { name: 'Project' });
    expect(within(project).getByText('Shop')).toBeTruthy();
    expect(within(project).getByText('Azure DevOps: acme / Shop')).toBeTruthy();
    expect(within(project).getByText('Azure DevOps (acme)')).toBeTruthy();
    expect(within(project).getByText('scope-guard')).toBeTruthy();

    const api = within(await card('api'));
    expect(
      api.getByText('https://dev.azure.com/acme/Shop/_git/api'),
    ).toBeTruthy();
    expect(api.getByText('main')).toBeTruthy();
    expect(api.getByText('On this computer')).toBeTruthy();
    expect(
      (api.getByRole('radio', { name: /^Work/ }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (api.getByLabelText('What api is for') as HTMLInputElement).value,
    ).toBe('The shop backend.');
    expect((api.getByLabelText('Tool 1') as HTMLInputElement).value).toBe(
      'node',
    );
    expect((api.getByLabelText('Version 1') as HTMLInputElement).value).toBe(
      '>= 22',
    );
    expect(
      (api.getByRole('checkbox', { name: 'Calls web' }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    for (const word of ['Depends on', 'Uses as reference', 'Shows how to use'])
      expect(api.getByText(word)).toBeTruthy();
    // No Save changes until something is edited.
    expect(api.queryByRole('button', { name: 'Save changes' })).toBeNull();

    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/shellie-repo|shellie-project|shellieRepository/);
    expect(text).not.toMatch(/callsRepository|dependsOnRepository/);
  });

  it('says what Needs means and that nothing runs from these pages yet', async () => {
    setup(projectView({ repositories: [viewRepo()] }));
    await card('api');
    expect(screen.getByText(/Nothing runs from these pages yet/)).toBeTruthy();
    await userEvent.hover(
      screen.getByRole('button', { name: 'Help: what needs are' }),
    );
    expect(
      await screen.findByText(/a later release of Shellie checks them/),
    ).toBeTruthy();
  });

  it('adds a proposed project to the brain with the facts Shellie proposes', async () => {
    const view = projectView();
    view.project.state = 'proposed';
    const { fake } = setup(view);
    const project = await screen.findByRole('region', { name: 'Project' });
    expect(within(project).getByText('Not in the brain yet')).toBeTruthy();
    await userEvent.click(
      within(project).getByRole('button', { name: 'Add to the brain' }),
    );
    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    expect(saves(fake)[0]).toEqual([
      'b1',
      { project: { facts: view.project.facts, base: null }, repositories: [] },
    ]);
  });

  it('says why a project cannot be proposed', async () => {
    const view = projectView();
    view.project = {
      state: 'proposed',
      facts: null,
      path: 'wiki/shellie-project.md',
      problems: [
        {
          field: 'tracker',
          message: "The project's connection is not on this computer.",
        },
      ],
    };
    setup(view);
    const project = await screen.findByRole('region', { name: 'Project' });
    expect(
      within(project).getByText(
        "The project's connection is not on this computer.",
      ),
    ).toBeTruthy();
    expect(
      within(project).queryByRole('button', { name: 'Add to the brain' }),
    ).toBeNull();
  });

  it('asks for a role before a proposed repository is added, then saves what was chosen', async () => {
    const proposed = viewRepo({
      name: 'docs-sample',
      path: 'wiki/shellie-repo-docs-sample.md',
      state: 'proposed',
      here: 'discovered',
      summary: '',
      facts: repoFacts({
        address: 'https://github.com/acme/docs-sample.git',
        role: null,
      }),
    });
    const { fake } = setup(projectView({ repositories: [proposed, web] }));
    const c = within(await card('docs-sample'));
    expect(c.getByText('Not in the brain yet')).toBeTruthy();
    expect(c.getByText('On this computer, found by Shellie')).toBeTruthy();
    const add = c.getByRole('button', { name: 'Add to the brain' });
    expect((add as HTMLButtonElement).disabled).toBe(true);
    expect(c.getByText('Choose a role first.')).toBeTruthy();

    await userEvent.click(c.getByRole('radio', { name: /^Sample/ }));
    await userEvent.type(
      c.getByLabelText('What docs-sample is for'),
      'Shows the API in use.',
    );
    await userEvent.click(c.getByRole('button', { name: 'Add a need' }));
    await userEvent.type(c.getByLabelText('Tool 1'), 'dotnet');
    await userEvent.type(c.getByLabelText('Version 1'), '9');
    // An empty row is left out of the save.
    await userEvent.click(c.getByRole('button', { name: 'Add a need' }));
    await userEvent.click(
      c.getByRole('checkbox', { name: 'Shows how to use web' }),
    );
    expect((add as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(add);

    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    expect(saves(fake)[0]).toEqual([
      'b1',
      {
        repositories: [
          {
            name: 'docs-sample',
            path: 'wiki/shellie-repo-docs-sample.md',
            base: null,
            summary: 'Shows the API in use.',
            facts: repoFacts({
              address: 'https://github.com/acme/docs-sample.git',
              role: 'sample',
              needs: [{ tool: 'dotnet', range: '9' }],
              showsHowToUseRepository: ['wiki/shellie-repo-web.md'],
            }),
          },
        ],
      },
    ]);
  });

  it('offers relations only to repositories in the brain', async () => {
    const other = viewRepo({
      name: 'mobile',
      path: 'wiki/shellie-repo-mobile.md',
      state: 'proposed',
      facts: repoFacts({
        address: 'https://dev.azure.com/acme/Shop/_git/mobile',
      }),
    });
    setup(projectView({ repositories: [viewRepo(), other] }));
    const api = within(await card('api'));
    expect(api.queryByRole('checkbox', { name: 'Calls mobile' })).toBeNull();
    expect(
      api.getByText('A repository can be chosen here once it is in the brain.'),
    ).toBeTruthy();
  });

  it('gives an edited page Save changes and Undo changes, and saves the change', async () => {
    const { fake } = setup(projectView({ repositories: [viewRepo(), web] }));
    const api = within(await card('api'));
    await userEvent.click(api.getByRole('radio', { name: /^Reference/ }));
    await userEvent.click(
      api.getByRole('checkbox', { name: 'Depends on web' }),
    );
    await userEvent.click(api.getByRole('button', { name: 'Undo changes' }));
    expect(api.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(
      (api.getByRole('radio', { name: /^Work/ }) as HTMLInputElement).checked,
    ).toBe(true);

    await userEvent.click(
      api.getByRole('checkbox', { name: 'Depends on web' }),
    );
    await userEvent.click(api.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    expect(saves(fake)[0][1]).toEqual({
      repositories: [
        {
          name: 'api',
          path: 'wiki/shellie-repo-api.md',
          base: repoFacts(),
          summary: 'The shop backend.',
          facts: repoFacts({
            dependsOnRepository: ['wiki/shellie-repo-web.md'],
          }),
        },
      ],
    });
  });

  it('shows a refused save in its own words, by the card', async () => {
    setup(projectView({ repositories: [viewRepo()] }), undefined, {
      'brain:project:save': () => {
        throw new Error(
          "Error invoking remote method 'brain:project:save': Error: A project or repository page has a change that is not committed; keep or undo it first.",
        );
      },
    });
    const api = within(await card('api'));
    await userEvent.click(api.getByRole('radio', { name: /^Sample/ }));
    await userEvent.click(api.getByRole('button', { name: 'Save changes' }));
    expect((await api.findByRole('alert')).textContent).toBe(
      'A project or repository page has a change that is not committed; keep or undo it first.',
    );
  });

  it('after a refused save, Load again drops the edit and reads the view anew', async () => {
    let n = 0;
    const { fake } = setup(
      projectView({ repositories: [viewRepo()] }),
      undefined,
      {
        'brain:project:get': () => {
          n++;
          return projectView({
            repositories: [
              viewRepo(n > 1 ? { summary: 'Changed by a colleague.' } : {}),
            ],
          });
        },
        'brain:project:save': () => {
          throw new Error(
            "api's role changed while you were editing. Open it again.",
          );
        },
      },
    );
    const api = within(await card('api'));
    await userEvent.click(api.getByRole('radio', { name: /^Sample/ }));
    await userEvent.click(api.getByRole('button', { name: 'Save changes' }));
    expect((await api.findByRole('alert')).textContent).toBe(
      "api's role changed while you were editing. Open it again.",
    );
    await userEvent.click(api.getByRole('button', { name: 'Load again' }));
    await waitFor(() =>
      expect(
        (api.getByLabelText('What api is for') as HTMLInputElement).value,
      ).toBe('Changed by a colleague.'),
    );
    expect(
      (api.getByRole('radio', { name: /^Work/ }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(api.queryByRole('alert')).toBeNull();
    expect(api.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(
      fake.calls.filter((c) => c.channel === 'brain:project:get').length,
    ).toBe(2);
  });

  it('names a repository by its own name, from its address, and titles a new page with it', async () => {
    const proposed = viewRepo({
      name: 'api-clone-2',
      path: 'wiki/shellie-repo-api.md',
      state: 'proposed',
      summary: '',
    });
    const { fake } = setup(projectView({ repositories: [proposed] }));
    const c = within(await card('api'));
    expect(screen.queryByText('api-clone-2')).toBeNull();
    await userEvent.click(c.getByRole('button', { name: 'Add to the brain' }));
    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    expect(saves(fake)[0][1].repositories[0].name).toBe('api');
  });

  it('shows a broken page with its problems and Open the page', async () => {
    const broken = viewRepo({
      state: 'broken',
      facts: null,
      problems: [
        { field: 'role', message: 'role must be work, reference or sample.' },
      ],
    });
    const { onOpenPage } = setup(projectView({ repositories: [broken] }));
    const api = within(await card('api'));
    expect(api.getByText('Does not fit the form')).toBeTruthy();
    expect(
      api.getByText('role must be work, reference or sample.'),
    ).toBeTruthy();
    expect(api.queryByRole('radio')).toBeNull();
    await userEvent.click(api.getByRole('button', { name: 'Open the page' }));
    expect(onOpenPage).toHaveBeenCalledWith('wiki/shellie-repo-api.md');
  });

  it('lists the repositories that could not be proposed, with the reason', async () => {
    setup(
      projectView({
        notProposed: [
          { folder: '/code/scratch', reason: 'It has no remote named origin.' },
        ],
      }),
    );
    const list = await screen.findByRole('region', {
      name: 'Not proposed',
    });
    expect(within(list).getByText('scratch')).toBeTruthy();
    expect(
      within(list).getByText('It has no remote named origin.'),
    ).toBeTruthy();
  });

  it('asks nothing for a brain whose skills are older, and offers Update skills', async () => {
    const { fake, onUpdateSkills } = setup(projectView(), {
      templatesVersion: 19,
    });
    expect(
      screen.getByText('This brain’s skills are older than this view needs.'),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Update skills' }),
    );
    expect(onUpdateSkills).toHaveBeenCalled();
    expect(fake.calls.some((c) => c.channel === 'brain:project:get')).toBe(
      false,
    );
  });

  it('says the same when the view itself is not ready', async () => {
    setup(projectView({ ready: false }));
    expect(
      await screen.findByText(
        'This brain’s skills are older than this view needs.',
      ),
    ).toBeTruthy();
  });

  it('counts its clicks without names', async () => {
    const { fake } = setup(projectView({ repositories: [viewRepo()] }));
    const api = within(await card('api'));
    await userEvent.click(api.getByRole('button', { name: 'Open the page' }));
    await userEvent.click(api.getByRole('radio', { name: /^Sample/ }));
    await userEvent.click(api.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(fake.tracked.map((t) => JSON.stringify(t))).toEqual([
        expect.stringContaining('"project-open-page"'),
        expect.stringContaining('"project-save"'),
      ]),
    );
    expect(JSON.stringify(fake.tracked)).not.toMatch(/api|shellie-repo/);
  });
});
