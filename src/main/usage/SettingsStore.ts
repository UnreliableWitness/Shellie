import {
  dreamingOf,
  type DreamingAll,
  type DreamingSettings,
} from '../../shared/dreams';
import {
  AppSettingsSchema,
  defaultSettings,
  type AppSettings,
} from '../../shared/usage';
import { botsOf, type BotsAll, type BotsSettings } from '../../shared/bots';
import { oneAgent } from '../../shared/agentRoles';
import { priceBook, withoutCovered } from '../pricing/priceBook';
import { JsonFileStore } from './JsonFileStore';

/**
 * The app settings. `dreaming` is written only through `updateDreaming` (the `dream:*` handlers and the dream
 * scheduler): `save` and `update` keep the stored block as it is when their write runs, whatever they were given, so
 * no other writer (the renderer's settings save, a stale whole object, a boot migration) can switch dreaming on,
 * widen it, or undo a switch-off that landed first.
 */
export class SettingsStore {
  private readonly store: JsonFileStore<AppSettings>;
  constructor(file: string) {
    this.store = new JsonFileStore(file, AppSettingsSchema, defaultSettings);
  }
  async load() {
    const r = await this.store.load();
    // Two agents at once could be ticked before 2026-12-26.
    if (oneAgent(this.store.value))
      await this.update((cur) => ({
        ...cur,
        defaultTerminals: oneAgent(cur) ?? cur.defaultTerminals,
      }));
    // A model that got an official rate since its own price was set: the own one goes (it no longer applied, yet
    // Settings still listed it as theirs).
    const own = this.store.value.prices.own;
    const kept = withoutCovered(own);
    if (kept.length < own.length)
      await this.update((cur) => ({
        ...cur,
        prices: { ...cur.prices, own: withoutCovered(cur.prices.own) },
      }));
    else priceBook.set(this.store.value.prices);
    return r;
  }
  get(): AppSettings {
    return this.store.value;
  }
  /** Every setting but `dreaming`, which stays as stored. */
  save(next: AppSettings): Promise<AppSettings> {
    return this.update(() => next);
  }
  /** Like `save`, from the settings as they are when the write runs (after every queued write). */
  async update(
    fn: (current: AppSettings) => AppSettings,
  ): Promise<AppSettings> {
    const saved = await this.store.update((cur) => {
      // Taken before `fn` runs: a caller that changes the draft in place cannot get past this.
      const dreaming = structuredClone(cur.dreaming);
      const bots = structuredClone(cur.bots);
      const next = fn(cur);
      // Once set it stays: a stale whole-object save must not make Agents pre-tick the tabs again.
      const agentsCheckedAt =
        cur.onboarding.agentsCheckedAt ?? next.onboarding.agentsCheckedAt;
      // Only ever grows: a stale save must not make an agent news again.
      const known = [
        ...new Set([...(cur.agentsKnown ?? []), ...(next.agentsKnown ?? [])]),
      ];
      return {
        ...next,
        ...(cur.agentsKnown || next.agentsKnown ? { agentsKnown: known } : {}),
        onboarding: { ...next.onboarding, agentsCheckedAt },
        dreaming,
        bots,
      };
    });
    // Every cost store reads its prices from the book.
    priceBook.set(saved.prices);
    return saved;
  }
  /** The one way to change `dreaming`, from the blocks as they are when the write runs; every other setting stays. */
  updateDreaming(
    fn: (current: DreamingAll) => DreamingAll,
  ): Promise<AppSettings> {
    return this.store.update((cur) => ({ ...cur, dreaming: fn(cur.dreaming) }));
  }
  /** `updateDreaming` for one project's block (a project without one starts from the defaults). */
  updateDreamingOf(
    connectionId: string,
    fn: (current: DreamingSettings) => DreamingSettings,
  ): Promise<AppSettings> {
    return this.updateDreaming((all) => ({
      ...all,
      projects: {
        ...all.projects,
        [connectionId]: fn(dreamingOf(all, connectionId)),
      },
    }));
  }

  /** The only writer of `bots` (the `bot:*` handlers and the bot scheduler); `update` keeps the block as stored. */
  updateBots(fn: (current: BotsAll) => BotsAll): Promise<AppSettings> {
    return this.store.update((cur) => ({ ...cur, bots: fn(cur.bots) }));
  }

  updateBotsOf(
    connectionId: string,
    fn: (current: BotsSettings) => BotsSettings,
  ): Promise<AppSettings> {
    return this.updateBots((all) => ({
      ...all,
      projects: {
        ...all.projects,
        [connectionId]: fn(botsOf(all, connectionId)),
      },
    }));
  }
}
