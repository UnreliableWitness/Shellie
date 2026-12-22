import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { BrainJob } from '../../../../shared/brain';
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
import { useStore } from '../../../store';
import {
  partMap,
  partOf,
  projectForm,
  runsIt,
} from '../../../test-helpers/projectScreen';
import { BrainProject } from './BrainProject';
import { ProjectOfferChip, useProjectOffer } from './ProjectOffer';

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
const card = (name: string) => partOf(name);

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
    const project = await projectForm();
    expect(within(project).getByText('Shop')).toBeTruthy();
    expect(within(project).getByText('Azure DevOps: acme / Shop')).toBeTruthy();
    expect(within(project).getByText('Azure DevOps (acme)')).toBeTruthy();
    expect(
      (
        within(project).getByRole('checkbox', {
          name: 'Scope guard',
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);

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

  it('says what Needs means', async () => {
    setup(projectView({ repositories: [viewRepo()] }));
    await card('api');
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
    const project = await projectForm();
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
    const project = await projectForm();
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
            label: 'docs-sample',
            path: 'wiki/shellie-repo-docs-sample.md',
            base: null,
            summaryBase: null,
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
          label: 'api',
          path: 'wiki/shellie-repo-api.md',
          base: repoFacts(),
          summaryBase: 'The shop backend.',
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
    // Reading the page again does not help here: no Load again, and the edit stays.
    expect(api.queryByRole('button', { name: 'Load again' })).toBeNull();
    expect(
      (api.getByRole('radio', { name: /^Sample/ }) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it('keeps the base an edit started from when the view reloads with a colleague’s change', async () => {
    let n = 0;
    const { fake } = setup(projectView(), undefined, {
      'brain:project:get': () =>
        projectView({
          repositories: [
            viewRepo(
              ++n > 1 ? { facts: repoFacts({ defaultBranch: 'develop' }) } : {},
            ),
          ],
        }),
    });
    const api = within(await card('api'));
    await userEvent.click(api.getByRole('radio', { name: /^Sample/ }));
    act(() => fake.emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() => expect(n).toBe(2));
    // The edit is the person's: the reload neither undoes it nor moves its base.
    expect(
      (api.getByRole('radio', { name: /^Sample/ }) as HTMLInputElement).checked,
    ).toBe(true);
    await userEvent.click(api.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    const sent = saves(fake)[0][1].repositories[0];
    expect(sent.base).toEqual(repoFacts());
    expect(sent.facts).toEqual(repoFacts({ role: 'sample' }));
  });

  it('after a colleague changed the same field, Load again keeps the person’s changes over the new facts', async () => {
    let n = 0;
    const { fake } = setup(projectView(), undefined, {
      'brain:project:get': () =>
        projectView({
          repositories: [
            viewRepo(
              ++n > 1
                ? {
                    summary: 'Changed by a colleague.',
                    facts: repoFacts({ role: 'reference' }),
                  }
                : {},
            ),
          ],
        }),
      'brain:project:save': () => {
        if (n < 2)
          throw new Error(
            "api's role changed while you were editing. Choose Load again to see it with your changes.",
          );
        return { saved: ['wiki/shellie-repo-api.md'], note: null };
      },
    });
    const api = within(await card('api'));
    await userEvent.click(api.getByRole('radio', { name: /^Sample/ }));
    await userEvent.click(api.getByRole('button', { name: 'Save changes' }));
    expect((await api.findByRole('alert')).textContent).toBe(
      "api's role changed while you were editing. Choose Load again to see it with your changes.",
    );
    await userEvent.click(api.getByRole('button', { name: 'Load again' }));
    await waitFor(() =>
      expect(
        (api.getByLabelText('What api is for') as HTMLInputElement).value,
      ).toBe('Changed by a colleague.'),
    );
    expect(
      (api.getByRole('radio', { name: /^Sample/ }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(api.queryByRole('alert')).toBeNull();
    await userEvent.click(api.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saves(fake)).toHaveLength(2));
    const sent = saves(fake)[1][1].repositories[0];
    expect(sent.base).toEqual(repoFacts({ role: 'reference' }));
    expect(sent.facts).toEqual(repoFacts({ role: 'sample' }));
    expect(sent.summary).toBe('Changed by a colleague.');
  });

  it('keeps a saved edit until the new view arrives', async () => {
    let n = 0;
    setup(projectView(), undefined, {
      'brain:project:get': () =>
        projectView({
          repositories: [
            viewRepo(++n > 1 ? { facts: repoFacts({ role: 'sample' }) } : {}),
          ],
        }),
    });
    const api = within(await card('api'));
    await userEvent.click(api.getByRole('radio', { name: /^Sample/ }));
    await userEvent.click(api.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(n).toBe(2));
    expect(
      (api.getByRole('radio', { name: /^Sample/ }) as HTMLInputElement).checked,
    ).toBe(true);
    await waitFor(() =>
      expect(api.queryByRole('button', { name: 'Save changes' })).toBeNull(),
    );
  });

  it('shows what the save says beside saved as one quiet line under the card', async () => {
    setup(projectView({ repositories: [viewRepo()] }), undefined, {
      'brain:project:save': () => ({
        saved: ['wiki/shellie-repo-api.md'],
        note: 'The page is saved; the brain’s index does not list it yet.',
      }),
    });
    const api = within(await card('api'));
    await userEvent.click(api.getByRole('radio', { name: /^Sample/ }));
    await userEvent.click(api.getByRole('button', { name: 'Save changes' }));
    expect((await api.findByRole('status')).textContent).toBe(
      'The page is saved; the brain’s index does not list it yet.',
    );
    expect(api.queryByRole('alert')).toBeNull();
  });

  describe('Load again lays lists over element by element', () => {
    const X = 'wiki/shellie-repo-x.md';
    const xRepo = viewRepo({
      name: 'x',
      path: X,
      facts: repoFacts({ address: 'https://dev.azure.com/acme/Shop/_git/x' }),
      summary: '',
    });
    const refusal =
      "api's calls changed while you were editing. Choose Load again to see it with your changes.";
    /** api calls x; after the refused save the next view is `second`. */
    const run = (second: () => ProjectView) => {
      let n = 0;
      const first = projectView({
        repositories: [
          viewRepo({ facts: repoFacts({ callsRepository: [X] }) }),
          web,
          xRepo,
        ],
      });
      return setup(first, undefined, {
        'brain:project:get': () => (++n > 1 ? second() : first),
        'brain:project:save': () => {
          if (n < 2) throw new Error(refusal);
          return { saved: ['wiki/shellie-repo-api.md'], note: null };
        },
      });
    };
    const addWebAndLoadAgain = async () => {
      const api = within(await card('api'));
      await userEvent.click(api.getByRole('checkbox', { name: 'Calls web' }));
      await userEvent.click(api.getByRole('button', { name: 'Save changes' }));
      expect((await api.findByRole('alert')).textContent).toBe(refusal);
      await userEvent.click(api.getByRole('button', { name: 'Load again' }));
      return api;
    };

    it('a relation a colleague removed does not come back', async () => {
      const { fake } = run(() =>
        projectView({ repositories: [viewRepo(), web, xRepo] }),
      );
      const api = await addWebAndLoadAgain();
      await waitFor(() =>
        expect(
          (api.getByRole('checkbox', { name: 'Calls x' }) as HTMLInputElement)
            .checked,
        ).toBe(false),
      );
      expect(
        (api.getByRole('checkbox', { name: 'Calls web' }) as HTMLInputElement)
          .checked,
      ).toBe(true);
      await userEvent.click(api.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(saves(fake)).toHaveLength(2));
      const sent = saves(fake)[1][1].repositories[0];
      expect(sent.facts.callsRepository).toEqual(['wiki/shellie-repo-web.md']);
      expect(sent.base?.callsRepository).toEqual([]);
    });

    it('a relation to a repository no longer in the brain is left out, and said so', async () => {
      const { fake } = run(() =>
        projectView({
          repositories: [
            viewRepo({ facts: repoFacts({ callsRepository: [X] }) }),
            web,
          ],
        }),
      );
      const api = await addWebAndLoadAgain();
      expect((await api.findByRole('status')).textContent).toBe(
        'x is no longer in the brain, so that relation was left out.',
      );
      await userEvent.click(api.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(saves(fake)).toHaveLength(2));
      expect(saves(fake)[1][1].repositories[0].facts.callsRepository).toEqual([
        'wiki/shellie-repo-web.md',
      ]);
    });
  });

  it('sends the summary the card showed when editing started as its base', async () => {
    let n = 0;
    const { fake } = setup(projectView(), undefined, {
      'brain:project:get': () =>
        projectView({
          repositories: [
            viewRepo(++n > 1 ? { summary: 'Changed by a colleague.' } : {}),
          ],
        }),
    });
    const api = within(await card('api'));
    await userEvent.click(api.getByRole('radio', { name: /^Sample/ }));
    act(() => fake.emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() => expect(n).toBe(2));
    await userEvent.click(api.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    const sent = saves(fake)[0][1].repositories[0];
    // The save keeps the colleague's summary: the person's is the one they started from.
    expect(sent.summaryBase).toBe('The shop backend.');
    expect(sent.summary).toBe('The shop backend.');
  });

  it('leaves a proposed repository out on this computer, folded into one line, and proposes it again', async () => {
    localStorage.clear();
    const proposed = viewRepo({
      name: 'scratch',
      path: 'wiki/shellie-repo-scratch.md',
      state: 'proposed',
      summary: '',
      facts: repoFacts({ address: 'https://github.com/acme/scratch.git' }),
    });
    const view = projectView({ repositories: [viewRepo(), proposed] });
    const { fake } = setup(view);
    const c = within(await card('scratch'));
    await userEvent.click(c.getByRole('button', { name: 'Leave out' }));
    // Folded away: off the map, and the choice moves on to the part left.
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Part scratch' })).toBeNull(),
    );
    expect(
      within(await partMap()).queryByRole('button', { name: 'scratch' }),
    ).toBeNull();
    expect(screen.getByRole('region', { name: 'Part api' })).toBeTruthy();
    expect(screen.getByText('1 part left out.')).toBeTruthy();
    await waitFor(() =>
      expect(
        fake.calls
          .filter((c) => c.channel === 'brain:project:setLeftOut')
          .map((c) => c.args),
      ).toEqual([['b1', 'github.com/acme/scratch', true]]),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    const again = within(await card('scratch'));
    await userEvent.click(again.getByRole('button', { name: 'Propose again' }));
    expect(screen.queryByText(/left out\./)).toBeNull();
    expect(
      fake.calls
        .filter((c) => c.channel === 'brain:project:setLeftOut')
        .map((c) => c.args),
    ).toEqual([
      ['b1', 'github.com/acme/scratch', true],
      ['b1', 'github.com/acme/scratch', false],
    ]);
    expect(JSON.stringify(fake.tracked)).toContain('project-leave-out');
    expect(JSON.stringify(fake.tracked)).not.toMatch(/scratch/);
  });

  it('tells two repositories with the same name apart, on cards and in relations', async () => {
    const acme = viewRepo({
      path: 'wiki/shellie-repo-api.md',
      facts: repoFacts({ address: 'https://github.com/acme/api.git' }),
    });
    const contoso = viewRepo({
      path: 'wiki/shellie-repo-api-2.md',
      facts: repoFacts({ address: 'https://github.com/contoso/api.git' }),
    });
    const { fake } = setup(projectView({ repositories: [acme, contoso, web] }));
    const map = within(await partMap());
    expect(map.getByRole('button', { name: 'contoso/api' })).toBeTruthy();
    expect(map.getByRole('button', { name: 'web' })).toBeTruthy();
    const a = within(await card('acme/api'));
    expect(a.getByRole('checkbox', { name: 'Calls contoso/api' })).toBeTruthy();
    // A new page's title is still the repository's own name.
    await userEvent.click(a.getByRole('radio', { name: /^Sample/ }));
    await userEvent.click(a.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    // The save's sentences name it as its card does.
    expect(saves(fake)[0][1].repositories[0]).toMatchObject({
      name: 'api',
      label: 'acme/api',
    });
  });

  it('moves focus to the new Tool field, and back to Add a need after Remove', async () => {
    setup(projectView({ repositories: [viewRepo()] }));
    const api = within(await card('api'));
    await userEvent.click(api.getByRole('button', { name: 'Add a need' }));
    expect(document.activeElement).toBe(api.getByLabelText('Tool 1'));
    await userEvent.click(api.getByRole('button', { name: 'Remove need 1' }));
    expect(document.activeElement).toBe(
      api.getByRole('button', { name: 'Add a need' }),
    );
  });

  it('says from when it shows the project when reading it again fails', async () => {
    let n = 0;
    const { fake } = setup(projectView(), undefined, {
      'brain:project:get': () => {
        if (++n > 1) throw new Error('offline');
        return projectView({ repositories: [viewRepo()] });
      },
    });
    await card('api');
    act(() => fake.emit('brain:changed', { brainId: 'b1' }));
    expect(await screen.findByText(/Showing the project as of/)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Part api' })).toBeTruthy();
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
    // Titled by the repository's own name from its address, never the folder's.
    expect(saves(fake)[0][1].repositories[0]).toMatchObject({
      name: 'api',
      label: 'api',
    });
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
    expect(
      within(await partMap()).getByRole('button', { name: 'api' }),
    ).toHaveAccessibleDescription(expect.stringContaining('Needs fixing'));
    const api = within(await card('api'));
    expect(api.getByText('Needs fixing')).toBeTruthy();
    expect(
      api.getByText('role must be work, reference or sample.'),
    ).toBeTruthy();
    // No form to open for a page that does not fit it.
    expect(api.queryByRole('button', { name: 'Change' })).toBeNull();
    expect(api.queryByRole('radio')).toBeNull();
    await userEvent.click(api.getByRole('button', { name: 'Open its page' }));
    expect(onOpenPage).toHaveBeenCalledWith('wiki/shellie-repo-api.md');
  });

  it('lists the repositories that could not be proposed, with the reason', async () => {
    setup(
      projectView({
        notProposed: [
          {
            folder: '/code/scratch',
            reason: 'This folder has no git address.',
          },
        ],
      }),
    );
    const list = await screen.findByRole('region', {
      name: 'Not proposed',
    });
    expect(within(list).getByText('scratch')).toBeTruthy();
    expect(
      within(list).getByText('This folder has no git address.'),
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

describe('BrainProject after the app walk', () => {
  const job = (over: Partial<BrainJob>): BrainJob =>
    ({
      id: 'j1',
      brainId: 'b1',
      kind: 'relate',
      source: null,
      status: 'failed',
      startedAt: '2026-12-20T10:00:00Z',
      endedAt: '2026-12-20T10:05:00Z',
      sessionId: null,
      result: null,
      error: "The agent's answer could not be read. Run it again.",
      background: false,
      agent: 'claude',
      model: null,
      ...over,
    }) as BrainJob;
  const show = (
    view: ProjectView,
    jobs: BrainJob[] = [],
    over: Parameters<typeof installFakeApi>[0] = {},
  ) => {
    const fake = installFakeApi({
      'brain:project:get': () => view,
      'brain:project:suggestions': () => ({
        suggestions: null,
        lastPass: null,
      }),
      ...over,
    });
    const props = {
      brainId: 'b1',
      templatesVersion: 20,
      onOpenPage: vi.fn(),
      onUpdateSkills: vi.fn(),
      jobs,
    };
    const r = render(<BrainProject {...props} />);
    return {
      fake,
      rerender: (j: BrainJob[]) =>
        r.rerender(<BrainProject {...props} jobs={j} />),
    };
  };

  it('shows why the last pass was refused under its button, and nothing while another runs', async () => {
    const { rerender } = show(projectView({ repositories: [viewRepo()] }), [
      job({}),
    ]);
    const pass = await screen.findByRole('region', {
      name: 'How these repositories relate',
    });
    expect(within(pass).getByRole('alert').textContent).toBe(
      "The agent's answer could not be read. Run it again.",
    );
    rerender([
      job({}),
      job({ id: 'j2', status: 'running', endedAt: null, error: null }),
    ]);
    expect(within(pass).queryByRole('alert')).toBeNull();
    rerender([
      job({}),
      job({
        id: 'j2',
        status: 'done',
        endedAt: '2026-12-20T11:00:00Z',
        error: null,
      }),
    ]);
    expect(within(pass).queryByRole('alert')).toBeNull();
  });

  it('shows any other failure of the pass by its reason, never its text; the detail stays in Activity', async () => {
    show(projectView({ repositories: [viewRepo()] }), [
      job({
        error: 'spawn claude ENOENT in /Users/dana/brain',
        failedIn: 'agent',
        reason: 'other',
      }),
    ]);
    const pass = await screen.findByRole('region', {
      name: 'How these repositories relate',
    });
    expect(within(pass).getByRole('alert').textContent).toBe(
      'The agent stopped before it answered. The details are in Activity.',
    );
  });

  it('says before a pass when the last setup check found Claude Code signed out, and still lets it run', async () => {
    const { fake } = show(projectView({ repositories: [viewRepo()] }), [], {
      'setup:cached': () => ({
        checkedAt: '2026-12-21T08:00:00Z',
        checks: [
          { id: 'claude', state: 'signed-out', detail: null, needed: true },
        ],
      }),
      'brain:project:relate': () => undefined,
    });
    const pass = await screen.findByRole('region', {
      name: 'How these repositories relate',
    });
    expect(
      await within(pass).findByText(
        /Claude Code is not signed in on this computer\./,
      ),
    ).toBeInTheDocument();
    expect(
      within(pass).getByRole('button', { name: 'Sign in on This computer' }),
    ).toBeInTheDocument();
    await userEvent.click(
      within(pass).getByRole('button', {
        name: 'Work out how these repositories relate',
      }),
    );
    await waitFor(() =>
      expect(fake.calls.some((c) => c.channel === 'brain:project:relate')).toBe(
        true,
      ),
    );
  });

  it('a pass that failed because Claude Code is not signed in says so, with the sign-in', async () => {
    show(projectView({ repositories: [viewRepo()] }), [
      job({
        error:
          'Claude Code stopped (success): Not logged in · Please run /login',
        failedIn: 'agent',
        reason: 'not-signed-in',
      }),
    ]);
    const pass = await screen.findByRole('region', {
      name: 'How these repositories relate',
    });
    const alert = within(pass).getByRole('alert');
    expect(alert).toHaveTextContent(
      'Claude Code is not signed in on this computer.',
    );
    expect(alert).not.toHaveTextContent('/login');
    await userEvent.click(
      within(alert).getByRole('button', { name: 'Sign in on This computer' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'computer',
      from: 'job',
    });
  });

  it('reads the view again when the window comes back after 30 seconds, so a hand edit shows', async () => {
    const { fake } = show(projectView({ repositories: [viewRepo()] }));
    await card('api');
    const reads = () =>
      fake.calls.filter((c) => c.channel === 'brain:project:get').length;
    const before = reads();
    // Within 30 seconds of the last read: not again.
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(reads()).toBe(before);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 31_000);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(reads()).toBe(before + 1));
    clock.mockRestore();
  });

  it('says on both cards from the start when two pages are for one repository, each with Open the page', async () => {
    const twice = [
      {
        field: 'address',
        message: 'Another page is for this repository. Keep one of them first.',
      },
    ];
    show(
      projectView({
        repositories: [
          viewRepo({ problems: twice }),
          viewRepo({ path: 'wiki/shellie-repo-api-copy.md', problems: twice }),
        ],
      }),
    );
    // Same repository twice: both named by its whole address, both flagged.
    const cards = within(await partMap()).getAllByRole('button', {
      name: 'dev.azure.com/acme/shop/api',
    });
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      expect(card).toHaveAccessibleDescription(
        expect.stringContaining('Needs fixing'),
      );
      await userEvent.click(card);
      const c = screen.getByRole('region', {
        name: 'Part dev.azure.com/acme/shop/api',
      });
      expect(
        within(c).getByText(
          'Another page is for this repository. Keep one of them first.',
        ),
      ).toBeTruthy();
      expect(
        within(c).getByRole('button', { name: 'Open its page' }),
      ).toBeTruthy();
    }
  });

  it('never offers a page Shellie cannot read as a relation choice', async () => {
    show(
      projectView({
        repositories: [
          viewRepo(),
          viewRepo({
            name: 'A repository page that cannot be read',
            path: 'wiki/shellie-repo-x.md',
            state: 'broken',
            facts: null,
            here: 'not-here',
          }),
        ],
      }),
    );
    const api = within(await card('api'));
    expect(api.queryByRole('checkbox', { name: /cannot be read/ })).toBeNull();
    expect(
      api.queryByText(
        'A repository can be chosen here once it is in the brain.',
      ),
    ).toBeNull();
  });

  it('names a GitHub board by its title when the connection knows it', async () => {
    const view = projectView();
    show({
      ...view,
      project: {
        ...view.project,
        facts: {
          ...view.project.facts!,
          tracker: { kind: 'github', owner: 'UnreliableWitness', board: 3 },
        },
        boardTitle: 'Shellie Test',
      },
    });
    const project = await projectForm();
    expect(
      within(project).getByText(
        'GitHub: UnreliableWitness, board Shellie Test',
      ),
    ).toBeTruthy();
  });

  it('saves a new page titled with the repository’s own capitals, and names it so', async () => {
    const fake = installFakeApi({
      'brain:project:get': () =>
        projectView({
          repositories: [
            viewRepo({
              name: 'myapi-folder',
              state: 'proposed',
              summary: '',
              facts: repoFacts({
                address: 'https://github.com/acme/MyApi.git',
              }),
            }),
          ],
        }),
      'brain:project:save': () => ({ saved: [], note: null }),
    });
    render(
      <BrainProject
        brainId="b1"
        templatesVersion={20}
        onOpenPage={vi.fn()}
        onUpdateSkills={vi.fn()}
      />,
    );
    const c = within(await card('MyApi'));
    await userEvent.click(c.getByRole('button', { name: 'Add to the brain' }));
    const [, body] = saves(fake)[0];
    expect(body.repositories[0]).toMatchObject({
      name: 'MyApi',
      label: 'MyApi',
    });
  });

  it('while hidden reads the view for the header but not the suggestions, and the suggestions once when shown again', async () => {
    const fake = installFakeApi({
      'brain:project:get': () => projectView({ repositories: [viewRepo()] }),
    });
    const props = {
      brainId: 'b1',
      templatesVersion: 20,
      onOpenPage: vi.fn(),
      onUpdateSkills: vi.fn(),
    };
    const { rerender } = render(<BrainProject {...props} />);
    await card('api');
    const reads = (channel: string) =>
      fake.calls.filter((c) => c.channel === channel).length;
    const before = {
      view: reads('brain:project:get'),
      suggestions: reads('brain:project:suggestions'),
    };
    expect(before.view).toBe(1);
    rerender(<BrainProject {...props} hidden />);
    // Five changes while another view of the brain is open: the view is read each time (the header's offer follows
    // it; its remotes come from main's cache), the suggestions not at all. Before the clean-up: five of each.
    for (let i = 0; i < 5; i++) {
      act(() => fake.emit('brain:changed', { brainId: 'b1' }));
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(reads('brain:project:get')).toBe(before.view + 5);
    expect(reads('brain:project:suggestions')).toBe(before.suggestions);
    rerender(<BrainProject {...props} />);
    await waitFor(() =>
      expect(reads('brain:project:suggestions')).toBe(before.suggestions + 1),
    );
    expect(reads('brain:project:get')).toBe(before.view + 5);
  });

  it('a page arriving by sync while hidden makes the header’s offer appear, and go again', async () => {
    let view = projectView({ repositories: [viewRepo()] });
    const fake = installFakeApi({ 'brain:project:get': () => view });
    /** The brain screen's header and its hidden Project view, as BrainScreen wires them. */
    function Screen({ hidden, opened }: { hidden: boolean; opened: boolean }) {
      const { offer, follow } = useProjectOffer('b1', true);
      return (
        <>
          {offer && <ProjectOfferChip onOpen={vi.fn()} />}
          {opened && (
            <BrainProject
              brainId="b1"
              templatesVersion={20}
              onOpenPage={vi.fn()}
              onUpdateSkills={vi.fn()}
              onView={follow}
              hidden={hidden}
            />
          )}
        </>
      );
    }
    // As on the brain screen: the header reads first, the Project view mounts once opened, then another view opens.
    const { rerender } = render(<Screen hidden={false} opened={false} />);
    await waitFor(() =>
      expect(fake.calls.some((c) => c.channel === 'brain:project:get')).toBe(
        true,
      ),
    );
    rerender(<Screen hidden={false} opened />);
    await card('api');
    rerender(<Screen hidden opened />);
    expect(
      screen.queryByRole('button', { name: 'Describe the project' }),
    ).toBeNull();
    // A colleague's sync takes the project page away: Shellie can propose it again.
    view = projectView({
      project: {
        state: 'proposed',
        path: 'wiki/shellie-project.md',
        facts: projectView().project.facts,
        problems: [],
      },
      repositories: [viewRepo()],
    });
    act(() => fake.emit('brain:changed', { brainId: 'b1' }));
    expect(
      await screen.findByRole('button', { name: 'Describe the project' }),
    ).toBeTruthy();
    // The next sync brings the page back: the offer goes.
    view = projectView({ repositories: [viewRepo()] });
    act(() => fake.emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Describe the project' }),
      ).toBeNull(),
    );
  });
});

describe('a repository’s settings on its card', () => {
  const settings = {
    page: { setupCommands: ['npm ci'] },
    file: { state: 'none' as const },
    differs: [],
  };
  const show = (repositories: ProjectView['repositories'], repoId?: string) => {
    const fake = installFakeApi({
      'brain:project:get': () => projectView({ repositories }),
      'project:settings': () => settings,
    });
    render(
      <BrainProject
        brainId="b1"
        connectionId="c1"
        templatesVersion={20}
        onOpenPage={vi.fn()}
        onUpdateSkills={vi.fn()}
        showRepoId={repoId}
      />,
    );
    return fake;
  };

  it('shows them for a repository on this computer only', async () => {
    const fake = show([
      viewRepo({ repoId: 'r1' }),
      { ...web, here: 'not-here' },
    ]);
    const api = await partOf('api', { change: false });
    // Folded under How Shellie runs it, with what a command needs to run.
    expect(
      within(api).queryByRole('region', { name: 'Settings of api' }),
    ).toBeNull();
    await runsIt(api);
    expect(
      await within(api).findByRole('region', { name: 'Settings of api' }),
    ).toBeTruthy();
    expect(
      within(api).getByText(/only after a person accepts them there/),
    ).toBeTruthy();
    expect(
      fake.calls
        .filter((c) => c.channel === 'project:settings')
        .map((c) => c.args),
    ).toEqual([['c1', 'r1', 'b1']]);
  });

  it('brings the card it was opened for into view', async () => {
    const seen: (string | undefined)[] = [];
    const before = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: HTMLElement) {
      seen.push(this.dataset.repoId);
    };
    try {
      show([viewRepo({ repoId: 'r1' }), { ...web, repoId: 'r2' }], 'r2');
      await waitFor(() => expect(seen).toEqual(['r2']));
    } finally {
      Element.prototype.scrollIntoView = before;
    }
  });
});
