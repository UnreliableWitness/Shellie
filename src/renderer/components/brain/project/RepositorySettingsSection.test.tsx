import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { RepositorySettings } from '../../../../shared/commandsReview';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { RepositorySettingsSection } from './RepositorySettingsSection';

function setup(settings: RepositorySettings | null, over: FakeHandlers = {}) {
  let current = settings;
  const fake = installFakeApi({
    'project:settings': () => current,
    ...over,
  });
  render(
    <RepositorySettingsSection
      connectionId="c1"
      brainId="b1"
      repoId="r1"
      name="api"
    />,
  );
  return {
    calls: (c: string) =>
      fake.calls.filter((x) => x.channel === c).map((x) => x.args),
    section: () => screen.findByRole('region', { name: 'Settings of api' }),
    now: (s: RepositorySettings) => (current = s),
    changed: () =>
      act(async () => {
        fake.emit('brain:changed', { brainId: 'b1' });
        await Promise.resolve();
      }),
  };
}

const FILE = {
  setupCommands: ['npm ci', 'line one\nline two'],
  runCommands: { dev: 'npm run dev' },
};
const inFile: RepositorySettings = {
  page: null,
  file: { state: 'found', settings: FILE },
  differs: [],
};
const moved: RepositorySettings = {
  page: FILE,
  file: { state: 'found', settings: FILE },
  differs: [],
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const GONE =
  'Shellie no longer reads .shellie.yml in api. You can delete it in a pull request.';

describe('a repository’s settings: the move', () => {
  it('shows the fields it would write and the ones it would not, and moves exactly those', async () => {
    const t = setup(inFile, {
      'project:moveSettings': () => {
        t.now(moved);
        return { ok: true };
      },
    });
    await t.section();
    await userEvent.click(button('Move .shellie.yml into the project'));
    const preview = screen.getByRole('group', {
      name: 'Move .shellie.yml of api',
    });
    expect(within(preview).getByText('Setup commands')).toBeTruthy();
    expect(within(preview).getByText('npm run dev')).toBeTruthy();
    expect(preview).toHaveTextContent('line one↵ line two');
    expect(preview).toHaveTextContent(
      'Not in the file, so not written: base branch, branch name, copy files, copy agent config, agent packages, review collapse.',
    );
    expect(preview).toHaveTextContent(
      'This also accepts these commands on this computer.',
    );
    expect(t.calls('project:moveSettings')).toEqual([]);
    await userEvent.click(button('Move into the project'));
    expect(t.calls('project:moveSettings')).toEqual([['c1', 'r1', FILE]]);
    expect(await screen.findByText(GONE)).toBeTruthy();
    expect(
      screen.queryByRole('button', {
        name: 'Move .shellie.yml into the project',
      }),
    ).toBeNull();
  });

  it('after a refusal, moves only what Look again shows', async () => {
    const other = { setupCommands: ['make'] };
    const t = setup(inFile, {
      'project:moveSettings': () => ({
        ok: false,
        reason: "api's .shellie.yml changed. Look again.",
      }),
    });
    await t.section();
    await userEvent.click(button('Move .shellie.yml into the project'));
    t.now({ ...inFile, file: { state: 'found', settings: other } });
    await userEvent.click(button('Move into the project'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Look again.');
    expect(
      screen.queryByRole('button', { name: 'Move into the project' }),
    ).toBeNull();
    await userEvent.click(button('Look again'));
    expect(await screen.findByText('make')).toBeTruthy();
    await userEvent.click(button('Move into the project'));
    expect(t.calls('project:moveSettings')[1]).toEqual(['c1', 'r1', other]);
  });

  it('names the error of a file that does not parse and offers no move', async () => {
    const t = setup({
      page: null,
      file: { state: 'broken', error: '/x/.shellie.yml: not valid YAML: bad' },
      differs: [],
    });
    expect(await t.section()).toHaveTextContent('not valid YAML: bad');
    expect(screen.queryByRole('button', { name: /Move/ })).toBeNull();
  });

  it('shows nothing without a page to keep them on', async () => {
    const t = setup(null);
    await waitFor(() => expect(t.calls('project:settings')).toHaveLength(1));
    expect(screen.queryByRole('region')).toBeNull();
  });
});

describe('a repository’s settings: after the move', () => {
  it('says the file can be deleted, and only while it is there', async () => {
    const t = setup(moved);
    await t.section();
    expect(screen.getByText(GONE)).toBeTruthy();
    expect(screen.queryByText(/differs from the project/)).toBeNull();
    t.now({ ...moved, file: { state: 'none' } });
    await t.changed();
    await waitFor(() => expect(screen.queryByText(GONE)).toBeNull());
  });

  it('shows the difference, whole, on two sides', async () => {
    const t = setup({
      page: FILE,
      file: { state: 'found', settings: { setupCommands: ['npm install'] } },
      differs: ['setupCommands', 'runCommands'],
    });
    await t.section();
    expect(
      screen.getByText(
        'The repository’s .shellie.yml differs from the project',
      ),
    ).toBeTruthy();
    await userEvent.click(button('Show the difference'));
    const field = screen.getByRole('region', { name: 'Setup commands' });
    expect(
      within(field).getByRole('group', { name: 'In .shellie.yml' }),
    ).toHaveTextContent('npm install');
    expect(
      within(field).getByRole('group', { name: 'In the project' }),
    ).toHaveTextContent('npm ci');
    // Nothing is applied by itself.
    expect(t.calls('project:saveSettings')).toEqual([]);
  });
});

describe('a repository’s settings: the edit', () => {
  it('saves what the person changed against what the card showed', async () => {
    const t = setup(moved);
    await t.section();
    await userEvent.click(button('Edit settings'));
    expect(button('Save settings')).toBeDisabled();
    const first = screen.getByLabelText('Setup commands 1');
    await userEvent.clear(first);
    await userEvent.type(first, 'npm install');
    await userEvent.click(screen.getByLabelText('Base branch'));
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Base branch' }),
      'develop',
    );
    expect(
      screen.getByText(/Saving also accepts the commands above/),
    ).toBeTruthy();
    await userEvent.click(button('Save settings'));
    expect(t.calls('project:saveSettings')).toEqual([
      [
        'c1',
        'r1',
        FILE,
        {
          baseBranch: 'develop',
          setupCommands: ['npm install', 'line one\nline two'],
          runCommands: { dev: 'npm run dev' },
        },
      ],
    ]);
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Save settings' }),
      ).toBeNull(),
    );
  });

  it('keeps the edit when a colleague changed the page, and Load again lays it over', async () => {
    let refuse = true;
    const t = setup(moved, {
      'project:saveSettings': () =>
        refuse
          ? {
              ok: false,
              reason:
                "api's setup commands changed while you were editing. Load it again.",
            }
          : { ok: true },
    });
    await t.section();
    await userEvent.click(button('Edit settings'));
    const dev = screen.getByLabelText('Run command 1');
    await userEvent.clear(dev);
    await userEvent.type(dev, 'mine');
    const theirs = { ...FILE, setupCommands: ['theirs'] };
    t.now({ ...moved, page: theirs });
    await userEvent.click(button('Save settings'));
    expect(await screen.findByRole('alert')).toHaveTextContent('changed while');
    refuse = false;
    await userEvent.click(button('Load again'));
    await waitFor(() =>
      expect(screen.getByLabelText('Setup commands 1')).toHaveValue('theirs'),
    );
    await userEvent.click(button('Save settings'));
    expect(t.calls('project:saveSettings')[1]).toEqual([
      'c1',
      'r1',
      theirs,
      { ...theirs, runCommands: { dev: 'mine' } },
    ]);
  });

  it('shows a character that cannot be seen under the command being edited', async () => {
    const s = { setupCommands: ['npm\u202E ci'] };
    const t = setup({ page: s, file: { state: 'none' }, differs: [] });
    expect(await t.section()).toHaveTextContent('npm<U+202E> ci');
    await userEvent.click(button('Edit settings'));
    expect(screen.getByText('<U+202E>')).toBeTruthy();
  });

  it('settings can be added to a repository with no file', async () => {
    const t = setup({ page: null, file: { state: 'none' }, differs: [] });
    await t.section();
    await userEvent.click(button('Add settings'));
    await userEvent.click(screen.getByLabelText('Setup commands'));
    await userEvent.type(screen.getByLabelText('Setup commands 1'), 'make');
    await userEvent.click(button('Save settings'));
    expect(t.calls('project:saveSettings')).toEqual([
      ['c1', 'r1', null, { setupCommands: ['make'] }],
    ]);
  });
});
