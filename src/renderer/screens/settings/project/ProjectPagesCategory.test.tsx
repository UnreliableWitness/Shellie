import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Connection } from '../../../../shared/types';
import { brainView } from '../../../test-helpers/brainFixture';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import {
  projectView,
  repoFacts,
  viewRepo,
} from '../../../test-helpers/projectViewFixture';
import { useStore } from '../../../store';
import { ProjectPagesCategory } from './ProjectPagesCategory';

const conn = {
  id: 'c1',
  name: 'acme',
  // The brain's project: Settings shows the project's brain by the one rule.
  project: 'Shellie',
  provider: 'azure-devops',
} as unknown as Connection;

beforeEach(() => {
  useStore.setState({
    notices: [],
    screen: { kind: 'settings', scope: 'project', connectionId: 'c1' },
  });
});

const ready = brainView({ templatesVersion: 20 });

describe('ProjectPagesCategory', () => {
  it('says what to do without a brain, and goes to the Brains section', async () => {
    installFakeApi({ 'brain:list': () => [] });
    render(
      <ProjectPagesCategory
        connection={conn}
        active
        title="Project in the brain"
      />,
    );
    expect(await screen.findByText(/needs a brain/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Open Brains' }));
    expect(useStore.getState().screen).toMatchObject({
      kind: 'settings',
      section: 'project-brains',
      connectionId: 'c1',
    });
  });

  it('lists the project and its repositories read-only, and opens pages and the view', async () => {
    const a = installFakeApi({
      'brain:list': () => [ready],
      'brain:project:get': () =>
        projectView({
          repositories: [
            viewRepo(),
            viewRepo({
              path: 'wiki/shellie-repo-web.md',
              facts: repoFacts({
                role: 'reference',
                address: 'https://dev.azure.com/acme/Shop/_git/web',
              }),
            }),
            viewRepo({
              path: 'wiki/shellie-repo-new.md',
              state: 'proposed',
              facts: repoFacts({
                address: 'https://dev.azure.com/acme/Shop/_git/new',
              }),
            }),
          ],
        }),
    });
    render(
      <ProjectPagesCategory
        connection={conn}
        active
        title="Project in the brain"
      />,
    );
    const api = await screen.findByRole('group', { name: 'Repository api' });
    expect(within(api).getByText('Work')).toBeInTheDocument();
    expect(
      within(api).getByText('https://dev.azure.com/acme/Shop/_git/api'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('group', { name: 'Repository web' })).getByText(
        'Reference',
      ),
    ).toBeInTheDocument();
    const proposed = screen.getByRole('group', { name: 'Repository new' });
    expect(
      within(proposed).getByText('Not in the brain yet'),
    ).toBeInTheDocument();
    expect(
      within(proposed).queryByRole('button', { name: 'Open the page' }),
    ).toBeNull();

    await userEvent.click(
      within(api).getByRole('button', { name: 'Open the page' }),
    );
    expect(useStore.getState().screen).toMatchObject({
      kind: 'brain',
      brainId: 'b1',
      open: { path: 'wiki/shellie-repo-api.md' },
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Open the Project view' }),
    );
    expect(useStore.getState().screen).toMatchObject({
      kind: 'brain',
      brainId: 'b1',
      focus: 'project',
    });
    expect(
      a.calls.filter((c) => c.channel === 'brain:project:get'),
    ).toHaveLength(1);
  });

  it('shows the project and a repository in each state', async () => {
    const view = (state: 'there' | 'broken' | 'proposed') =>
      projectView({
        project: {
          ...projectView().project,
          state,
          facts: state === 'broken' ? null : projectView().project.facts,
          problems: [],
        },
        repositories: [
          viewRepo({
            state,
            facts: state === 'broken' ? null : repoFacts(),
          }),
        ],
      });
    for (const state of ['there', 'broken', 'proposed'] as const) {
      installFakeApi({
        'brain:list': () => [ready],
        'brain:project:get': () => view(state),
      });
      const { unmount } = render(
        <ProjectPagesCategory
          connection={conn}
          active
          title="Project in the brain"
        />,
      );
      const project = await screen.findByRole('group', { name: 'Project' });
      const repo = screen.getByRole('group', { name: 'Repository api' });
      for (const row of [project, repo]) {
        const open = within(row).queryByRole('button', {
          name: 'Open the page',
        });
        expect(!!open).toBe(state !== 'proposed');
        expect(!!within(row).queryByText('Not in the brain yet')).toBe(
          state === 'proposed',
        );
        expect(
          !!within(row).queryByText('This page does not fit its form.'),
        ).toBe(state === 'broken');
      }
      expect(
        screen.getByRole('button', { name: 'Open the Project view' }),
      ).toBeInTheDocument();
      if (state === 'there') {
        expect(
          within(project).getByText('Azure DevOps: acme / Shop'),
        ).toBeInTheDocument();
        await userEvent.click(
          within(project).getByRole('button', { name: 'Open the page' }),
        );
        expect(useStore.getState().screen).toMatchObject({
          kind: 'brain',
          open: { path: 'wiki/shellie-project.md' },
        });
      }
      unmount();
    }
  });

  it('says so when the project cannot be read, and tries again', async () => {
    let n = 0;
    installFakeApi({
      'brain:list': () => [ready],
      'brain:project:get': () => {
        if (++n === 1) throw new Error('offline');
        return projectView({ repositories: [viewRepo()] });
      },
    });
    render(
      <ProjectPagesCategory
        connection={conn}
        active
        title="Project in the brain"
      />,
    );
    expect(
      await screen.findByText('The project could not be read.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('group', { name: 'Repository api' }),
    ).toBeInTheDocument();
  });

  it('reads nothing while hidden', async () => {
    const a = installFakeApi({ 'brain:list': () => [ready] });
    render(
      <ProjectPagesCategory
        connection={conn}
        active={false}
        title="Project in the brain"
      />,
    );
    await waitFor(() =>
      expect(a.calls.map((c) => c.channel)).toContain('brain:list'),
    );
    await act(async () => undefined);
    expect(a.calls.map((c) => c.channel)).not.toContain('brain:project:get');
  });

  it('a brain with older skills only offers the Project view', async () => {
    installFakeApi({
      'brain:list': () => [brainView({ templatesVersion: 19 })],
    });
    render(
      <ProjectPagesCategory
        connection={conn}
        active
        title="Project in the brain"
      />,
    );
    expect(
      await screen.findByRole('button', { name: 'Open the Project view' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /Repository/ })).toBeNull();
  });

  it('shows what this computer lacks for the project in one line, read only while the scope is shown', async () => {
    const a = installFakeApi({
      'brain:list': () => [ready],
      'brain:project:get': () => projectView(),
      'project:report': () => ({
        connectionId: 'c1',
        brainId: 'b1',
        at: '2026-12-21T10:00:00.000Z',
        summary: { text: '1 thing needs you.', open: true, toLookAt: true },
        lines: [
          {
            id: 'agent',
            about: 'agent',
            state: 'missing',
            text: 'No agent is installed.',
            fix: { kind: 'setup-fix', checkId: 'claude' },
          },
        ],
      }),
    });
    const { rerender } = render(
      <ProjectPagesCategory
        connection={conn}
        active={false}
        title="Project in the brain"
      />,
    );
    await screen.findByRole('button', { name: 'Open the Project view' });
    expect(a.calls.some((c) => c.channel === 'project:report')).toBe(false);
    rerender(
      <ProjectPagesCategory
        connection={conn}
        active
        title="Project in the brain"
      />,
    );
    expect(
      await screen.findByText('This computer: 1 thing needs you.'),
    ).toBeInTheDocument();
    // The report of the brain Settings shows, picked by the one rule (`projectBrainOf`).
    expect(a.calls.find((c) => c.channel === 'project:report')?.args).toEqual([
      'c1',
      { brainId: 'b1' },
    ]);
  });
});
