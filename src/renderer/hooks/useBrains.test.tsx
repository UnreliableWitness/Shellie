import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { brainJobKey, NO_PROGRESS } from '../../shared/askProgress';
import type { BrainView } from '../../shared/brain';
import { useStore } from '../store';
import { brainJob, brainView } from '../test-helpers/brainFixture';
import { installFakeApi } from '../test-helpers/fakeApi';
import { useActiveBrainsLoaded, useBrainState, useBrains } from './useBrains';

function Names({ name }: { name: string }) {
  const brains = useBrains();
  return <span data-testid={name}>{brains.map((b) => b.name).join(',')}</span>;
}

function Active() {
  const { brains, loaded } = useActiveBrainsLoaded();
  return (
    <span data-testid="active">
      {loaded ? brains.map((b) => b.name).join(',') : 'loading'}
    </span>
  );
}

const brain = (name: string, archived = false) =>
  ({ id: name, name, archived }) as unknown as BrainView;

const listCalls = (calls: { channel: string }[]) =>
  calls.filter((c) => c.channel === 'brain:list').length;

describe('useBrains', () => {
  it('makes one brain:list for consumers that mount together, and one per change', async () => {
    let brains = [brain('a'), brain('old', true)];
    const { calls, emit } = installFakeApi({ 'brain:list': () => brains });
    render(
      <>
        <Names name="x" />
        <Names name="y" />
        <Active />
      </>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('active')).toHaveTextContent('a'),
    );
    expect(screen.getByTestId('x')).toHaveTextContent('a,old');
    expect(screen.getByTestId('y')).toHaveTextContent('a,old');
    expect(listCalls(calls)).toBe(1);
    brains = [brain('a'), brain('b')];
    emit('brain:changed', { brainId: 'b' } as never);
    emit('brain:changed', { brainId: 'a' } as never);
    await waitFor(() =>
      expect(screen.getByTestId('x')).toHaveTextContent('a,b'),
    );
    expect(screen.getByTestId('active')).toHaveTextContent('a,b');
    expect(listCalls(calls)).toBe(2);
  });

  it('counts a failed first answer as loaded', async () => {
    installFakeApi({
      'brain:list': () => Promise.reject(new Error('no')),
    });
    render(<Active />);
    await waitFor(() =>
      expect(screen.getByTestId('active')).not.toHaveTextContent('loading'),
    );
  });
});

function One() {
  const { brain } = useBrainState('b1');
  return <span data-testid="one">{brain?.name ?? 'none'}</span>;
}

describe('useBrainState', () => {
  it("forgets the steps of the brain's jobs that ended", async () => {
    useStore.setState({ askProgress: {} });
    useStore.getState().setAskProgress(brainJobKey('done'), NO_PROGRESS);
    useStore.getState().setAskProgress(brainJobKey('run'), NO_PROGRESS);
    const b1 = brainView({
      jobs: [
        brainJob({ id: 'done', status: 'done' }),
        brainJob({ id: 'run', status: 'running' }),
      ],
    });
    installFakeApi({ 'brain:list': () => [b1], 'brain:get': () => b1 });
    render(<One />);
    await waitFor(() =>
      expect(Object.keys(useStore.getState().askProgress)).toEqual([
        brainJobKey('run'),
      ]),
    );
  });
});
