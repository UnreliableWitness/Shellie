import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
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
import { linesIn, partOf } from '../../../test-helpers/projectScreen';
import { BrainProject } from './BrainProject';
import { SuggestPass } from './SuggestPass';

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
const calls = (fake: ReturnType<typeof installFakeApi>, channel: string) =>
  fake.calls.filter((c) => c.channel === channel).map((c) => c.args);

describe('Shellie’s suggestions as questions', () => {
  const map = () =>
    screen.findByRole('region', { name: 'How the parts fit together' });
  const question = (part: HTMLElement, ask: string) =>
    within(part).getByRole('group', { name: ask });

  it('are never laid into a form: the part asks them with their reasons, and its card says how many', async () => {
    const fake = setup();
    const part = await partOf('api', { change: false });
    const p = within(part);
    await waitFor(() =>
      expect(
        p.getByRole('group', {
          name: 'Is this what api is for? The shop API.',
        }),
      ).toBeTruthy(),
    );
    expect(p.getByText(/The README’s first line\./)).toBeTruthy();
    expect(
      p.getByRole('group', {
        name: 'Is this right? api needs Node 22 or newer.',
      }),
    ).toBeTruthy();
    expect(
      p.getByRole('group', {
        name: 'Is this right? api gets its data from docs.',
      }),
    ).toBeTruthy();
    // A relation to a part that is not in the brain yet is not asked, and said so.
    expect(
      p.getByText(
        'web is not in the brain yet, so Shellie does not ask about it.',
      ),
    ).toBeTruthy();
    // No form opened by itself, nothing unsaved.
    expect(p.queryByRole('heading', { name: 'Change api' })).toBeNull();
    const card = within(await map()).getByRole('button', { name: 'api' });
    expect(card).toHaveAccessibleDescription(
      expect.stringContaining('3 questions'),
    );
    expect(card).not.toHaveAccessibleDescription(
      expect.stringContaining('Not saved'),
    );
    expect(calls(fake, 'brain:project:save')).toEqual([]);
  });

  it('Yes puts one in the form, unsaved, with the focus on the form; Save sends what was kept', async () => {
    const fake = setup();
    const part = await partOf('api', { change: false });
    await waitFor(() =>
      question(part, 'Is this right? api needs Node 22 or newer.'),
    );
    await userEvent.click(
      within(
        question(part, 'Is this right? api needs Node 22 or newer.'),
      ).getByRole('button', { name: 'Yes, add it' }),
    );
    const f = within(part);
    expect(document.activeElement).toBe(
      f.getByRole('heading', { name: 'Change api' }),
    );
    expect(
      (f.getByRole('combobox', { name: 'Program 1' }) as HTMLSelectElement)
        .value,
    ).toBe('node');
    // The other questions are asked in the form too; the answered one is gone.
    expect(
      f.queryByRole('group', {
        name: 'Is this right? api needs Node 22 or newer.',
      }),
    ).toBeNull();
    expect(
      f.getByRole('group', { name: 'Is this what api is for? The shop API.' }),
    ).toBeTruthy();
    await userEvent.click(
      within(
        question(part, 'Is this right? api gets its data from docs.'),
      ).getByRole('button', { name: 'Yes, add it' }),
    );
    expect(linesIn(part)).toEqual(['gets its data from docs']);
    expect(calls(fake, 'brain:project:save')).toEqual([]);
    const card = within(await map()).getByRole('button', { name: 'api' });
    expect(card).toHaveAccessibleDescription(
      expect.stringContaining('Not saved'),
    );

    // One question is still open: the save does not use the suggestions.
    await userEvent.click(f.getByRole('button', { name: 'Save' }));
    const [[, body]] = calls(fake, 'brain:project:save') as [
      string,
      ProjectSave,
    ][];
    expect(body.suggestions).toBeUndefined();
    expect(body.repositories[0].facts).toMatchObject({
      needs: [{ tool: 'node', range: '>=22' }],
      callsRepository: ['wiki/shellie-repo-docs.md'],
    });
    expect(body.repositories[0].summary).toBe('');
    const tracked = JSON.stringify(fake.tracked);
    expect(tracked).toContain('"project-question"');
    expect(tracked).toContain('"answer":"yes"');
    expect(tracked).toContain('"kind":"need"');
    expect(tracked).not.toMatch(/api|docs|node|shop/i);
  });

  it('a save with every question answered uses the suggestions', async () => {
    const fake = setup();
    const part = await partOf('api');
    await waitFor(() =>
      question(part, 'Is this what api is for? The shop API.'),
    );
    for (const ask of [
      'Is this what api is for? The shop API.',
      'Is this right? api needs Node 22 or newer.',
    ])
      await userEvent.click(
        within(question(part, ask)).getByRole('button', { name: /^Yes/ }),
      );
    await userEvent.click(
      within(
        question(part, 'Is this right? api gets its data from docs.'),
      ).getByRole('button', { name: 'No' }),
    );
    await userEvent.click(within(part).getByRole('button', { name: 'Save' }));
    const [[, body]] = calls(fake, 'brain:project:save') as [
      string,
      ProjectSave,
    ][];
    expect(body.suggestions).toEqual({ at: AT, used: [API] });
    expect(body.repositories[0].summary).toBe('The shop API.');
    expect(body.repositories[0].facts.callsRepository).toEqual([]);
    expect(calls(fake, 'brain:project:dismissSuggestions')).toEqual([]);
  });

  it('No holds when the view is read again, and all No leaves the part’s suggestions out of the file', async () => {
    const fake = setup();
    const part = await partOf('api', { change: false });
    await waitFor(() =>
      question(part, 'Is this what api is for? The shop API.'),
    );
    await userEvent.click(
      within(
        question(part, 'Is this what api is for? The shop API.'),
      ).getByRole('button', { name: 'No' }),
    );
    act(() => fake.emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() =>
      expect(calls(fake, 'brain:project:get').length).toBeGreaterThan(1),
    );
    expect(
      within(part).queryByRole('group', {
        name: 'Is this what api is for? The shop API.',
      }),
    ).toBeNull();
    expect(
      within(await map()).getByRole('button', { name: 'api' }),
    ).toHaveAccessibleDescription(expect.stringContaining('2 questions'));
    expect(calls(fake, 'brain:project:dismissSuggestions')).toEqual([]);
    for (const ask of [
      'Is this right? api needs Node 22 or newer.',
      'Is this right? api gets its data from docs.',
    ])
      await userEvent.click(
        within(question(part, ask)).getByRole('button', { name: 'No' }),
      );
    await waitFor(() =>
      expect(calls(fake, 'brain:project:dismissSuggestions')).toEqual([
        ['b1', AT, [API]],
      ]),
    );
    expect(JSON.stringify(fake.tracked)).toContain('"answer":"no"');
  });

  it('No holds for as long as the app runs: the screen closed and opened again does not ask it', async () => {
    setup();
    const part = await partOf('api', { change: false });
    await waitFor(() =>
      question(part, 'Is this what api is for? The shop API.'),
    );
    await userEvent.click(
      within(
        question(part, 'Is this what api is for? The shop API.'),
      ).getByRole('button', { name: 'No' }),
    );
    cleanup();
    setup();
    const again = await partOf('api', { change: false });
    await waitFor(() =>
      question(again, 'Is this right? api needs Node 22 or newer.'),
    );
    expect(
      within(again).queryByRole('group', {
        name: 'Is this what api is for? The shop API.',
      }),
    ).toBeNull();
  });

  it('a form opened by a Yes in the read stays open after Save, the focus in it', async () => {
    const fake = setup();
    const part = await partOf('api', { change: false });
    await waitFor(() =>
      question(part, 'Is this right? api needs Node 22 or newer.'),
    );
    await userEvent.click(
      within(
        question(part, 'Is this right? api needs Node 22 or newer.'),
      ).getByRole('button', { name: 'Yes, add it' }),
    );
    await userEvent.click(within(part).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls(fake, 'brain:project:save')).toHaveLength(1),
    );
    // The view is read again after the save: the edit goes, the form stays.
    await waitFor(() =>
      expect(calls(fake, 'brain:project:get').length).toBeGreaterThan(1),
    );
    await act(async () => {});
    expect(
      within(part).getByRole('heading', { name: 'Change api' }),
    ).toBeTruthy();
    expect(document.activeElement).not.toBe(document.body);
    expect(part.contains(document.activeElement)).toBe(true);
  });

  it('No to all leaves the part’s suggestions out of the file', async () => {
    const fake = setup();
    const part = await partOf('api', { change: false });
    await waitFor(() =>
      question(part, 'Is this what api is for? The shop API.'),
    );
    await userEvent.click(
      within(part).getByRole('button', { name: 'No to all' }),
    );
    await waitFor(() =>
      expect(calls(fake, 'brain:project:dismissSuggestions')).toEqual([
        ['b1', AT, [API]],
      ]),
    );
    await waitFor(() =>
      expect(
        within(part).queryByRole('group', { name: /^Is this/ }),
      ).toBeNull(),
    );
  });

  it('asks a found part its role, and says one that was not read was not read', async () => {
    setup();
    const part = await partOf('web');
    const q = await within(part).findByRole('group', {
      name: 'Is this right? We only look things up in web.',
    });
    expect(
      within(q).getByText(/Its README says it is read only\./),
    ).toBeTruthy();
    expect(
      within(part).getByText(
        'Shellie did not read this part: it was not on the computer that asked.',
      ),
    ).toBeTruthy();
    await userEvent.click(
      within(q).getByRole('button', { name: 'Yes, use it' }),
    );
    expect(
      (
        within(part).getByRole('radio', {
          name: /^We only look things up in it/,
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
  });

  it('never asks what a page says already', async () => {
    setup({
      view: projectView({
        repositories: [
          {
            ...api,
            summary: 'The shop API.',
            facts: repoFacts({
              needs: [{ tool: 'node', range: '>= 22' }],
              callsRepository: ['wiki/shellie-repo-docs.md'],
            }),
          },
          docs,
          web,
        ],
      }),
    });
    const part = await partOf('api', { change: false });
    await waitFor(() =>
      expect(
        within(part).getByText(
          'web is not in the brain yet, so Shellie does not ask about it.',
        ),
      ).toBeTruthy(),
    );
    expect(within(part).queryByRole('group', { name: /^Is this/ })).toBeNull();
  });

  it('Dismiss all drops every part’s suggestions', async () => {
    const fake = setup();
    const part = await partOf('api', { change: false });
    const pass = await screen.findByRole('region', {
      name: 'How the parts fit',
    });
    expect(
      within(pass).getByText('Shellie has a question about 2 parts:', {
        exact: false,
      }),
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
        within(part).queryByRole('group', { name: /^Is this/ }),
      ).toBeNull(),
    );
  });
});

describe('Work out how they fit', () => {
  it('says what it reads and that there is no figure yet, with what the cost is made of', async () => {
    const fake = setup({ status: { suggestions: null, lastPass: null } });
    const pass = await screen.findByRole('region', {
      name: 'How the parts fit',
    });
    // Folded, so the map comes up: one line opens it.
    expect(within(pass).queryByText(/README, manifest files/)).toBeNull();
    const fold = within(pass).getByRole('button', {
      name: 'What it reads and costs',
    });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(fold);
    expect(fold.getAttribute('aria-expanded')).toBe('true');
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
      screen.getByRole('button', { name: 'Work out how they fit' }),
    );
    expect(calls(fake, 'brain:project:relate')).toEqual([['b1', []]]);
  });

  it('sends the repositories left out on this computer with the request, so the pass skips them', async () => {
    localStorage.setItem(
      'shellie.brain.project.leftOut.b1',
      '["github.com/acme/scratch"]',
    );
    const fake = setup({ status: { suggestions: null, lastPass: null } });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Work out how they fit' }),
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
    await userEvent.click(
      await screen.findByRole('button', { name: 'What it reads and costs' }),
    );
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
      name: 'How the parts fit',
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Work out how they fit' }),
    );
    const refusal = await within(pass).findByText(
      "Dries's Shellie keeps this brain and runs its agent passes; ask there.",
    );
    // In the questions line, with its other words.
    expect(refusal).toHaveAttribute('role', 'alert');
    expect(refusal.closest('.brain-project-questions')!.textContent).toContain(
      'What it reads and costs',
    );
  });

  it('is disabled while a pass waits or runs', async () => {
    setup({
      status: { suggestions: null, lastPass: null },
      jobs: [{ kind: 'relate', status: 'paused' } as BrainJob],
    });
    const button = await screen.findByRole('button', {
      name: 'Work out how they fit',
    });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Working it out/)).toBeTruthy();
  });
});

