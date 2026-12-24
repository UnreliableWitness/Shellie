/** The figures, records, states and weeks made from the index equal those of the plain rules, way by way over all uses. */
import { describe, expect, it } from 'vitest';
import {
  DAY_MS,
  onePerWork,
  prepareUses,
  WAY_FIGURES,
  WAY_RECORD,
  wayFigures,
  wayRecord,
  wayState,
  waysWeek,
  type Sighting,
  type WayEnd,
  type WayFigures,
  type WayRow,
  type WayUse,
} from './ways';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const time = (at: string | null) => (at && Date.parse(at)) || 0;
const median = (values: number[]) => {
  const s = values.toSorted((a, b) => a - b);
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
};

/** The rules as they read, without an index. */
const plain = {
  figures(page: string, merged: string[], uses: WayUse[], changed: string) {
    const pages = [page, ...merged];
    const follows = (u: WayUse) => u.ways.some((w) => pages.includes(w.page));
    const isSince = (u: WayUse) => time(u.at) > time(changed);
    const isLooked = (u: WayUse) => u.looked !== false;
    const ended = onePerWork(uses).filter((u) => u.end !== null);
    const recent = ended.filter(
      (u) => time(u.endAt ?? u.at) >= NOW.getTime() - WAY_FIGURES.days * DAY_MS,
    );
    const own = recent.filter((u) => follows(u) && isSince(u));
    const others = recent.filter((u) => isLooked(u) && !follows(u));
    const ratio = (figure: (u: WayUse) => number | null) => {
      const none = { ratio: null, above: false };
      if (own.length < WAY_FIGURES.uses) return none;
      const ratios = own.flatMap((u) => {
        const like = others
          .filter((o) => (o.size ?? '') === (u.size ?? '') && o.by === u.by)
          .flatMap((o) => figure(o) ?? []);
        const value = figure(u);
        if (value === null || like.length < WAY_FIGURES.comparables) return [];
        const middle = median(like);
        return middle ? [value / middle] : [];
      });
      if (ratios.length < WAY_FIGURES.uses) return none;
      const r = Math.round(median(ratios) * 100) / 100;
      const above = ratios.filter((x) => x > 1).length / ratios.length;
      return {
        ratio: r,
        above: r > WAY_FIGURES.ratio && above >= WAY_FIGURES.steady,
      };
    };
    const cost = ratio((u) => u.cost?.eur ?? null);
    const days = ratio((u) => u.days ?? null);
    const rounds = own.flatMap((u) => u.rounds ?? []);
    const looked = ended.filter((u) => isLooked(u) && isSince(u));
    const given = looked.filter(
      (u) => follows(u) || u.given?.some((p) => pages.includes(p)),
    ).length;
    const followed = looked.filter(follows).length;
    const elsewhere = looked.filter(
      (u) => !follows(u) && u.given?.some((p) => pages.includes(p)),
    );
    return {
      cost: cost.ratio,
      time: days.ratio,
      dear: cost.above,
      slow: days.above,
      rounds: rounds.length ? median(rounds) : null,
      given,
      followed,
      otherWay: {
        n: elsewhere.length,
        good: elsewhere.filter((u) => u.end === 'good').length,
      },
    } satisfies WayFigures;
  },
  /** What `waysWeek` says, from the states with and without the ends of the week. */
  week(ways: WayRow[], uses: WayUse[], sightings: Sighting[]) {
    const since = NOW.getTime() - 7 * DAY_MS;
    const once = onePerWork(uses);
    const state = (w: WayRow, of: readonly WayUse[]) => {
      const pages = [w.page, ...w.merged];
      const last = of
        .filter((u) => u.ways.some((x) => x.page === w.page))
        .filter((u) => u.end !== null && time(u.at) > time(w.changed))
        .toSorted((a, b) => time(a.endAt ?? a.at) - time(b.endAt ?? b.at))
        .slice(-WAY_RECORD.doubt);
      if (
        last.length === WAY_RECORD.doubt &&
        last.every((u) => u.end === 'bad')
      )
        return 'doubtful';
      const good = of.filter(
        (u) => u.end === 'good' && u.ways.some((x) => pages.includes(x.page)),
      );
      return good.length >= WAY_RECORD.proven ? 'proven' : 'trying';
    };
    const before = once.map((u) =>
      time(u.endAt) > since ? { ...u, end: null, endAt: null } : u,
    );
    const live = ways.filter((w) => w.state !== 'removed');
    const became = (to: string) =>
      live
        .filter((w) => w.state === to && state(w, before) !== to)
        .map((w) => w.page);
    return {
      proven: became('proven'),
      doubtful: became('doubtful'),
      cameBack: live.flatMap((w) => {
        const pages = [w.page, ...w.merged];
        const seen = sightings.filter((s) =>
          s.ways.some((p) => pages.includes(p)),
        );
        const used = once.filter((u) =>
          u.ways.some((x) => pages.includes(x.page)),
        );
        const back = seen.filter(
          (s) =>
            s.from === 'review' &&
            time(s.at) > since &&
            [...seen, ...used].some(
              (e) => e.work !== s.work && time(e.at) < time(s.at),
            ),
        );
        const times = new Set(back.map((s) => s.work)).size;
        return times ? [{ page: w.page, times }] : [];
      }),
    };
  },
};

