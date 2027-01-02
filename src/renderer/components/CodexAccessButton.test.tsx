import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type Repo, TaskSchema, type TaskView } from '../../shared/types';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { CodexAccessButton } from './CodexAccessButton';

const TAB = { id: 'x1', kind: 'codex' as const, label: 'Codex' };
const task = (over: Partial<TaskView> = {}): TaskView => ({
  ...TaskSchema.parse({
    id: 't1',
    repoId: 'r1',
    name: 'Refund',
    workItem: null,
    slug: 'refund',
    branch: 'refund',
    worktreePath: '/w/refund',
    baseRef: 'origin/main',
    status: 'ready',
    setup: {
      copy: true,
      commands: [],
      startClaude: false,
      openShell: false,
      openCopilot: false,
      summary: null,
    },
    terminals: [TAB],
    createdAt: '2027-01-02T09:00:00Z',
    finishedAt: null,
  }),
  worktreeMissing: false,
  ...over,
});
const repo = (codex?: string) =>
  ({
    id: 'r1',
    name: 'webshop',
    path: '/r/webshop',
    ...(codex && { agentCommands: { codex } }),
  }) as Repo;

const setCodexAccess = vi.fn(() => task());
const show = (t = task()) =>
  render(<CodexAccessButton task={t} tab={t.terminals[0]!} />);
const button = () => screen.getByRole('button', { name: /^Codex:/ });

beforeEach(() => {
  setCodexAccess.mockClear();
  installFakeApi({ 'tasks:setCodexAccess': setCodexAccess });
  useStore.setState({ repos: [repo()], working: [], attention: {} });
});

describe('CodexAccessButton', () => {
  it('shows the access, and sends another choice', async () => {
    show();
    expect(button()).toHaveTextContent('Codex: Normal');
    expect(button()).not.toHaveClass('is-full');
    await userEvent.click(button());
    expect(
      screen.getByRole('menuitemradio', { name: /^Normal/ }),
    ).toBeChecked();
    expect(screen.getByText(/can read secret files/)).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('menuitemradio', { name: /Network/ }),
    );
    expect(setCodexAccess.mock.calls).toEqual([['t1', 'network']]);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button()).toHaveFocus();
  });

  it('is marked while access is full, and sends nothing for the same choice', async () => {
    show(task({ codexAccess: 'full' }));
    expect(button()).toHaveClass('is-full');
    expect(button()).toHaveTextContent('Codex: Full access');
    await userEvent.click(button());
    await userEvent.click(screen.getByRole('menuitemradio', { name: /^Full/ }));
    expect(setCodexAccess).not.toHaveBeenCalled();
  });

  it.each([
    ['is busy', { working: ['x1'] }],
    [
      'waits for an answer',
      { attention: { x1: { reason: 'blocked' as const, since: 1 } } },
    ],
  ])('asks first while Codex %s', async (_, state) => {
    useStore.setState(state);
    show();
    await userEvent.click(button());
    await userEvent.click(screen.getByRole('menuitemradio', { name: /^Full/ }));
    expect(setCodexAccess).not.toHaveBeenCalled();
    expect(screen.getByRole('menuitem', { name: 'Not now' })).toHaveFocus();
    await userEvent.click(
      screen.getByRole('menuitem', {
        name: 'Stop it and change to Full access',
      }),
    );
    expect(setCodexAccess.mock.calls).toEqual([['t1', 'full']]);
  });

  it('says so when the repository’s own command decides, and leads to it', async () => {
    useStore.setState({ repos: [repo('codex --sandbox danger-full-access')] });
    show();
    expect(button()).toHaveClass('is-full');
    await userEvent.click(button());
    expect(screen.queryByRole('menuitemradio')).toBeNull();
    await userEvent.click(
      screen.getByRole('menuitem', { name: 'Change the command' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      section: 'repo-agents-commands',
      repoId: 'r1',
    });
  });

  it('does not call another level of the own command full', () => {
    useStore.setState({ repos: [repo('codex --sandbox read-only')] });
    show(task({ codexAccess: 'full' }));
    expect(button()).toHaveTextContent('Codex: your own command');
    expect(button()).not.toHaveClass('is-full');
  });

  it('still says full for a Codex that started before the command was removed, and can end that', async () => {
    show(task({ terminals: [{ ...TAB, codexRuns: 'full' }] }));
    expect(button()).toHaveTextContent('Codex: Full access');
    expect(button()).toHaveClass('is-full');
    await userEvent.click(button());
    await userEvent.click(
      screen.getByRole('menuitemradio', { name: /^Normal/ }),
    );
    expect(setCodexAccess.mock.calls).toEqual([['t1', 'normal']]);
  });
});
