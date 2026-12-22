import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { BrainJob } from '../../../../shared/brain';
import type {
  RelateStatus,
  RelationsFile,
} from '../../../../shared/projectRelations';
import type { ProjectSave, ProjectView } from '../../../../shared/projectView';
import { remoteIdentity } from '../../../../shared/remoteIdentity';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import {
  projectView,
  repoFacts,
  viewRepo,
} from '../../../test-helpers/projectViewFixture';
import { partOf } from '../../../test-helpers/projectScreen';
import { BrainProject } from './BrainProject';

const API_ADDRESS = 'https://dev.azure.com/acme/Shop/_git/api';
const WEB_ADDRESS = 'https://dev.azure.com/acme/Shop/_git/web';
const DOCS_ADDRESS = 'https://dev.azure.com/acme/Shop/_git/docs';
const API = remoteIdentity(API_ADDRESS)!;
const WEB = remoteIdentity(WEB_ADDRESS)!;
const DOCS = remoteIdentity(DOCS_ADDRESS)!;

const api = viewRepo({ summary: '' });
const web = viewRepo({
  name: 'web',
  path: 'wiki/shellie-repo-web.md',
  facts: repoFacts({ address: WEB_ADDRESS, role: null }),
  summary: 'The shop front.',
  state: 'proposed',
  here: 'discovered',
});
const docs = viewRepo({
  name: 'docs',
  path: 'wiki/shellie-repo-docs.md',
  facts: repoFacts({ address: DOCS_ADDRESS }),
  summary: 'The docs.',
});

const AT = '2026-12-20T10:00:00.000Z';
const FILE: RelationsFile = {
  format: 1,
  at: AT,
  repositories: [
    {
      repository: API,
      read: true,
      role: null,
      summary: { value: 'The shop API.', reason: 'The README’s first line.' },
      needs: [{ tool: 'node', range: '>=22', reason: 'package.json engines.' }],
      relations: [
        {
          relation: 'callsRepository',
          repository: DOCS,
          reason: 'It links the docs’ API reference.',
        },
        {
          relation: 'dependsOnRepository',
          repository: WEB,
          reason: 'It imports the web package.',
        },
      ],
    },
    {
      repository: WEB,
      read: false,
      role: { value: 'reference', reason: 'Its README says it is read only.' },
      summary: null,
      needs: [],
      relations: [],
    },
  ],
};

function setup(
  o: {
    view?: ProjectView;
    status?: RelateStatus;
    handlers?: FakeHandlers;
    jobs?: BrainJob[];
  } = {},
) {
  let status: RelateStatus = o.status ?? { suggestions: FILE, lastPass: null };
  const fake = installFakeApi({
    'brain:project:get': () =>
      o.view ?? projectView({ repositories: [api, docs, web] }),
    'brain:project:suggestions': () => status,
    'brain:project:save': () => ({ saved: [api.path], note: null }),
    'brain:project:dismissSuggestions': () => {
      status = { ...status, suggestions: null };
    },
    'brain:project:relate': () => undefined,
    ...o.handlers,
  });
  render(
    <BrainProject
      brainId="b1"
      templatesVersion={20}
      onOpenPage={vi.fn()}
      onUpdateSkills={vi.fn()}
      jobs={o.jobs}
    />,
  );
  return fake;
}
const card = (name: string) => partOf(name);
const calls = (fake: ReturnType<typeof installFakeApi>, channel: string) =>
  fake.calls.filter((c) => c.channel === channel).map((c) => c.args);