/** Always the same numbers, so a failure can be run again. */
function seeded(seed: number) {
  let at = seed;
  const next = () =>
    (at = (at * 1_103_515_245 + 12_345) & 0x7fffffff) / 0x7fffffff;
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    of: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)],
  };
}

function seedOf(seed: number) {
  const r = seeded(seed);
  const pages = Array.from({ length: 24 }, (_, i) => `wiki/way-${i}.md`);
  const ago = (days: number) =>
    new Date(NOW.getTime() - days * DAY_MS).toISOString();
  const uses = Array.from({ length: 500 }, (_, i): WayUse => {
    const age = r.of([r.next() * 7, r.next() * 300]);
    const end = r.of<WayEnd | null>(['good', 'good', 'mixed', 'bad', null]);
    const given = [r.of(pages), r.of(pages), r.of(pages)];
    return {
      format: 1,
      // Now and then two computers did the same work.
      work: `item-${i % 11 ? i : i + 1}`,
      title: `Task ${i}`,
      at: r.int(40) ? ago(age + r.next() * 3) : 'not a date',
      install: i % 11 ? 'aaaaaaaa' : 'bbbbbbbb',
      by: r.of(['person', 'person', 'bot']),
      // A page can be named twice, as one merged into another is.
      ways: given
        .slice(r.int(3))
        .map((page) => ({ page, steps: [1, 1 + r.int(3)], of: 1 + r.int(3) })),
      end,
      endAt: end && (r.int(20) ? ago(age) : null),
      ...(r.int(5) ? { given } : {}),
      ...(r.int(4) ? { looked: r.int(3) > 0 } : {}),
      ...(end && r.int(6)
        ? {
            size: r.of(['s', 'm', null]),
            cost: r.of([
              null,
              { tokens: 9, eur: r.int(6) },
              { tokens: 9, eur: r.next() * 20 },
              { tokens: 9, eur: null },
            ]),
            days: r.of([null, r.int(4), r.next() * 9]),
            rounds: r.of([null, 0, 1, 2]),
          }
        : {}),
    };
  });
  const sightings = Array.from({ length: 200 }, (_, i): Sighting => ({
    format: 1,
    work: `item-${r.int(500)}`,
    title: `Task ${i}`,
    at: ago(r.of([r.next() * 7, r.next() * 300])),
    install: 'aaaaaaaa',
    from: r.of(['finish', 'review']),
    ways: [r.of(pages), r.of(pages)],
  }));
  const ways = pages.slice(0, 18).map((page, i) => ({
    page,
    // Some took one or two others in, not in the order of their names.
    merged: i < 3 ? [pages[23 - i], pages[18 + i]] : i < 5 ? [pages[20]] : [],
    changed: i % 3 ? null : ago(r.int(60)),
  }));
  return { uses, sightings, ways };
}

describe('the index of the uses', () => {
  it.each([1, 2, 3, 4])('gives what the plain rules give (%i)', (seed) => {
    const { uses, sightings, ways } = seedOf(seed);
    const prepared = prepareUses(uses, NOW);
    const rows = ways.map(({ page, merged, changed }): WayRow => {
      const mine = prepared.followed([page, ...merged]);
      const figures = wayFigures(page, merged, prepared, changed);
      expect(figures).toEqual(plain.figures(page, merged, uses, changed ?? ''));
      // The few uses of the way say the same as all of them do.
      const record = wayRecord(page, 3, mine, changed, merged);
      expect(record).toEqual(
        wayRecord(page, 3, onePerWork(uses), changed, merged),
      );
      const state = wayState(null, mine, page, changed, merged, figures);
      expect(state).toBe(
        wayState(null, onePerWork(uses), page, changed, merged, figures),
      );
      return {
        page,
        title: page,
        when: page,
        steps: [],
        ends: '',
        state,
        record,
        figures,
        changed,
        setByPerson: false,
        seenIn: [],
        into: null,
        merged,
        loose: false,
      };
    });
    // The seeds do reach the figures.
    expect(rows.filter((w) => w.figures.cost !== null).length).toBeGreaterThan(
      3,
    );
    const week = waysWeek(rows, uses, sightings, NOW);
    expect(week).toEqual(plain.week(rows, uses, sightings));
    expect(week.cameBack.length).toBeGreaterThan(0);
  });
});
