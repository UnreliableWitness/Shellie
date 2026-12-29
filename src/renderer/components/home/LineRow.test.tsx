import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { LineItem, LineStage, LineView } from '../../../shared/line';
import type { Connection } from '../../../shared/types';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { LineRow } from './LineRow';

const items = (stage: LineStage, n: number): LineItem[] =>
  Array.from({ length: n }, (_, i) => ({
    key: `${stage}${i}`,
    stage,
    number: null,
    title: 'Work',
    by: null,
    url: null,
    pull: null,
    taskId: null,
    runIds: [],
    at: '2026-12-20T00:00:00Z',
    took: null,
    steps: null,
  }));
const view = (over: Partial<LineView> = {}): LineView => ({
  stages: ['to-size', 'sized', 'building', 'review', 'merged'],
  items: [...items('to-size', 2), ...items('review', 1)],
  more: ['to-size'],
  problem: null,
  readAt: '2026-12-29T00:00:00Z',
  ...over,
});
const connection = (id: string, project: string) =>
  ({ id, project, provider: 'azure-devops' }) as Connection;
const row = () => screen.queryByRole('region', { name: /from item to merged/ });
const counts = () =>
  within(row()!)
    .getAllByRole('button', { name: /^\d/ })
    .map((b) => b.textContent);

beforeEach(() =>
  useStore.setState({
    connections: [connection('c1', 'Webshop'), connection('c2', 'Infra')],
    connectionId: 'c1',
    screen: { kind: 'home' },
  }),
);

describe('the line on Home', () => {
  it('counts what stands in each stage, and a press opens the Overview at that stage', async () => {
    const { calls, tracked } = installFakeApi({ 'line:get': () => view() });
    render(<LineRow ready />);
    await screen.findByRole('button', { name: '2+ to size' });
    expect(row()).toHaveAccessibleName('Webshop, from item to merged');
    expect(row()).not.toHaveTextContent('could be read');
    expect(counts()).toEqual([
      '2+ to size',
      '0 sized',
      '0 being built',
      '1 in review',
      '0 merged',
    ]);
    // What the tracker said a few minutes ago will do.
    expect(calls.find((c) => c.channel === 'line:get')?.args).toEqual(['c1']);
    await userEvent.click(screen.getByRole('button', { name: '1 in review' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'project',
      stage: 'review',
    });
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'home.clicked',
      props: { band: 'line' },
    });
  });

  it('has three stages without a Triage bot, and shows what could be read', async () => {
    installFakeApi({
      'line:get': () =>
        view({
          stages: ['building', 'review', 'merged'],
          items: items('merged', 3),
          more: [],
          problem: 'Pull requests could not be read.',
        }),
    });
    render(<LineRow ready />);
    await screen.findByRole('button', { name: '3 merged' });
    expect(counts()).toEqual(['0 being built', '0 in review', '3 merged']);
    // A zero may be what could not be read.
    expect(row()).toHaveTextContent('Not everything could be read');
  });

  it('keeps its place while it is read, and goes when there is nothing on it', async () => {
    let answer: (v: LineView) => void = () => undefined;
    installFakeApi({
      'line:get': () => new Promise<LineView>((r) => (answer = r)),
    });
    render(<LineRow ready />);
    expect(row()).toHaveTextContent('Loading');
    await act(async () => answer(view({ items: [] })));
    expect(row()).toBeNull();
  });

  it('is not there when nothing could be read', async () => {
    installFakeApi({
      'line:get': () => {
        throw new Error('no');
      },
    });
    render(<LineRow ready />);
    await waitFor(() => expect(row()).toBeNull());
  });

  it('waits for the rest of Home before it asks', async () => {
    const { calls } = installFakeApi({ 'line:get': () => view() });
    const asked = () => calls.filter((c) => c.channel === 'line:get').length;
    const { rerender } = render(<LineRow ready={false} />);
    await act(async () => {});
    expect(asked()).toBe(0);
    expect(row()).not.toBeNull();
    rerender(<LineRow ready />);
    await screen.findByRole('button', { name: '1 in review' });
    expect(asked()).toBe(1);
  });

  it('never shows the line of one project under the name of another', async () => {
    const answers: Record<string, (v: LineView) => void> = {};
    installFakeApi({
      'line:get': (id: string) =>
        new Promise<LineView>((r) => (answers[id] = r)),
    });
    render(<LineRow ready />);
    act(() => useStore.setState({ connectionId: 'c2' }));
    await act(async () => answers.c1(view()));
    expect(row()).toHaveAccessibleName('Infra, from item to merged');
    expect(row()).toHaveTextContent('Loading');
    await act(async () => answers.c2(view({ items: items('merged', 4) })));
    expect(counts()).toContain('4 merged');
  });

  it('asks nothing without a project', async () => {
    useStore.setState({ connections: [], connectionId: null });
    const { calls } = installFakeApi({ 'line:get': () => view() });
    render(<LineRow ready />);
    await act(async () => {});
    expect(row()).toBeNull();
    expect(calls.some((c) => c.channel === 'line:get')).toBe(false);
  });
});
