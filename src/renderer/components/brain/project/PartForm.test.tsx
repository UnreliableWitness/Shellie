import { act, render, screen, waitFor, within } from '@testing-library/react';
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
import {
  addLine,
  linesIn,
  partOf,
  runsIt,
} from '../../../test-helpers/projectScreen';
import { BrainProject } from './BrainProject';

const API = 'wiki/shellie-repo-api.md';
const WEB = 'wiki/shellie-repo-web.md';
const KIT = 'wiki/shellie-repo-design-kit.md';

const web = viewRepo({
  name: 'web',
  path: WEB,
  summary: 'The shop front.',
  facts: repoFacts({ address: 'https://dev.azure.com/acme/Shop/_git/web' }),
});
const kit = viewRepo({
  name: 'design-kit',
  path: KIT,
  summary: 'Buttons.',
  facts: repoFacts({
    address: 'https://dev.azure.com/acme/Shop/_git/design-kit',
    role: 'reference',
  }),
});

function setup(
  view: ProjectView,
  handlers: FakeHandlers = {},
  over: { connectionId?: string } = {},
) {
  const fake = installFakeApi({
    'brain:project:get': () => view,
    'brain:project:save': () => ({ saved: [API], note: null }),
    ...handlers,
  });
  render(
    <BrainProject
      brainId="b1"
      templatesVersion={20}
      onOpenPage={vi.fn()}
      onUpdateSkills={vi.fn()}
      connectionId={over.connectionId ?? null}
    />,
  );
  return fake;
}
const saves = (fake: ReturnType<typeof installFakeApi>) =>
  fake.calls
    .filter((c) => c.channel === 'brain:project:save')
    .map((c) => (c.args as [string, ProjectSave])[1]);
const value = (el: HTMLElement) => (el as HTMLInputElement).value;

