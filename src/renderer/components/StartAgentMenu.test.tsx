import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { installFakeApi } from '../test-helpers/fakeApi';
import { claudeUsed } from '../test-helpers/roomFixture';
import { StartAgentMenu } from './StartAgentMenu';

it('says what each agent has left, and starts the one that is picked', async () => {
  const found = { found: true, version: null, path: null };
  installFakeApi({
    'agents:room': () => claudeUsed,
    'agents:detect': () =>
      ({
        checkedAt: '',
        agents: {
          claude: found,
          codex: found,
          copilot: { ...found, found: false },
          opencode: { ...found, found: false },
        },
      }) as never,
  });
  const onPick = vi.fn();
  render(
    <StartAgentMenu
      label="Task 5"
      className="btn"
      disabled={false}
      onPick={onPick}
    >
      <button type="button">Start</button>
    </StartAgentMenu>,
  );
  fireEvent.click(screen.getByRole('button', { name: /Task 5/ }));
  expect(await screen.findByText('Today’s share is used')).toBeInTheDocument();
  expect(screen.getByRole('menuitem', { name: 'Codex CLI' })).toHaveTextContent(
    '€3.10 left today, will be used',
  );
  fireEvent.click(screen.getByRole('menuitem', { name: 'Claude Code' }));
  expect(onPick).toHaveBeenCalledWith('claude');
});
