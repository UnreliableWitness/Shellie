import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { RepositorySettings } from '../../../../shared/commandsReview';
import { useStore } from '../../../store';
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
  here: [],
};
const moved: RepositorySettings = {
  page: FILE,
  file: { state: 'found', settings: FILE },
  differs: [],
  here: [],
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
      here: [],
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
      here: [],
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
      screen.getByText(
        /Saving also accepts the commands you changed here on this computer/,
      ),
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
    await userEvent.click(button('Load their version, keep my changes'));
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
    const t = setup({
      page: s,
      file: { state: 'none' },
      differs: [],
      here: [],
    });
    expect(await t.section()).toHaveTextContent('npm<U+202E> ci');
    await userEvent.click(button('Edit settings'));
    expect(screen.getByText('<U+202E>')).toBeTruthy();
  });

  it('an edit that changes no command says nothing of accepting', async () => {
    const t = setup(moved);
    await t.section();
    await userEvent.click(button('Edit settings'));
    await userEvent.click(screen.getByLabelText('Base branch'));
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Base branch' }),
      'develop',
    );
    expect(button('Save settings')).toBeEnabled();
    expect(screen.queryByText(/Saving also accepts/)).toBeNull();
  });

  it('blank entries on the page are no change of the person', async () => {
    const page = {
      copyFiles: ['', '.env'],
      setupCommands: ['', 'npm ci'],
      runCommands: { dev: 'npm run dev' },
      agentPackages: ['claude', ''],
    };
    const t = setup(
      { page, file: { state: 'none' }, differs: [], here: [] },
      { 'project:saveSettings': () => ({ ok: true }) },
    );
    await t.section();
    await userEvent.click(button('Edit settings'));
    expect(button('Save settings')).toBeDisabled();
    expect(screen.queryByText(/Saving also accepts/)).toBeNull();
    await userEvent.click(screen.getByLabelText('Base branch'));
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Base branch' }),
      'develop',
    );
    expect(screen.queryByText(/Saving also accepts/)).toBeNull();
    await userEvent.click(button('Save settings'));
    expect(t.calls('project:saveSettings')).toEqual([
      ['c1', 'r1', page, { ...page, baseBranch: 'develop' }],
    ]);
  });

  it('shows a character that cannot be seen in a run’s name', async () => {
    const t = setup({
      page: { runCommands: { 'dev\u200B': 'x' } },
      file: { state: 'none' },
      differs: [],
      here: [],
    });
    await t.section();
    await userEvent.click(button('Edit settings'));
    expect(screen.getByText('<U+200B>')).toBeTruthy();
  });

  it('settings can be added beside a file that sets nothing', async () => {
    const t = setup({
      page: null,
      file: { state: 'found', settings: {} },
      differs: [],
      here: [],
    });
    await t.section();
    expect(button('Add settings')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Move/ })).toBeNull();
  });

  it('Load again that cannot read the page says so and keeps the edit', async () => {
    let gone = false;
    setup(moved, {
      'project:settings': () => (gone ? null : moved),
      'project:saveSettings': () => {
        gone = true;
        return {
          ok: false,
          reason: "api's setup commands changed while you were editing.",
        };
      },
    });
    await screen.findByRole('region', { name: 'Settings of api' });
    await userEvent.click(button('Edit settings'));
    await userEvent.type(screen.getByLabelText('Run command 1'), ' --x');
    await userEvent.click(button('Save settings'));
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Load their version, keep my changes',
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "api's page in the project could not be read.",
    );
    expect(screen.getByLabelText('Run command 1')).toHaveValue(
      'npm run dev --x',
    );
    expect(button('Load their version, keep my changes')).toBeTruthy();
  });

  it('a first read that fails says so, with a way to try again', async () => {
    let fail = true;
    setup(moved, {
      'project:settings': () => {
        if (fail) throw new Error('busy');
        return moved;
      },
    });
    expect(
      await screen.findByText(/The settings of api could not be read/),
    ).toBeTruthy();
    fail = false;
    await userEvent.click(button(/again/i));
    expect(await screen.findByText(GONE)).toBeTruthy();
  });

  it('settings can be added to a repository with no file', async () => {
    const t = setup({
      page: null,
      file: { state: 'none' },
      differs: [],
      here: [],
    });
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

describe('a repository’s settings: how often they are read', () => {
  it('reads once for a burst, not for another brain, and while hidden only when shown again', async () => {
    const fake = installFakeApi({ 'project:settings': () => moved });
    const props = {
      connectionId: 'c1',
      brainId: 'b1',
      repoId: 'r1',
      name: 'api',
    };
    const reads = (c: string) =>
      fake.calls.filter((x) => x.channel === c).length;
    const { rerender } = render(<RepositorySettingsSection {...props} />);
    await screen.findByText(GONE);
    const settle = () =>
      act(async () => {
        await new Promise((r) => setTimeout(r, 300));
      });
    await settle();
    const first = [reads('project:settings'), reads('project:commands')];
    const heard = (brainId: string) =>
      act(() => fake.emit('brain:changed', { brainId }));
    heard('other');
    await settle();
    expect([reads('project:settings'), reads('project:commands')]).toEqual(
      first,
    );
    for (let i = 0; i < 5; i++) heard('b1');
    await settle();
    const second = first.map((n) => n + 1);
    expect([reads('project:settings'), reads('project:commands')]).toEqual(
      second,
    );
    rerender(<RepositorySettingsSection {...props} hidden />);
    heard('b1');
    await settle();
    expect([reads('project:settings'), reads('project:commands')]).toEqual(
      second,
    );
    rerender(<RepositorySettingsSection {...props} />);
    await settle();
    expect([reads('project:settings'), reads('project:commands')]).toEqual(
      second.map((n) => n + 1),
    );
  });

  it('names what this computer changed for itself, with the way to it', async () => {
    const go = vi.fn();
    useStore.setState({ go });
    const t = setup({ ...moved, here: ['baseBranch', 'setupCommands'] });
    expect(await t.section()).toHaveTextContent(
      'This computer has its own base branch, setup commands.',
    );
    await userEvent.click(button('Open this computer’s settings'));
    expect(go).toHaveBeenCalledWith({
      kind: 'settings',
      scope: 'repo',
      repoId: 'r1',
    });
  });
});
