import { fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useContributeCommands } from '../commands/registry';
import type { Connection } from '../../shared/types';
import type { Command } from '../commands/types';
import { useStore } from '../store';
import { useShortcuts } from './useShortcuts';

function Host({ commands = [] }: { commands?: Command[] }) {
  useShortcuts();
  useContributeCommands('test', commands);
  return null;
}
/** A key with the mod key of the test platform (not a Mac). Returns whether the default was prevented. */
const press = (code: string, shiftKey = false) =>
  !fireEvent.keyDown(window, { code, ctrlKey: true, shiftKey });

describe('useShortcuts', () => {
  beforeEach(() => {
    useStore.setState({
      paletteOpen: false,
      focus: false,
      tasks: [],
      connections: [],
      repos: [],
    });
  });

  it('opens the palette on Mod+Shift+P and closes it on the next', () => {
    render(<Host />);
    expect(press('KeyP', true)).toBe(true);
    expect(useStore.getState().paletteOpen).toBe(true);
    press('KeyP', true);
    expect(useStore.getState().paletteOpen).toBe(false);
  });

  it('runs the command whose shortcut it is, and takes the key', () => {
    const run = vi.fn();
    const docs: Command = {
      id: 'task.docs',
      title: 'Show docs',
      group: 'task',
      shortcut: { code: 'KeyD', shift: true },
      run,
    };
    render(<Host commands={[docs]} />);
    expect(press('KeyD', true)).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('leaves a key that is not for terminals to the terminal that has the focus', () => {
    const run = vi.fn();
    const ask: Command = {
      id: 'ask.focus',
      title: 'Ask',
      group: 'task',
      shortcut: { code: 'KeyL' },
      notInTerminal: true,
      run,
    };
    render(<Host commands={[ask]} />);
    const term = document.createElement('div');
    term.className = 'xterm';
    const input = document.createElement('textarea');
    term.append(input);
    document.body.append(term);
    input.focus();
    // Ctrl+L clears the shell: not taken.
    expect(press('KeyL')).toBe(false);
    expect(run).not.toHaveBeenCalled();
    input.blur();
    term.remove();
    expect(press('KeyL')).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does nothing for the mod key itself or a key held down', () => {
    const run = vi.fn();
    const docs: Command = {
      id: 'task.docs',
      title: 'Show docs',
      group: 'task',
      shortcut: { code: 'KeyD', shift: true },
      run,
    };
    render(<Host commands={[docs]} />);
    expect(
      fireEvent.keyDown(window, {
        key: 'Control',
        code: 'ControlLeft',
        ctrlKey: true,
      }),
    ).toBe(true);
    fireEvent.keyDown(window, {
      code: 'KeyD',
      ctrlKey: true,
      shiftKey: true,
      repeat: true,
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('leaves a key no command has alone', () => {
    render(<Host />);
    expect(press('KeyD', true)).toBe(false);
    expect(press('Digit1')).toBe(false);
  });

  it('toggles Focus on Mod+Shift+F', () => {
    render(<Host />);
    press('KeyF', true);
    expect(useStore.getState().focus).toBe(true);
  });

  it.each([
    ['KeyS', 'sprint'],
    ['KeyW', 'week'],
    ['KeyN', 'new-task'],
  ])('goes to a place on Mod+Shift+%s (%s)', (code, kind) => {
    useStore.setState({ screen: { kind: 'settings' } });
    render(<Host />);
    expect(press(code, true)).toBe(true);
    expect(useStore.getState().screen).toEqual({ kind });
    // Without Shift the key is the shell's: Ctrl+S, Ctrl+W.
    useStore.setState({ screen: { kind: 'settings' } });
    expect(press(code)).toBe(false);
    expect(useStore.getState().screen).toEqual({ kind: 'settings' });
  });

  it('goes to the project’s Home on Mod+Shift+H, and to My work without a project', () => {
    useStore.setState({
      screen: { kind: 'settings' },
      connections: [{ id: 'c1', project: 'Rome' } as Connection],
      connectionId: 'c1',
    });
    render(<Host />);
    press('KeyH', true);
    expect(useStore.getState().screen).toEqual({ kind: 'project' });
    useStore.setState({ connections: [], connectionId: null });
    press('KeyH', true);
    expect(useStore.getState().screen).toEqual({ kind: 'home' });
  });

  it("lets a task's command win from a place with the same key", () => {
    const run = vi.fn();
    const tab: Command = {
      id: 'task.something',
      title: 'Something of the task',
      group: 'task',
      shortcut: { code: 'KeyS', shift: true },
      run,
    };
    useStore.setState({ screen: { kind: 'task' } });
    render(<Host commands={[tab]} />);
    press('KeyS', true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(useStore.getState().screen).toEqual({ kind: 'task' });
  });

  it('runs no other shortcut while the palette is open', () => {
    const run = vi.fn();
    const one: Command = {
      id: 'task.terminal.1',
      title: 'Switch to terminal 1',
      group: 'task',
      shortcut: { code: 'Digit1' },
      run,
    };
    render(<Host commands={[one]} />);
    useStore.setState({ paletteOpen: true });
    press('Digit1');
    expect(run).not.toHaveBeenCalled();
  });
});
