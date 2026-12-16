/** What `MapCanvas` draws: cards, the frames around them and the arrows between them, placed by a layout. */

export type MapCard = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  name: string;
  sub: string;
  /** What the card stands for (the Ontology tab: the kind's name), for its icon and colour. */
  kindKey: string;
  /** A second click goes a level in. */
  opens: boolean;
  /** Drawn with a dashed border (the Ontology tab: a proposed kind). */
  dashed?: boolean;
  /** Drawn faint: not part of what is lit (the Ontology tab: a chosen question). */
  faded?: boolean;
  /** A third line in the warning colour (the Ontology tab: how many miss something). */
  warn?: string;
};

export type MapFrame = {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  /** Drawn with a dashed border. */
  dashed?: boolean;
};

export type MapArrow = {
  /** '<from id>|<to id>|<kind>|<text>' */
  key: string;
  /** Right angles only, then the arrowhead as its own `M`. */
  d: string;
  /** `relation`: a relation between two kinds on the Ontology tab. */
  kind: 'relation';
  /** One of its ends is selected. */
  hot: boolean;
  label: string;
  /** The label's box: centred on `lx`, its first line's middle at `ly`, `lw` wide and `lh` high. */
  lx: number;
  ly: number;
  lw: number;
  lh: number;
  aria: string;
  /** Drawn faint; when absent, every arrow that is not hot is faint while something is selected. */
  dim?: boolean;
};

export type MapLayout = {
  cards: MapCard[];
  frames: MapFrame[];
  arrows: MapArrow[];
  width: number;
  height: number;
};
