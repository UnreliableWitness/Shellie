import { act, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import type { ProjectReport } from '../../shared/projectReport';
import { ProjectComputer } from '../components/brain/project/ProjectComputer';
import { useStore } from '../store';
import { installFakeApi, type FakeHandlers } from './fakeApi';

/** The Project view's "This computer" on its own, with main's report given and followed. */
export function setupSection(
  report: ProjectReport | null,
  handlers: FakeHandlers = {},
  fetches: Parameters<typeof ProjectComputer>[0]['fetches'] = {},
) {
  let current = report;
  const fake = installFakeApi({
    'project:report': () => current,
    ...handlers,
  });
  const go = vi.fn();
  useStore.setState({ go });
  const props = { connectionId: 'c1', brainId: 'b1', fetches };
  const view = render(<ProjectComputer {...props} />);
  const section = () => screen.findByRole('region', { name: 'This computer' });
  /** Main built the report again. */
  const rebuilt = async (next: ProjectReport | null) => {
    current = next;
    await act(async () => {
      fake.emit('project:reportChanged', {
        connectionId: 'c1',
        brainId: 'b1',
      });
      await Promise.resolve();
    });
  };
  const actions = () =>
    fake.tracked
      .filter((t) => t.type === 'event' && t.name === 'brain.screen.action')
      .map((t) => (t as { props?: Record<string, string> }).props);
  const calls = (channel: string) =>
    fake.calls.filter((c) => c.channel === channel).map((c) => c.args);
  return { fake, go, section, rebuilt, actions, calls, view, props };
}