describe('SuggestPass, the questions line', () => {
  const show = (
    waiting: { path: string; name: string }[],
    onPick = vi.fn(),
  ) => {
    render(
      <SuggestPass
        status={null}
        running={false}
        error={null}
        waiting={waiting}
        onPick={onPick}
        onDismissAll={vi.fn()}
      />,
    );
    return {
      onPick,
      pass: screen.getByRole('region', { name: 'How the parts fit' }),
    };
  };

  it('names the parts that wait as buttons that choose them, in one line with what it reads and Dismiss all', async () => {
    const { onPick, pass } = show([
      { path: 'wiki/a.md', name: 'A' },
      { path: 'wiki/b.md', name: 'B' },
    ]);
    const line = within(pass).getByText(
      'Shellie has a question about 2 parts:',
      {
        exact: false,
      },
    ).parentElement!;
    expect(line.textContent).toContain(
      'Shellie has a question about 2 parts: A and B.',
    );
    await userEvent.click(within(line).getByRole('button', { name: 'B' }));
    expect(onPick).toHaveBeenCalledWith('wiki/b.md');
    expect(
      within(line).getByRole('button', { name: 'What it reads and costs' }),
    ).toBeTruthy();
    // Dismiss all looks like the link beside it.
    expect(
      within(line).getByRole('button', { name: 'Dismiss all' }).className,
    ).toBe(
      within(line).getByRole('button', { name: 'What it reads and costs' })
        .className,
    );
    cleanup();
  });

  it('says one part by its name', () => {
    const { pass } = show([{ path: 'wiki/a.md', name: 'A' }]);
    expect(
      within(pass).getByText('Shellie has a question about', { exact: false })
        .textContent,
    ).toContain('Shellie has a question about A.');
    cleanup();
  });

  it('has no question line when nothing waits, and keeps what it reads and costs', () => {
    const { pass } = show([]);
    expect(within(pass).queryByText(/question about/)).toBeNull();
    expect(
      within(pass).queryByRole('button', { name: 'Dismiss all' }),
    ).toBeNull();
    expect(
      within(pass).getByRole('button', { name: 'What it reads and costs' }),
    ).toBeTruthy();
    cleanup();
  });
});
