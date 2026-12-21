import type { BrainPageRow } from '../../../../shared/brain';
import type { BrainPages } from '../BrainWiki';
import type { SkyFocus, SkyHandlers, SkyScene } from '../sky/SkyScene';
import type { Sky } from '../sky/skyLayout';

/** A page row for Home's tests. */
export const row = (
  name: string,
  over: Partial<BrainPageRow> = {},
): BrainPageRow => ({
  path: `wiki/${name.toLowerCase().replaceAll(' ', '-')}.md`,
  title: name,
  summary: '',
  type: 'subject',
  lastUpdated: '2020-01-01',
  confidence: null,
  verified: null,
  changedSinceVerified: false,
  sources: [],
  linkedFrom: [],
  pictures: [],
  repositories: [],
  repository: null,
  ...over,
});

export const repo = (
  name: string,
  calls: string[] = [],
  over: Partial<BrainPageRow> = {},
): BrainPageRow =>
  row(name, {
    type: 'shellieRepository',
    repository: {
      role: 'work',
      relations: calls.map((to) => ({
        kind: 'callsRepository',
        to: `wiki/${to}.md`,
      })),
    },
    ...over,
  });

/** A small shop: Returns goes with Refunds, Shipping and the part web, which calls api. */
export const SHOP: BrainPageRow[] = [
  row('Returns', {
    summary: 'How a customer sends something back',
    linkedFrom: ['wiki/refunds.md', 'wiki/shipping.md'],
    repositories: ['wiki/web.md'],
  }),
  row('Refunds', { type: 'decision', linkedFrom: ['wiki/shipping.md'] }),
  row('Shipping'),
  repo('web', ['api'], { summary: 'The website customers see' }),
  repo('api'),
];

export const pagesOf = (
  rows: BrainPageRow[],
  over: Partial<BrainPages> = {},
): BrainPages => ({
  rows,
  sources: [],
  log: '',
  book: null,
  reads: { reads: [], letters: [] },
  loaded: true,
  ...over,
});

/** A scene that draws nothing and remembers what it was told. */
export class FakeScene {
  static made: FakeScene[] = [];
  static last = () => FakeScene.made[FakeScene.made.length - 1];
  static load = () =>
    Promise.resolve({ SkyScene: FakeScene as unknown as typeof SkyScene });
  sky: Sky | null = null;
  focus: SkyFocus | null = null;
  ringed: ReadonlySet<number> = new Set();
  running = false;
  zooms: number[] = [];
  constructor(
    _host: HTMLElement,
    readonly handlers: SkyHandlers,
  ) {
    FakeScene.made.push(this);
  }
  setSky(sky: Sky) {
    this.sky = sky;
  }
  setFocus(focus: SkyFocus) {
    this.focus = focus;
  }
  setRinged(ringed: ReadonlySet<number>) {
    this.ringed = ringed;
  }
  setRunning(on: boolean) {
    this.running = on;
  }
  zoomTo(by: number) {
    this.zooms.push(by);
  }
  setRoom() {}
  setTheme() {}
  press() {}
  drag() {}
  release() {
    return true;
  }
  dispose() {}
  /** The titles of the stars at these indexes. */
  names = (stars: Iterable<number>) =>
    [...stars].map((i) => this.sky!.stars[i].title).sort();
  star = (title: string) => this.sky!.stars.findIndex((s) => s.title === title);
}
