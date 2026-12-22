import { act, render, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectFacts } from '../../../../shared/projectPages';
import type { ProjectSave, ProjectView } from '../../../../shared/projectView';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { projectView } from '../../../test-helpers/projectViewFixture';
import { projectForm } from '../../../test-helpers/projectScreen';
import { BrainProject } from './BrainProject';

const BOTS = [
  { id: 'ci-fixer', name: 'CI fixer' },
  { id: 'scope-guard', name: 'Scope guard' },
  { id: 'triage', name: 'Triage' },
];
const FACTS: ProjectFacts = {
  name: 'Shop',
  tracker: { kind: 'azure-devops', organization: 'acme', project: 'Shop' },
  signIns: ['Azure DevOps acme'],
  bots: ['scope-guard'],
};
const view = (facts: Partial<ProjectFacts> = {}): ProjectView =>
  projectView({
    project: {
      state: 'there',
      path: 'wiki/shellie-project.md',
      facts: { ...FACTS, ...facts },
      problems: [],
    },
    bots: BOTS,
  });

function setup(v: ProjectView = view(), handlers: FakeHandlers = {}) {
  const fake = installFakeApi({
    'brain:project:get': () => v,
    'brain:project:save': () => ({
      saved: ['wiki/shellie-project.md'],
      note: null,
    }),
    ...handlers,
  });
  render(
    <BrainProject
      brainId="b1"
      templatesVersion={20}
      onOpenPage={vi.fn()}
      onUpdateSkills={vi.fn()}
    />,
  );
  return { fake };
}
const saves = (fake: ReturnType<typeof installFakeApi>) =>
  fake.calls
    .filter((c) => c.channel === 'brain:project:save')
    .map((c) => (c.args as [string, ProjectSave])[1]);
const projectCard = async () => within(await projectForm());

