import { expect, it } from 'vitest';
import type { AgentId } from '../../../shared/agents';
import type { SetupState, SetupStep } from '../../../shared/setup';
import { onlyAgent } from '../../../shared/terminals';
import { defaultSettings } from '../../../shared/usage';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { firstAgentAdded } from './firstAgentAdded';

const ENDED = {
  running: false,
  step: 1,
  total: 1,
  checkId: 'codex' as const,
  outcome: 'ok' as const,
  commandLine: null,
};

async function added(
  here: Partial<Record<AgentId, SetupState>>,
  first: AgentId | undefined,
  step: Partial<SetupStep> = {},
) {
  let settings = {
    ...defaultSettings(),
    defaultTerminals: onlyAgent(first, true),
  };
  installFakeApi({
    'settings:get': () => settings,
    'settings:save': (s) => (settings = s),
    'setup:cached': () => ({
      checkedAt: '',
      checks: Object.entries(here).map(([id, state]) => ({
        id: id as AgentId,
        state,
        detail: null,
        needed: false,
      })),
    }),
    'setup:fixStatus': () => ({
      ...ENDED,
      steps: [{ checkId: 'codex', wayId: 'login', ...step }],
    }),
  });
  await firstAgentAdded(ENDED);
  return settings.defaultTerminals;
}

it('the first agent on a computer goes first', async () => {
  for (const first of [undefined, 'claude'] as const)
    expect(await added({ claude: 'missing', codex: 'ok' }, first)).toEqual(
      onlyAgent('codex', true),
    );
});

it('leaves it to the person when there is another, or when they sign in again', async () => {
  const none = onlyAgent(undefined, true);
  expect(await added({ claude: 'ok', codex: 'ok' }, undefined)).toEqual(none);
  expect(await added({ codex: 'ok' }, undefined, { again: true })).toEqual(
    none,
  );
  expect(await added({ claude: 'signed-out', codex: 'ok' }, 'claude')).toEqual(
    onlyAgent('claude', true),
  );
});
