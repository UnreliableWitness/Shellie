// Settings for the agent pollers (.github/agents/config.yml) and who they trust (.github/agents/trusted.yml).
// Spec: docs/superpowers/specs/2026-10-26-agentic-sdlc-design.md, sections 4 and 6.1.
import { parse } from 'yaml';

const DEFAULTS = {
  botLogin: 'shellie-agents[bot]',
  botUserId: 348169834,
  maxOpenAgentPrs: 1,
  maxOpenAgentPrsTotal: 8,
  verifier: 'off',
  silentMergeHours: 48,
  maxImplementAttempts: 2,
  maxFixRounds: 3,
  maxTriagePerRun: 5,
  autoMergeMaxLines: 400,
  maxAgentRunsPerDay: 20,
  // fix and verify runs going at once, each on its own PR (one at a time until 2026-12-22)
  maxParallelPrTasks: 2,
  // an agent PR this many commits behind main is updated before it merges, whatever main changed (pr-decide.mjs)
  staleBaseCommits: 30,
  triageRunsPerDay: 10,
  pauseMinutes: 60,
  needsInfoRemindDays: 14,
  needsInfoCloseDays: 21,
  models: {
    triage: 'claude-sonnet-5-5',
    implement: 'claude-opus-5-5',
    review: 'claude-opus-5-5',
    fix: 'claude-sonnet-5-5',
    health: 'claude-sonnet-5-5',
    simplify: 'claude-opus-5-5',
    garden: 'claude-sonnet-5-5',
    verify: 'claude-opus-5-5',
    lookback: 'claude-opus-5-5',
    performance: 'claude-opus-5-5',
    product: 'claude-sonnet-5-5',
    safety: 'claude-opus-5-5',
    judge: 'claude-sonnet-5-5',
  },
  maxTurns: {
    triage: 30,
    implement: 150,
    review: 40,
    fix: 60,
    health: 30,
    simplify: 40,
    garden: 30,
    verify: 80,
    lookback: 40,
    performance: 40,
    product: 30,
    safety: 60,
    judge: 5,
  },
  maxIssuesPerDay: { health: 3, simplify: 2 },
  maxIssuesPerWeek: { gardener: 2, performance: 2, product: 1 },
  maxSafetyFindings: 5,
  // the weekly look back: rules it may propose in one pull request, and how many one agent may have in all
  maxLearnedPerWeek: 3,
  maxLearnedPerAgent: 8,
};

/**
 * @param {string} text the YAML file's contents ('' when there is none)
 * @returns {typeof DEFAULTS} the spec's defaults with the file's values on top (nested objects merged per key)
 */
export function parseConfig(text) {
  const file = parse(text) ?? {};
  /** @type {any} */
  const out = structuredClone(DEFAULTS);
  for (const [key, value] of Object.entries(file)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && out[key])
      Object.assign(out[key], value);
    else out[key] = value;
  }
  return out;
}

/**
 * @param {string} text the trusted list: `owner: <login>` and `logins: [...]`
 * @returns {{ owner: string, logins: Set<string> }} lowercased; the owner is always in `logins`
 */
export function parseTrusted(text) {
  const file = parse(text) ?? {};
  const owner = String(file.owner ?? '').toLowerCase();
  const logins = new Set(
    (file.logins ?? []).map((l) => String(l).toLowerCase()),
  );
  if (owner) logins.add(owner);
  return { owner, logins };
}

/**
 * @param {{ logins: Set<string> }} trusted
 * @param {string | undefined} login
 */
export function isTrusted(trusted, login) {
  return !!login && trusted.logins.has(login.toLowerCase());
}
