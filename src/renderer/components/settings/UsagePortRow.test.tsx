import { render, screen } from '@testing-library/react';
import { defaultDreamingAll } from '../../../shared/dreams';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { UsagePortRow } from './UsagePortRow';

const settings = {
  version: 1 as const,
  receiverPort: 4319,
  idleMinutes: 5,
  workHours: { start: '09:00', end: '17:00', days: [1, 2, 3, 4, 5] },
  showSplash: true,
  notifyOnDone: true,
  readingNudges: true,
  teamsSharing: false,
  shareTasks: false,
  theme: 'system' as const,
  look: 'calm' as const,
  claudeBudget: {
    monthlyEur: null,
    monthStartDay: 1,
    alerts: { at80: true, forecastOver: true, at100: true },
  },
  copilotBudget: {
    monthlyEur: null,
    monthStartDay: 1,
    alerts: { at80: true, forecastOver: true, at100: true },
  },
  openaiBudget: {
    monthlyEur: null,
    monthStartDay: 1,
    alerts: { at80: true, forecastOver: true, at100: true },
  },
  otherBudget: {
    monthlyEur: null,
    monthStartDay: 1,
    alerts: { at80: true, forecastOver: true, at100: true },
  },
  sendTelemetry: true,
  terminalsOnQuit: 'ask' as const,
  prices: { own: [], usdToEur: 0.92 },
  editor: { default: null, repos: {} },
  secrets: { productionMinutes: 60 },
  dreaming: defaultDreamingAll(),
  bots: { projects: {} },
  onboarding: {
    dismissedAt: null,
    agentsCheckedAt: null,
    tracker: null,
    brain: null,
    migrated: false,
    setupDismissed: [],
  },
  defaultTerminals: {
    claude: true,
    copilot: false,
    opencode: false,
    codex: false,
    shell: true,
  },
};

beforeEach(() => {
  useStore.setState({
    notices: [],
    connections: [
      {
        id: 'c1',
        name: 'unreliablewitness',
        organizationUrl: 'https://dev.azure.com/unreliablewitness',
        project: 'Shellie',
        user: 'D',
        status: 'ok',
        checkedAt: null,
        userUniqueName: null,
        provider: 'azure-devops' as const,
        workItemOnStart: {
          moveToInProgress: true,
          assignToMe: true,
          stateOverrides: {},
        },
      },
    ],
  });
});

describe('UsagePortRow', () => {
  it('has no controls for writing cost to Azure DevOps', async () => {
    installFakeApi({
      'settings:get': () => settings,
    });
    render(<UsagePortRow />);
    await screen.findByLabelText('Usage receiver port');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText(/Azure DevOps/)).toBeNull();
    expect(screen.queryByText(/Work item fields/)).toBeNull();
  });

  it('saves the port, and has no markup or rate input', async () => {
    const { calls } = installFakeApi({
      'settings:get': () => settings,
      'settings:save': (s) => s,
    });
    render(<UsagePortRow />);
    await screen.findByLabelText('Usage receiver port');
    expect(screen.queryByLabelText('USD to EUR')).toBeNull();
    expect(screen.queryByLabelText('Markup %')).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Save settings' }),
    );
    expect(calls.find((c) => c.channel === 'settings:save')?.args[0]).toEqual({
      version: 1,
      receiverPort: 4319,
      idleMinutes: 5,
      workHours: { start: '09:00', end: '17:00', days: [1, 2, 3, 4, 5] },
      showSplash: true,
      notifyOnDone: true,
      readingNudges: true,
      teamsSharing: false,
      shareTasks: false,
      theme: 'system',
      look: 'calm',
      claudeBudget: {
        monthlyEur: null,
        monthStartDay: 1,
        alerts: { at80: true, forecastOver: true, at100: true },
      },
      copilotBudget: {
        monthlyEur: null,
        monthStartDay: 1,
        alerts: { at80: true, forecastOver: true, at100: true },
      },
      openaiBudget: {
        monthlyEur: null,
        monthStartDay: 1,
        alerts: { at80: true, forecastOver: true, at100: true },
      },
      otherBudget: {
        monthlyEur: null,
        monthStartDay: 1,
        alerts: { at80: true, forecastOver: true, at100: true },
      },
      sendTelemetry: true,
      terminalsOnQuit: 'ask',
      prices: { own: [], usdToEur: 0.92 },
      editor: { default: null, repos: {} },
      secrets: { productionMinutes: 60 },
      dreaming: defaultDreamingAll(),
      bots: { projects: {} },
      onboarding: {
        dismissedAt: null,
        agentsCheckedAt: null,
        tracker: null,
        brain: null,
        migrated: false,
        setupDismissed: [],
      },
      defaultTerminals: {
        claude: true,
        copilot: false,
        opencode: false,
        codex: false,
        shell: true,
      },
    });
  });
  it('shows the receiver status and Copilot counters', async () => {
    installFakeApi({
      'settings:get': () => settings,
      'usage:receiverStatus': () => ({
        listening: false,
        port: 4319,
        error: 'Port 4319 is in use by another program',
        copilot: { records: 3, unreadable: 1 },
      }),
    });
    render(<UsagePortRow />);
    expect(await screen.findByText(/Port 4319 is in use/)).toBeTruthy();
    expect(
      screen.getByText(
        'Copilot CLI: 3 records captured, 1 unreadable (unverified: built from documentation)',
      ),
    ).toBeTruthy();
  });
  it('refuses to save blank settings numbers', async () => {
    const { calls } = installFakeApi({
      'settings:get': () => settings,
      'settings:save': (s) => s,
    });
    render(<UsagePortRow />);
    await userEvent.clear(await screen.findByLabelText('Usage receiver port'));
    await userEvent.click(
      screen.getByRole('button', { name: 'Save settings' }),
    );
    expect(
      await screen.findByText('Usage receiver port must be a number'),
    ).toBeTruthy();
    expect(calls.some((c) => c.channel === 'settings:save')).toBe(false);
  });
});