describe('the form of a part', () => {
  it('asks in plain words: what it is for, what we do with it, how it fits, what must be installed', async () => {
    setup(
      projectView({
        repositories: [
          viewRepo({
            facts: repoFacts({
              needs: [{ tool: 'node', range: '>= 22' }],
              callsRepository: [WEB],
              usesRepositoryAsReference: [KIT],
            }),
          }),
          web,
          kit,
        ],
      }),
    );
    const part = await partOf('api');
    const f = within(part);
    expect(f.getByRole('heading', { name: 'Change api' })).toBeTruthy();
    expect(
      f.getByText(
        'Your team sees these answers too. Nothing changes until you save.',
      ),
    ).toBeTruthy();
    expect(value(f.getByLabelText('What is api for?'))).toBe(
      'The shop backend.',
    );
    expect(
      f.getByRole('group', { name: 'What do you do with it?' }),
    ).toBeTruthy();
    expect(
      (f.getByRole('radio', { name: /^We work on it/ }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(
      f.getByRole('radio', { name: /^We only look things up in it/ }),
    ).toBeTruthy();
    expect(f.getByRole('radio', { name: /^It is an example/ })).toBeTruthy();
    expect(linesIn(part)).toEqual([
      'gets its data from web',
      'looks things up in design-kit',
    ]);
    // Node and its version, as three controls; the page's ">= 22" is not rewritten.
    expect(value(f.getByRole('combobox', { name: 'Program 1' }))).toBe('node');
    expect(value(f.getByLabelText('Version 1'))).toBe('22');
    expect(
      value(f.getByRole('combobox', { name: 'Which versions are fine 1' })),
    ).toBe('newer');
    expect(
      f.getByText('https://dev.azure.com/acme/Shop/_git/api'),
    ).toBeTruthy();
    expect(
      (f.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/callsRepository|Depends on|Uses as reference/);
  });

  it('adds a line, holds Save while a line is not finished, and saves the same line twice as one', async () => {
    const fake = setup(projectView({ repositories: [viewRepo(), web, kit] }));
    const part = await partOf('api');
    const f = within(part);
    await addLine(part, 'cannot work without');
    expect(
      f.getByText('Choose what api gets, or remove the line.'),
    ).toBeTruthy();
    const save = f.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await userEvent.selectOptions(
      f.getByRole('combobox', { name: 'The other part, line 1' }),
      'web',
    );
    expect(
      f.queryByText('Choose what api gets, or remove the line.'),
    ).toBeNull();
    await addLine(part, 'cannot work without', 'web');
    await addLine(part, 'is an example of how to use', 'design-kit');
    expect(linesIn(part)).toEqual([
      'cannot work without web',
      'cannot work without web',
      'is an example of how to use design-kit',
    ]);
    expect(save.disabled).toBe(false);
    await userEvent.click(save);
    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    expect(saves(fake)[0].repositories[0].facts).toEqual(
      repoFacts({
        dependsOnRepository: [WEB],
        showsHowToUseRepository: [KIT],
      }),
    );
  });

  it('removes a line, and a line added and removed leaves nothing to save', async () => {
    setup(
      projectView({
        repositories: [
          viewRepo({ facts: repoFacts({ callsRepository: [WEB] }) }),
          web,
        ],
      }),
    );
    const part = await partOf('api');
    const f = within(part);
    await addLine(part);
    expect(
      screen.getByRole('button', { name: 'api' }),
    ).toHaveAccessibleDescription(expect.stringContaining('Not saved'));
    await userEvent.click(f.getByRole('button', { name: 'Remove line 2' }));
    expect(
      screen.getByRole('button', { name: 'api' }),
    ).not.toHaveAccessibleDescription(expect.stringContaining('Not saved'));
    await userEvent.click(
      f.getByRole('button', { name: 'Remove the line about web' }),
    );
    expect(linesIn(part)).toEqual([]);
    expect(
      (f.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('offers lines only to parts in the brain, never one Shellie cannot read', async () => {
    const mobile = viewRepo({
      name: 'mobile',
      path: 'wiki/shellie-repo-mobile.md',
      state: 'proposed',
      facts: repoFacts({
        address: 'https://dev.azure.com/acme/Shop/_git/mobile',
      }),
    });
    const broken = viewRepo({
      name: 'A repository page that cannot be read',
      path: 'wiki/shellie-repo-x.md',
      state: 'broken',
      facts: null,
      here: 'not-here',
    });
    setup(projectView({ repositories: [viewRepo(), web, mobile, broken] }));
    const part = await partOf('api');
    await addLine(part);
    const options = within(
      within(part).getByRole('combobox', { name: 'The other part, line 1' }),
    )
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual(['Choose…', 'web']);
    expect(
      within(part).getByText(
        'A part can be chosen here once it is in the brain.',
      ),
    ).toBeTruthy();
  });

  it('says so when the brain has no other parts', async () => {
    setup(projectView({ repositories: [viewRepo()] }));
    const f = within(await partOf('api'));
    expect(f.getByText('The brain has no other parts yet.')).toBeTruthy();
    expect(f.queryByRole('button', { name: 'Add a line' })).toBeNull();
  });

  it('lists the programs Shellie knows and Something else…, each with or newer, exactly or any version', async () => {
    const fake = setup(projectView({ repositories: [viewRepo()] }));
    const f = within(await partOf('api'));
    await userEvent.click(f.getByRole('button', { name: 'Add a program' }));
    const program = f.getByRole('combobox', { name: 'Program 1' });
    expect(document.activeElement).toBe(program);
    const names = within(program)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(names.slice(0, 7)).toEqual([
      'Choose…',
      'Node',
      '.NET',
      'Python',
      'Java',
      'Go',
      'Docker',
    ]);
    expect(names.at(-1)).toBe('Something else…');
    await userEvent.selectOptions(program, 'Node');
    await userEvent.type(f.getByLabelText('Version 1'), '20');
    expect(
      value(f.getByRole('combobox', { name: 'Which versions are fine 1' })),
    ).toBe('newer');

    await userEvent.click(f.getByRole('button', { name: 'Add a program' }));
    await userEvent.selectOptions(
      f.getByRole('combobox', { name: 'Program 2' }),
      'Something else…',
    );
    await userEvent.type(f.getByLabelText('Program 2 name'), 'pnpm');
    await userEvent.type(f.getByLabelText('Version 2'), '9');
    await userEvent.selectOptions(
      f.getByRole('combobox', { name: 'Which versions are fine 2' }),
      'exactly',
    );

    await userEvent.click(f.getByRole('button', { name: 'Add a program' }));
    await userEvent.selectOptions(
      f.getByRole('combobox', { name: 'Program 3' }),
      'Docker',
    );
    await userEvent.selectOptions(
      f.getByRole('combobox', { name: 'Which versions are fine 3' }),
      'any version',
    );
    expect(f.queryByLabelText('Version 3')).toBeNull();

    await userEvent.click(f.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    expect(saves(fake)[0].repositories[0].facts.needs).toEqual([
      { tool: 'node', range: '>=20' },
      { tool: 'pnpm', range: '=9' },
      { tool: 'docker', range: '*' },
    ]);
  });

  it('a program with no version typed saves any version, as the form shows nothing to hold it to', async () => {
    const fake = setup(projectView({ repositories: [viewRepo()] }));
    const f = within(await partOf('api'));
    await userEvent.click(f.getByRole('button', { name: 'Add a program' }));
    await userEvent.selectOptions(
      f.getByRole('combobox', { name: 'Program 1' }),
      'Node',
    );
    expect(
      (
        f.getByRole('combobox', {
          name: 'Which versions are fine 1',
        }) as HTMLSelectElement
      ).value,
    ).toBe('newer');
    expect(value(f.getByLabelText('Version 1'))).toBe('');
    await userEvent.click(f.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    expect(saves(fake)[0].repositories[0].facts.needs).toEqual([
      { tool: 'node', range: '*' },
    ]);
  });

  it('moves focus to the new program, and back to Add a program after Remove', async () => {
    setup(projectView({ repositories: [viewRepo()] }));
    const f = within(await partOf('api'));
    await userEvent.click(f.getByRole('button', { name: 'Add a program' }));
    expect(document.activeElement).toBe(
      f.getByRole('combobox', { name: 'Program 1' }),
    );
    await userEvent.click(f.getByRole('button', { name: 'Remove program 1' }));
    expect(document.activeElement).toBe(
      f.getByRole('button', { name: 'Add a program' }),
    );
  });

  it.each(['^20.1', '>=17 <22', '1.0-preview'])(
    'shows %j as written by hand, and a save of only the line on what it is for sends it byte for byte',
    async (range) => {
      const needs = [{ tool: 'node', range }];
      const fake = setup(
        projectView({
          repositories: [viewRepo({ facts: repoFacts({ needs }) })],
        }),
      );
      const f = within(await partOf('api'));
      expect(value(f.getByLabelText('Version 1'))).toBe(range);
      expect(
        value(f.getByRole('combobox', { name: 'Which versions are fine 1' })),
      ).toBe('written');
      expect(f.getByText('Written by hand')).toBeTruthy();
      const line = f.getByLabelText('What is api for?');
      await userEvent.clear(line);
      await userEvent.type(line, 'The orders API.');
      await userEvent.click(f.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(saves(fake)).toHaveLength(1));
      expect(saves(fake)[0].repositories[0].facts.needs).toEqual(needs);
      expect(saves(fake)[0].repositories[0].summary).toBe('The orders API.');
    },
  );

  it('after a colleague’s change, says so above Save with Load their version, keep my changes, and keeps the edit', async () => {
    let n = 0;
    const fake = setup(projectView(), {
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
            "api's role changed while you were editing. Choose Load their version, keep my changes.",
          );
        return { saved: [API], note: null };
      },
    });
    const part = await partOf('api');
    const f = within(part);
    await userEvent.click(f.getByRole('radio', { name: /^It is an example/ }));
    await userEvent.click(f.getByRole('button', { name: 'Save' }));
    const alert = await f.findByRole('alert');
    const load = f.getByRole('button', {
      name: 'Load their version, keep my changes',
    });
    // Above Save.
    expect(
      alert.compareDocumentPosition(f.getByRole('button', { name: 'Save' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      (f.getByRole('radio', { name: /^It is an example/ }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    await userEvent.click(load);
    await waitFor(() =>
      expect(value(f.getByLabelText('What is api for?'))).toBe(
        'Changed by a colleague.',
      ),
    );
    expect(
      (f.getByRole('radio', { name: /^It is an example/ }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    await userEvent.click(f.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saves(fake)).toHaveLength(2));
    expect(saves(fake)[1].repositories[0].base).toEqual(
      repoFacts({ role: 'reference' }),
    );
  });

  it('puts the focus on the form’s heading on Change, and back on Change when it closes', async () => {
    setup(projectView({ repositories: [viewRepo()] }));
    const part = await partOf('api', { change: false });
    const f = within(part);
    await userEvent.click(f.getByRole('button', { name: 'Change' }));
    expect(document.activeElement).toBe(
      f.getByRole('heading', { name: 'Change api' }),
    );
    await userEvent.click(f.getByRole('button', { name: 'Close' }));
    expect(document.activeElement).toBe(
      f.getByRole('button', { name: 'Change' }),
    );

    // Cancel drops the change and closes as well.
    await userEvent.click(f.getByRole('button', { name: 'Change' }));
    await userEvent.click(f.getByRole('radio', { name: /^It is an example/ }));
    expect(f.queryByRole('button', { name: 'Close' })).toBeNull();
    await userEvent.click(f.getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(
      f.getByRole('button', { name: 'Change' }),
    );
    expect(f.getByText('We work on it.')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'api' }),
    ).not.toHaveAccessibleDescription(expect.stringContaining('Not saved'));
  });

  it('keeps How Shellie runs it, folded, under the form while it is open', async () => {
    installFakeApi({
      'brain:project:get': () =>
        projectView({ repositories: [viewRepo({ repoId: 'r1' })] }),
      'project:settings': () => ({
        page: { setupCommands: ['npm ci'] },
        file: { state: 'none' as const },
        differs: [],
        here: [],
      }),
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
    const part = await partOf('api');
    expect(
      within(part).getByRole('heading', { name: 'Change api' }),
    ).toBeTruthy();
    await runsIt(part);
    expect(
      await within(part).findByRole('region', { name: 'Settings of api' }),
    ).toBeTruthy();
    // It stays mounted when the form closes: what it holds is kept.
    const settings = within(part).getByRole('region', {
      name: 'Settings of api',
    });
    await userEvent.click(within(part).getByRole('button', { name: 'Close' }));
    expect(part.contains(settings)).toBe(true);
    await act(async () => {});
  });
});