describe('the project card: sign-ins and bots', () => {
  it('ticks bots by their names from the brain’s bots, and saves through the same three-way save', async () => {
    const { fake } = setup();
    const card = await projectCard();
    const triage = card.getByRole('checkbox', {
      name: 'Triage',
    }) as HTMLInputElement;
    expect(triage.checked).toBe(false);
    expect(
      (card.getByRole('checkbox', { name: 'Scope guard' }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(card.queryByText('scope-guard')).toBeNull();
    expect(card.queryByRole('button', { name: 'Save changes' })).toBeNull();
    await userEvent.click(triage);
    await userEvent.click(card.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    expect(saves(fake)[0]).toEqual({
      project: {
        facts: { ...FACTS, bots: ['scope-guard', 'triage'] },
        base: FACTS,
      },
      repositories: [],
    });
  });

  it('ticking a bot and unticking it leaves the list as it was and the card not edited', async () => {
    // Not in name order on the page: the card keeps the page's order.
    setup(view({ bots: ['triage', 'scope-guard'] }));
    const card = await projectCard();
    await userEvent.click(card.getByRole('checkbox', { name: 'CI fixer' }));
    expect(card.getByRole('button', { name: 'Save changes' })).toBeTruthy();
    await userEvent.click(card.getByRole('checkbox', { name: 'CI fixer' }));
    expect(card.queryByRole('button', { name: 'Save changes' })).toBeNull();
    await userEvent.click(card.getByRole('checkbox', { name: 'Triage' }));
    await userEvent.click(card.getByRole('checkbox', { name: 'Triage' }));
    expect(card.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('follows the bots change event: a bot made on the Bots screen shows without a reload', async () => {
    let bots = BOTS.slice(0, 2);
    const fake = installFakeApi({
      'brain:project:get': () => projectView({ ...view(), bots }),
    });
    render(
      <BrainProject
        brainId="b1"
        templatesVersion={20}
        onOpenPage={vi.fn()}
        onUpdateSkills={vi.fn()}
      />,
    );
    const card = await projectCard();
    expect(card.queryByRole('checkbox', { name: 'Triage' })).toBeNull();
    bots = BOTS;
    await act(async () => {
      fake.emit('bot:changed', {});
      await Promise.resolve();
    });
    expect(
      await (await projectCard()).findByRole('checkbox', { name: 'Triage' }),
    ).toBeTruthy();
  });

  it('says in one quiet line that the list switches nothing on or off', async () => {
    setup();
    const card = await projectCard();
    expect(
      card.getByText(
        /Taking a bot off this list does not switch it off anywhere/,
      ),
    ).toBeTruthy();
    expect(card.getByText(/not set up on any computer/)).toBeTruthy();
  });

  it('shows a bot the brain no longer has, and lets it be removed', async () => {
    const { fake } = setup(view({ bots: ['scope-guard', 'old-bot'] }));
    const card = await projectCard();
    expect(card.getByText(/old-bot/)).toBeTruthy();
    expect(card.getByText(/no longer in this brain/)).toBeTruthy();
    await userEvent.click(
      card.getByRole('button', { name: 'Remove bot old-bot' }),
    );
    expect(card.queryByText(/old-bot/)).toBeNull();
    await userEvent.click(card.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    expect(saves(fake)[0].project?.facts.bots).toEqual(['scope-guard']);
  });

  it('says so when the brain has no bots', async () => {
    setup(projectView({ bots: [], project: view({ bots: [] }).project }));
    const card = await projectCard();
    expect(card.getByText('This brain has no bots yet.')).toBeTruthy();
  });

  it('adds and removes a sign-in by its name, and Undo changes puts it back', async () => {
    const { fake } = setup();
    const card = await projectCard();
    const input = card.getByLabelText('A sign-in to add');
    await userEvent.type(input, '  npm registry ');
    await userEvent.click(card.getByRole('button', { name: 'Add' }));
    expect(card.getByText('npm registry')).toBeTruthy();
    expect((input as HTMLInputElement).value).toBe('');
    await userEvent.click(
      card.getByRole('button', { name: 'Remove sign-in Azure DevOps acme' }),
    );
    await userEvent.click(card.getByRole('button', { name: 'Undo changes' }));
    expect(card.getByText('Azure DevOps acme')).toBeTruthy();
    expect(card.queryByText('npm registry')).toBeNull();

    await userEvent.type(input, 'npm registry{Enter}');
    await userEvent.click(card.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    expect(saves(fake)[0].project?.facts.signIns).toEqual([
      'Azure DevOps acme',
      'npm registry',
    ]);
  });

  it('a page whose sign-in looks like a token loads; the name is never shown, and Remove takes it off', async () => {
    const token = 'ghp_' + 'b'.repeat(36);
    const { fake } = setup(
      view({ signIns: ['Azure DevOps acme', `npm ${token}`] }),
    );
    const card = await projectCard();
    expect(card.getByText('a name that looks like a token')).toBeTruthy();
    expect(document.body.textContent).not.toContain(token);
    await userEvent.click(
      card.getByRole('button', {
        name: 'Remove sign-in a name that looks like a token',
      }),
    );
    await userEvent.click(card.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    expect(saves(fake)[0].project?.facts.signIns).toEqual([
      'Azure DevOps acme',
    ]);
  });

  it('refuses a sign-in that looks like a token, or is listed already, in place', async () => {
    setup();
    const card = await projectCard();
    const input = card.getByLabelText('A sign-in to add');
    await userEvent.type(input, 'ghp_' + 'a'.repeat(36));
    expect(
      card.getByText("That looks like a token; write the sign-in's name only."),
    ).toBeTruthy();
    expect(
      (card.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await userEvent.clear(input);
    await userEvent.type(input, 'azure devops acme');
    expect(card.getByText('That sign-in is listed already.')).toBeTruthy();
    expect(
      (card.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('keeps the tracker read-only, saying it follows the brain’s project', async () => {
    setup();
    const card = await projectCard();
    expect(card.getByText('Azure DevOps: acme / Shop')).toBeTruthy();
    expect(
      card.getByText(/follows the project this brain belongs to/),
    ).toBeTruthy();
  });

  it('adds a proposed project with the bots and sign-ins chosen', async () => {
    const v = view();
    v.project.state = 'proposed';
    const { fake } = setup(v);
    const card = await projectCard();
    await userEvent.click(card.getByRole('checkbox', { name: 'Scope guard' }));
    await userEvent.click(
      card.getByRole('button', { name: 'Add to the brain' }),
    );
    await waitFor(() => expect(saves(fake)).toHaveLength(1));
    expect(saves(fake)[0].project).toEqual({
      facts: { ...FACTS, bots: [] },
      base: null,
    });
  });

  it('after a refusal, Load again lays the person’s adds and removes over a colleague’s', async () => {
    let n = 0;
    const { fake } = setup(view(), {
      'brain:project:get': () =>
        ++n > 1
          ? view({
              bots: ['scope-guard', 'ci-fixer'],
              tracker: {
                kind: 'azure-devops',
                organization: 'acme',
                project: 'Shop2',
              },
            })
          : view(),
      'brain:project:save': () => {
        if (n < 2)
          throw new Error(
            "The project's tracker changed while you were editing. Choose Load again to see it with your changes.",
          );
        return { saved: ['wiki/shellie-project.md'], note: null };
      },
    });
    const card = await projectCard();
    await userEvent.click(card.getByRole('checkbox', { name: 'Triage' }));
    await userEvent.click(card.getByRole('checkbox', { name: 'Scope guard' }));
    await userEvent.click(card.getByRole('button', { name: 'Save changes' }));
    expect((await card.findByRole('alert')).textContent).toBe(
      "The project's tracker changed while you were editing. Choose Load again to see it with your changes.",
    );
    await userEvent.click(card.getByRole('button', { name: 'Load again' }));
    await waitFor(() =>
      expect(card.getByText('Azure DevOps: acme / Shop2')).toBeTruthy(),
    );
    await userEvent.click(card.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saves(fake)).toHaveLength(2));
    const sent = saves(fake)[1].project!;
    expect(sent.base?.bots).toEqual(['scope-guard', 'ci-fixer']);
    expect(sent.facts.bots).toEqual(['ci-fixer', 'triage']);
    expect(sent.facts.tracker).toEqual(sent.base?.tracker);
  });

  it('counts the two edits without names', async () => {
    const { fake } = setup();
    const card = await projectCard();
    await userEvent.click(card.getByRole('checkbox', { name: 'Triage' }));
    await userEvent.click(card.getByRole('checkbox', { name: 'Triage' }));
    await userEvent.type(card.getByLabelText('A sign-in to add'), 'npm{Enter}');
    await userEvent.click(
      card.getByRole('button', { name: 'Remove sign-in npm' }),
    );
    const tracked = JSON.stringify(fake.tracked);
    expect(fake.tracked).toHaveLength(4);
    expect(tracked).toContain('"project-bot"');
    expect(tracked).toContain('"project-sign-in"');
    expect(tracked).toContain('"change":"add"');
    expect(tracked).toContain('"change":"remove"');
    expect(tracked).not.toMatch(/triage|Triage|npm/);
  });
});
