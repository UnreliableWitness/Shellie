import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { type FakeHandlers, installFakeApi } from '../test-helpers/fakeApi';
import type { AppSettings } from '../../shared/usage';
import { defaultDreamingAll } from '../../shared/dreams';
import { BudgetSection } from './BudgetSection';

const alertsOn = { at80: true, forecastOver: true, at100: true };
const base: AppSettings = {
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
  claudeBudget: { monthlyEur: null, monthStartDay: 1, alerts: alertsOn },
  copilotBudget: { monthlyEur: null, monthStartDay: 1, alerts: alertsOn },
  openaiBudget: { monthlyEur: null, monthStartDay: 1, alerts: alertsOn },
  otherBudget: { monthlyEur: null, monthStartDay: 1, alerts: alertsOn },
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
};

/** Types a value and leaves the field, which saves it. */
const fill = (field: HTMLElement, value: string) => {
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
};
/** An api that keeps what is saved, as main does. */
function keeping(handlers: FakeHandlers = {}) {
  let settings = base;
  return installFakeApi({
    'settings:get': () => settings,
    'settings:save': (s) => (settings = s),
    ...handlers,
  });
}

describe('BudgetSection', () => {
  it('saves each change by itself: amount, start day, spread and alerts', async () => {
    const { calls } = keeping();
    render(<BudgetSection />);
    const claude = within(
      await screen.findByRole('group', { name: 'Claude budget' }),
    );
    fill(await claude.findByLabelText('Monthly budget (€)'), '500');
    fill(claude.getByLabelText('Month starts on day'), '15');
    const spread = claude.getByLabelText('Spread over the month');
    expect(spread).toBeChecked();
    fireEvent.click(spread);
    fireEvent.click(claude.getByLabelText('Warn when the forecast goes over'));
    await waitFor(() => {
      const saved = calls.filter((c) => c.channel === 'settings:save').at(-1)
        ?.args[0] as { claudeBudget: unknown };
      expect(saved.claudeBudget).toEqual({
        monthlyEur: 500,
        monthStartDay: 15,
        alerts: { at80: true, forecastOver: false, at100: true },
        spread: false,
      });
    });
  });

  it('rejects a bad start day without saving', async () => {
    const { calls } = installFakeApi();
    render(<BudgetSection />);
    const claude = within(
      await screen.findByRole('group', { name: 'Claude budget' }),
    );
    fill(claude.getByLabelText('Month starts on day'), '31');
    expect(
      await screen.findByText('Month start day must be 1 to 28.'),
    ).toBeTruthy();
    expect(calls.some((c) => c.channel === 'settings:save')).toBe(false);
  });

  it('edits both budgets', async () => {
    const { calls } = keeping();
    render(<BudgetSection />);
    const copilot = within(
      await screen.findByRole('group', { name: 'Copilot budget' }),
    );
    fill(copilot.getByLabelText('Monthly budget (€)'), '120');
    await waitFor(() => {
      const saved = calls.filter((c) => c.channel === 'settings:save').at(-1)
        ?.args[0] as {
        copilotBudget: { monthlyEur: number };
        claudeBudget: { monthlyEur: number | null };
      };
      expect(saved.copilotBudget.monthlyEur).toBe(120);
      expect(saved.claudeBudget.monthlyEur).toBeNull();
    });
  });

  it('locks a managed budget', async () => {
    const { calls } = installFakeApi();
    render(<BudgetSection managed={{ claude: false, copilot: true }} />);
    const copilot = within(
      await screen.findByRole('group', { name: 'Copilot budget' }),
    );
    expect(
      (copilot.getByLabelText('Monthly budget (€)') as HTMLInputElement)
        .disabled,
    ).toBe(true);
    expect(
      (copilot.getByLabelText('Month starts on day') as HTMLInputElement)
        .disabled,
    ).toBe(true);
    expect(copilot.getByText('Set by your cost server')).toBeTruthy();
    const claude = within(screen.getByRole('group', { name: 'Claude budget' }));
    expect(claude.queryByText('Set by your cost server')).toBeNull();
    expect(calls.some((c) => c.channel === 'settings:save')).toBe(false);
  });

  it('keeps an amount typed just before the page is left', async () => {
    const { calls } = keeping();
    const view = render(<BudgetSection />);
    const claude = within(
      await screen.findByRole('group', { name: 'Claude budget' }),
    );
    fireEvent.change(claude.getByLabelText('Monthly budget (€)'), {
      target: { value: '77' },
    });
    view.unmount();
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'settings:save')?.args[0],
      ).toMatchObject({ claudeBudget: { monthlyEur: 77 } }),
    );
  });

  it('shows the cost server tier read-only', async () => {
    installFakeApi({
      'costServer:status': () => ({
        connected: true,
        url: 'https://cost.example',
        email: 'a@b.c',
        lastSentAt: null,
        waiting: 0,
        error: null,
        budgets: {
          claude: { monthlyEur: 250, monthStartDay: 15 },
          copilot: null,
        },
      }),
    });
    render(<BudgetSection />);
    const claude = within(
      await screen.findByRole('group', { name: 'Claude budget' }),
    );
    const eur = claude.getByLabelText('Monthly budget (€)') as HTMLInputElement;
    await waitFor(() => expect(eur.value).toBe('250'));
    expect(eur.disabled).toBe(true);
    expect(
      (claude.getByLabelText('Month starts on day') as HTMLInputElement).value,
    ).toBe('15');
    expect(claude.getByText('Set by your cost server')).toBeTruthy();
    const copilot = within(
      screen.getByRole('group', { name: 'Copilot budget' }),
    );
    expect(
      (copilot.getByLabelText('Monthly budget (€)') as HTMLInputElement)
        .disabled,
    ).toBe(false);
  });

  it('saves the alerts of a managed budget with the local amount', async () => {
    const { calls } = installFakeApi({
      'settings:get': () => ({
        ...base,
        claudeBudget: {
          monthlyEur: 80,
          monthStartDay: 3,
          alerts: { at80: true, forecastOver: true, at100: true },
        },
      }),
      'costServer:status': () => ({
        connected: true,
        url: 'https://cost.example',
        email: 'a@b.c',
        lastSentAt: null,
        waiting: 0,
        error: null,
        budgets: {
          claude: { monthlyEur: 250, monthStartDay: 15 },
          copilot: null,
        },
      }),
    });
    render(<BudgetSection />);
    const claude = within(
      await screen.findByRole('group', { name: 'Claude budget' }),
    );
    const eur = claude.getByLabelText('Monthly budget (€)') as HTMLInputElement;
    await waitFor(() => expect(eur.value).toBe('250'));
    fireEvent.click(claude.getByLabelText('Warn at 80% of the budget'));
    await waitFor(() => {
      const saved = calls.filter((c) => c.channel === 'settings:save').at(-1)
        ?.args[0] as { claudeBudget: unknown };
      expect(saved.claudeBudget).toEqual({
        monthlyEur: 80,
        monthStartDay: 3,
        alerts: { at80: false, forecastOver: true, at100: true },
      });
    });
  });

  it('keeps the OpenAI budget one’s own while the cost server knows only two budgets', async () => {
    const { calls } = installFakeApi({
      'costServer:status': () => ({
        connected: true,
        url: 'https://c.example',
        email: 'a@b.c',
        lastSentAt: null,
        waiting: 0,
        error: null,
        budgets: {
          claude: { monthlyEur: 200, monthStartDay: 1 },
          copilot: { monthlyEur: 50, monthStartDay: 1 },
        },
      }),
    });
    render(<BudgetSection />);
    const claude = within(
      await screen.findByRole('group', { name: 'Claude budget' }),
    );
    await waitFor(() =>
      expect(claude.getByLabelText('Monthly budget (€)')).toBeDisabled(),
    );
    const openai = within(screen.getByRole('group', { name: 'OpenAI budget' }));
    fill(openai.getByLabelText('Monthly budget (€)'), '40');
    await waitFor(() =>
      expect(
        calls.filter((c) => c.channel === 'settings:save').at(-1)?.args[0],
      ).toMatchObject({ openaiBudget: { monthlyEur: 40 } }),
    );
  });
});
