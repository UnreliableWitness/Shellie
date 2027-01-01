import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  defaultDreaming,
  DREAMS_NOT_ON_CODEX,
  type DreamView,
} from '../../../shared/dreams';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { projectOf } from '../../test-helpers/project';
import { DreamingSection } from './DreamingSection';

const section = (id = 'p2') => (
  <DreamingSection connection={projectOf(id)} title="Dreaming" />
);

beforeEach(() => {
  useStore.setState({ screen: { kind: 'settings' }, previous: null });
});

const view = (over: Partial<DreamView['with'] & object> = {}): DreamView => ({
  settings: { ...defaultDreaming(), enabled: true },
  with: {
    brainId: 'b1',
    brainName: 'Portal',
    model: 'zai/glm-5.3',
    limit: { kind: 'tokens', perDay: 5_000_000 },
    ...over,
  },
  usage: { day: '2026-11-20', tokens: 0, eur: 0 },
  waiting: null,
  next: null,
  running: null,
  switchedOff: null,
  repos: [],
  brains: {},
  brainNotice: false,
  journal: [],
});

describe('DreamingSection', () => {
  it('shows the state, model and limit, and opens Dreams', async () => {
    const { calls } = installFakeApi({
      'dream:get': () => view(),
    });
    render(section());
    expect(await screen.findByText('Dreaming is on')).toBeInTheDocument();
    expect(
      screen.getByText(
        "Runs on the Portal brain's agent, model and daily limit: zai/glm-5.3, 5 000 000 tokens a day.",
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(2); // the row's gear and Open Dreams
    await userEvent.click(screen.getByRole('button', { name: 'Open Dreams' }));
    expect(useStore.getState().screen).toEqual({ kind: 'dreams' });
    // The picked project's dreams were read, and Dreams opens on that project.
    expect(calls.filter((c) => c.channel === 'dream:get')[0].args).toEqual([
      'p2',
    ]);
    expect(useStore.getState().connectionId).toBe('p2');
  });

  it('says that a brain on Codex dreams on its second model', async () => {
    installFakeApi({
      'dream:get': () => view({ model: 'claude-code:haiku', isSecond: true }),
    });
    render(section());
    expect(
      await screen.findByText(
        "Runs on the Portal brain's second model and daily limit: Claude Code · Haiku, 5 000 000 tokens a day.",
      ),
    ).toBeInTheDocument();
  });

  it('says that the dreams of a brain on Codex wait for a second model', async () => {
    installFakeApi({
      'dream:get': () => view({ model: null, held: 'codex' }),
    });
    render(section());
    expect(await screen.findByText(DREAMS_NOT_ON_CODEX)).toBeInTheDocument();
    expect(screen.queryByText(/no model chosen/)).toBeNull();
  });

  it('says dreaming is off, and that it needs a brain', async () => {
    installFakeApi();
    render(section());
    expect(await screen.findByText('Dreaming is off')).toBeInTheDocument();
    expect(screen.getByText(/dreams need one/)).toBeInTheDocument();
  });
});
