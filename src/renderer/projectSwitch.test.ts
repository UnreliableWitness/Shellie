import { beforeEach, describe, expect, it } from 'vitest';
import type { Connection, TaskView } from '../shared/types';
import { activeConnection, type Screen, useStore } from './store';

const conn = (id: string) => ({ id, name: 'acme', project: id }) as Connection;
const task = (id: string, connectionId: string) =>
  ({ id, connectionId, repoId: null, status: 'active' }) as unknown as TaskView;
const s = () => useStore.getState();
const active = () => activeConnection(s())?.id;

describe('switching project', () => {
  beforeEach(() => {
    useStore.setState({
      ...useStore.getInitialState(),
      connections: [conn('rome'), conn('oslo')],
      connectionId: 'rome',
      tasks: [task('r1', 'rome'), task('r2', 'rome'), task('o1', 'oslo')],
    });
  });

  it('goes to the screen last seen in that project', () => {
    s().go({ kind: 'bots' });
    s().switchProject('oslo');
    s().go({ kind: 'week' });
    s().switchProject('rome');
    expect(s().screen).toEqual({ kind: 'bots' });
    s().switchProject('oslo');
    expect(s().screen).toEqual({ kind: 'week' });
  });

  it('goes back to the task that was open, not to one of the other project', () => {
    s().openTask('r1');
    s().openTask('r2');
    s().switchProject('oslo');
    expect(active()).toBe('oslo');
    s().openTask('o1');
    s().switchProject('rome');
    expect(s().screen).toEqual({ kind: 'task' });
    expect(s().selectedTaskId).toBe('r2');
    expect(active()).toBe('rome');
  });

  it('remembers the task when one of the other project is opened over it', () => {
    s().openTask('r1');
    s().openTask('o1');
    s().switchProject('rome');
    expect(s().selectedTaskId).toBe('r1');
    expect(active()).toBe('rome');
  });

  it('remembers it over My work, which is of no project', () => {
    s().openTask('r1');
    s().go({ kind: 'home' });
    s().switchProject('oslo');
    expect(s().screen).toEqual({ kind: 'project' });
    s().go({ kind: 'home' });
    s().switchProject('rome');
    expect(s().selectedTaskId).toBe('r1');
    expect(s().screen).toEqual({ kind: 'task' });
  });

  it('goes to Home when the task is gone', () => {
    s().openTask('r1');
    s().switchProject('oslo');
    s().setTasks([task('o1', 'oslo')]);
    s().switchProject('rome');
    expect(s().screen).toEqual({ kind: 'project' });
  });

  it('the first time: keeps a page that every project has, else goes to Home', () => {
    s().go({ kind: 'sprint' });
    s().switchProject('oslo');
    expect(s().screen).toEqual({ kind: 'sprint' });
    useStore.setState({ lastScreens: {}, connectionId: 'rome' });
    s().go({ kind: 'brain', brainId: 'b1' });
    s().switchProject('oslo');
    expect(s().screen).toEqual({ kind: 'project' });
  });

  it.each<[Screen, Screen]>([
    [
      { kind: 'brain', brainId: 'b1', focus: 'ask', share: true },
      { kind: 'brain', brainId: 'b1' },
    ],
    [{ kind: 'bots', panel: 'when' }, { kind: 'bots' }],
    [
      { kind: 'cost', tab: 'limits', at: 'x' },
      { kind: 'cost', tab: 'limits' },
    ],
    [{ kind: 'finish', taskId: 'r1' }, { kind: 'task' }],
  ])('brings back the page, not what was asked of it once: %o', (was, is) => {
    s().select('r1');
    s().go(was);
    s().switchProject('oslo');
    s().switchProject('rome');
    expect(s().screen).toEqual(is);
  });

  it('does not bring back a form: the page before it comes', () => {
    s().go({ kind: 'sprint' });
    s().go({ kind: 'new-task' });
    s().switchProject('oslo');
    expect(s().screen).toEqual({ kind: 'project' });
    s().switchProject('rome');
    expect(s().screen).toEqual({ kind: 'sprint' });
  });

  it('leaves the page alone when the project that is open is picked again', () => {
    const at: Screen = { kind: 'brain', brainId: 'b1', focus: 'ask' };
    s().go(at);
    s().switchProject('rome');
    expect(s().screen).toBe(at);
    s().go({ kind: 'home' });
    s().switchProject('rome');
    expect(s().screen).toEqual({ kind: 'brain', brainId: 'b1' });
  });
});