describe('the agent’s suggestions on the Project view', () => {
  it('lay a valid file into its cards as unsaved edits, with their reasons, and saving the card uses them', async () => {
    const fake = setup();
    const c = within(await card('api'));
    // Laid in: the line (it was empty), the need, the relation to a repository in the brain.
    await waitFor(() =>
      expect(
        (c.getByLabelText('What api is for') as HTMLInputElement).value,
      ).toBe('The shop API.'),
    );
    expect((c.getByLabelText('Tool 1') as HTMLInputElement).value).toBe('node');
    expect(
      (c.getByRole('checkbox', { name: 'Calls docs' }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    const box = c.getByRole('group', { name: 'Suggested for api' });
    expect(
      within(box).getByText('It links the docs’ API reference.'),
    ).toBeTruthy();
    expect(within(box).getByText('package.json engines.')).toBeTruthy();
    // A relation to a repository that is not in the brain yet is not laid in, and says so.
    expect(
      within(box).getByText(
        /web is not in the brain yet, so this was left out\./,
      ),
    ).toBeTruthy();
    expect(
      within(box).getByText(/Nothing is saved until you save this repository/),
    ).toBeTruthy();

    await userEvent.click(c.getByRole('button', { name: 'Save changes' }));
    const [[, body]] = calls(fake, 'brain:project:save') as [
      string,
      ProjectSave,
    ][];
    expect(body.suggestions).toEqual({ at: AT, used: [API] });
    expect(body.repositories[0].facts).toMatchObject({
      needs: [{ tool: 'node', range: '>=22' }],
      callsRepository: ['wiki/shellie-repo-docs.md'],
      dependsOnRepository: [],
    });
    expect(body.repositories[0].summary).toBe('The shop API.');
  });

  it('gives a repository with no role the suggested one, and says one that was not read was not read', async () => {
    setup();
    const c = within(await card('web'));
    await waitFor(() =>
      expect(
        (c.getByRole('radio', { name: /^Reference/ }) as HTMLInputElement)
          .checked,
      ).toBe(true),
    );
    expect(
      c.getByText(/Not read: this repository is not on the computer/),
    ).toBeTruthy();
  });

  it('never replaces a line a page has: it offers it instead', async () => {
    setup({
      view: projectView({
        repositories: [{ ...api, summary: 'Our API.' }, docs, web],
      }),
    });
    const c = within(await card('api'));
    await waitFor(() =>
      expect(c.getByText('package.json engines.')).toBeTruthy(),
    );
    expect(
      (c.getByLabelText('What api is for') as HTMLInputElement).value,
    ).toBe('Our API.');
    await userEvent.click(c.getByRole('button', { name: 'Use this line' }));
    expect(
      (c.getByLabelText('What api is for') as HTMLInputElement).value,
    ).toBe('The shop API.');
  });

  it('Dismiss suggestions takes them out of the card and asks main to drop them', async () => {
    const fake = setup();
    const c = within(await card('api'));
    await waitFor(() => expect(c.getByLabelText('Tool 1')).toBeTruthy());
    await userEvent.click(
      c.getByRole('button', { name: 'Dismiss suggestions' }),
    );
    expect(calls(fake, 'brain:project:dismissSuggestions')).toEqual([
      ['b1', AT, [API]],
    ]);
    await waitFor(() => expect(c.queryByLabelText('Tool 1')).toBeNull());
    expect(c.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('Dismiss all drops every card’s suggestions', async () => {
    const fake = setup();
    await card('api');
    const pass = await screen.findByRole('region', {
      name: 'How these repositories relate',
    });
    expect(
      within(pass).getByText('Suggestions wait on 2 repositories.'),
    ).toBeTruthy();
    await userEvent.click(
      within(pass).getByRole('button', { name: 'Dismiss all' }),
    );
    // It asks once, in place: No keeps them.
    expect(within(pass).getByText('Dismiss all suggestions?')).toBeTruthy();
    await userEvent.click(within(pass).getByRole('button', { name: 'No' }));
    expect(calls(fake, 'brain:project:dismissSuggestions')).toEqual([]);
    await userEvent.click(
      within(pass).getByRole('button', { name: 'Dismiss all' }),
    );
    await userEvent.click(within(pass).getByRole('button', { name: 'Yes' }));
    expect(calls(fake, 'brain:project:dismissSuggestions')).toEqual([
      ['b1', AT, null],
    ]);
    await waitFor(() =>
      expect(
        screen.queryByRole('group', { name: 'Suggested for api' }),
      ).toBeNull(),
    );
  });
});

describe('Work out how these repositories relate', () => {
  it('says what it reads and that there is no figure yet, with what the cost is made of', async () => {
    const fake = setup({ status: { suggestions: null, lastPass: null } });
    const pass = await screen.findByRole('region', {
      name: 'How these repositories relate',
    });
    expect(
      within(pass).getByText(
        /README, manifest files and top-level folders, from the folders on this computer/,
      ),
    ).toBeTruthy();
    await waitFor(() =>
      expect(
        within(pass).getByText(/What a pass costs: No figure yet\./),
      ).toBeTruthy(),
    );
    await userEvent.hover(
      within(pass).getByRole('button', {
        name: 'Help: what the tokens and cost are made of',
      }),
    );
    expect(
      await screen.findByText(/priced with Shellie's rate table/),
    ).toBeTruthy();
    await userEvent.click(
      within(pass).getByRole('button', {
        name: 'Work out how these repositories relate',
      }),
    );
    expect(calls(fake, 'brain:project:relate')).toEqual([['b1', []]]);
  });

  it('sends the repositories left out on this computer with the request, so the pass skips them', async () => {
    localStorage.setItem(
      'shellie.brain.project.leftOut.b1',
      '["github.com/acme/scratch"]',
    );
    const fake = setup({ status: { suggestions: null, lastPass: null } });
    const pass = await screen.findByRole('region', {
      name: 'How these repositories relate',
    });
    await userEvent.click(
      within(pass).getByRole('button', {
        name: 'Work out how these repositories relate',
      }),
    );
    expect(calls(fake, 'brain:project:relate')).toEqual([
      ['b1', ['github.com/acme/scratch']],
    ]);
    localStorage.removeItem('shellie.brain.project.leftOut.b1');
  });

  it('says what the last pass cost when the ledger has a figure', async () => {
    setup({
      status: {
        suggestions: null,
        lastPass: { tokens: 120_000, costEur: 0.42 },
      },
    });
    expect(
      await screen.findByText(
        /The last one on this brain cost €0\.42 \(120k tokens\)\./,
      ),
    ).toBeTruthy();
  });

  it('shows a refusal in its own words, and waits while a pass is under way', async () => {
    setup({
      status: { suggestions: null, lastPass: null },
      handlers: {
        'brain:project:relate': () => {
          throw new Error(
            "Dries's Shellie keeps this brain and runs its agent passes; ask there.",
          );
        },
      },
    });
    const pass = await screen.findByRole('region', {
      name: 'How these repositories relate',
    });
    await userEvent.click(
      within(pass).getByRole('button', {
        name: 'Work out how these repositories relate',
      }),
    );
    expect(
      await within(pass).findByText(
        "Dries's Shellie keeps this brain and runs its agent passes; ask there.",
      ),
    ).toBeTruthy();
  });

  it('is disabled while a pass waits or runs', async () => {
    setup({
      status: { suggestions: null, lastPass: null },
      jobs: [{ kind: 'relate', status: 'paused' } as BrainJob],
    });
    const button = await screen.findByRole('button', {
      name: 'Work out how these repositories relate',
    });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Working it out/)).toBeTruthy();
  });
});
