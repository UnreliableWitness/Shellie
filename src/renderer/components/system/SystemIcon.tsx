import { kindInfo } from './systemKinds';

const r = (x: number, y: number, w: number, h: number, rx = 1.5) => (
  <rect x={x} y={y} width={w} height={h} rx={rx} />
);
const c = (cx: number, cy: number, radius: number) => (
  <circle cx={cx} cy={cy} r={radius} />
);
const p = (d: string) => <path d={d} />;
/** A cylinder: what every database is, with what is on it telling them apart. */
const cylinder = (
  <>
    <ellipse cx="12" cy="6" rx="8" ry="3" />
    {p('M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6')}
  </>
);

/**
 * One drawing per kind of part, in the design's hand: 24 by 24, lines only, coloured by the kind's family. Keyed
 * by the kind (`SYSTEM_KINDS`); `plain` is for a part whose kind is not known.
 */
const SHAPES: Record<string, React.ReactNode> = {
  // What runs.
  system: (
    <>
      {r(3, 8, 14, 12, 2)}
      {p(
        'M7 8V5.5A1.5 1.5 0 0 1 8.5 4h11A1.5 1.5 0 0 1 21 5.5v9a1.5 1.5 0 0 1-1.5 1.5H17',
      )}
    </>
  ),
  website: (
    <>
      {r(3, 4, 18, 16, 2)}
      {p('M3 9h18M6.5 6.5h.01M9.5 6.5h.01')}
    </>
  ),
  api: p(
    'M8.5 4C6.5 4 5.5 5 5.5 7v2c0 1.6-.9 2.6-2.5 3 1.6.4 2.5 1.4 2.5 3v2c0 2 1 3 3 3M15.5 4c2 0 3 1 3 3v2c0 1.6.9 2.6 2.5 3-1.6.4-2.5 1.4-2.5 3v2c0 2-1 3-3 3',
  ),
  function: p('M13 3L5 13.5h6L10 21l9-11h-6.5z'),
  'container-app': (
    <>
      {p('M12 3l8 4.5v9L12 21l-8-4.5v-9z')}
      {p('M4 7.5l8 4.5 8-4.5M12 12v9')}
    </>
  ),
  'app-service': p(
    'M7 18.5a4.2 4.2 0 0 1-.6-8.36A6 6 0 0 1 18 9.8a4.4 4.4 0 0 1-.5 8.7z',
  ),
  'mobile-app': (
    <>
      {r(7, 3, 10, 18, 2)}
      {p('M11 17.5h2')}
    </>
  ),
  'desktop-app': (
    <>
      {r(3, 4, 18, 12, 2)}
      {p('M8.5 20h7M12 16v4')}
    </>
  ),
  'virtual-machine': (
    <>
      {r(4, 4, 16, 7)}
      {r(4, 13, 16, 7)}
      {p('M7.5 7.5h.01M10.5 7.5h.01M7.5 16.5h.01M10.5 16.5h.01')}
    </>
  ),
  kubernetes: (
    <>
      {p('M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z')}
      {c(12, 12, 2.2)}
      {p('M12 6.5v3.3M7.2 14.8l2.9-1.7M16.8 14.8l-2.9-1.7')}
    </>
  ),
  'container-registry': (
    <>
      {r(3, 13, 8, 8, 1)}
      {r(13, 13, 8, 8, 1)}
      {r(8, 3, 8, 8, 1)}
    </>
  ),
  job: (
    <>
      {c(12, 12, 9)}
      {p('M12 7v5l3.5 2')}
    </>
  ),
  workflow: (
    <>
      {r(3, 3, 6, 6, 1)}
      {r(15, 3, 6, 6, 1)}
      {r(15, 15, 6, 6, 1)}
      {p('M9 6h6M6 9v7a2 2 0 0 0 2 2h7')}
    </>
  ),
  gateway: p(
    'M3 12h5.5M8.5 12l5-6H21M8.5 12l5 6H21M18 3l3 3-3 3M18 15l3 3-3 3',
  ),
  cdn: (
    <>
      {c(12, 12, 9)}
      {p('M3 12h18M12 3c3.3 3.4 3.3 14.6 0 18M12 3c-3.3 3.4-3.3 14.6 0 18')}
    </>
  ),
  ai: (
    <>
      {p('M11 3l1.9 5.6L18.5 10.5l-5.6 1.9L11 18l-1.9-5.6L3.5 10.5l5.6-1.9z')}
      {p('M18.5 15.5v5M16 18h5')}
    </>
  ),

  // What holds or moves data.
  database: cylinder,
  'sql-database': (
    <>
      {cylinder}
      {p('M4 10c0 1.7 3.6 3 8 3s8-1.3 8-3M4 14c0 1.7 3.6 3 8 3s8-1.3 8-3')}
    </>
  ),
  'document-database': (
    <>
      {c(12, 12, 3)}
      <ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(-35 12 12)" />
      <ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(35 12 12)" />
    </>
  ),
  'table-storage': (
    <>
      {r(3, 4, 18, 16, 2)}
      {p('M3 9.5h18M3 14.8h18M9.5 4v16')}
    </>
  ),
  'data-warehouse': (
    <>
      {p('M12 3l9 4.5-9 4.5-9-4.5z')}
      {p('M3 12l9 4.5 9-4.5M3 16.5L12 21l9-4.5')}
    </>
  ),
  storage: (
    <>
      {r(3, 4, 18, 7)}
      {r(3, 13, 18, 7)}
      {p('M10 7.5h4M10 16.5h4')}
    </>
  ),
  'blob-storage': (
    <>
      <ellipse cx="12" cy="6" rx="8" ry="2.6" />
      {p('M4 6l1.8 12.6c.2 1.4 2.9 2.4 6.2 2.4s6-1 6.2-2.4L20 6')}
    </>
  ),
  'file-share': p(
    'M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  ),
  ftp: (
    <>
      {p('M8 20V5M4 9l4-4 4 4')}
      {p('M16 4v15M12 15l4 4 4-4')}
    </>
  ),
  queue: (
    <>
      {r(2.5, 8, 4.5, 8, 1)}
      {r(9, 8, 4.5, 8, 1)}
      {p('M16 12h5.5M19 9.5l2.5 2.5-2.5 2.5')}
    </>
  ),
  topic: (
    <>
      {c(5, 12, 2)}
      {c(19, 5, 2)}
      {c(19, 12, 2)}
      {c(19, 19, 2)}
      {p('M7 12h10M6.8 11c4-.5 5.2-5.5 10.2-6M6.8 13c4 .5 5.2 5.5 10.2 6')}
    </>
  ),
  'event-stream': p(
    'M3 7c3-3 6 3 9 0s6 3 9 0M3 12c3-3 6 3 9 0s6 3 9 0M3 17c3-3 6 3 9 0s6 3 9 0',
  ),
  cache: (
    <>
      {r(6.5, 6.5, 11, 11)}
      {p(
        'M9.5 3v3.5M14.5 3v3.5M9.5 17.5V21M14.5 17.5V21M3 9.5h3.5M3 14.5h3.5M17.5 9.5H21M17.5 14.5H21',
      )}
    </>
  ),
  search: (
    <>
      {c(10.5, 10.5, 6.5)}
      {p('M15.5 15.5L21 21')}
    </>
  ),
  'data-pipeline': p('M3 4h18l-7 8.5V20l-4-2v-5.5z'),

  // What guards.
  'key-vault': (
    <>
      {c(8, 15, 4)}
      {p('M11 12l9-9M17 6l3 3M14 9l2 2')}
    </>
  ),
  identity: (
    <>
      {r(3, 5, 18, 14, 2)}
      {c(9, 10.5, 2.2)}
      {p('M5.8 16c.6-1.6 1.8-2.4 3.2-2.4s2.6.8 3.2 2.4M15 10h3.5M15 14h3.5')}
    </>
  ),
  firewall: (
    <>
      {p('M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z')}
      {p('M9 12l2.2 2.2L15.5 10')}
    </>
  ),
  configuration: (
    <>
      {p('M4 7h9M19 7h1M4 17h1M11 17h9')}
      {c(16, 7, 2.5)}
      {c(8, 17, 2.5)}
    </>
  ),
  network: (
    <>
      {c(12, 5, 2.2)}
      {c(5, 18, 2.2)}
      {c(19, 18, 2.2)}
      {p('M10.9 6.9L6.1 16M13.1 6.9l4.8 9.1M7.2 18h9.6')}
    </>
  ),

  // What watches.
  monitoring: p('M3 12h4l3-7 4 14 3-7h4'),
  logging: p('M8 6h13M8 12h13M8 18h9M3.5 6h.01M3.5 12h.01M3.5 18h.01'),
  notification: (
    <>
      {p('M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z')}
      {p('M10 20.5a2 2 0 0 0 4 0')}
    </>
  ),

  // What is outside.
  cms: (
    <>
      {r(4, 3, 16, 18, 2)}
      {r(7.5, 6.5, 9, 4, 0.5)}
      {p('M7.5 14h9M7.5 17.5h5.5')}
    </>
  ),
  erp: (
    <>
      {p('M3 21V10.5l6 3.5v-3.5l6 3.5V4h6v17z')}
      {p('M7 17.5h2M12.5 17.5h2')}
    </>
  ),
  crm: (
    <>
      {c(9, 8, 3)}
      {p('M3 20c.5-3.5 2.8-5.5 6-5.5s5.5 2 6 5.5')}
      {c(17, 9, 2.3)}
      {p('M17 14.5c2.3.2 3.6 1.8 4 4.5')}
    </>
  ),
  email: (
    <>
      {r(3, 5, 18, 14, 2)}
      {p('M3.5 7.5l8.5 6 8.5-6')}
    </>
  ),
  chat: p(
    'M4.5 5h15A1.5 1.5 0 0 1 21 6.5v9a1.5 1.5 0 0 1-1.5 1.5H12l-5 4v-4H4.5A1.5 1.5 0 0 1 3 15.5v-9A1.5 1.5 0 0 1 4.5 5z',
  ),
  payment: (
    <>
      {r(3, 5, 18, 14, 2)}
      {p('M3 10h18M7 15h4')}
    </>
  ),
  device: (
    <>
      {r(7, 10, 10, 11)}
      {p('M7.5 6.2a6.4 6.4 0 0 1 9 0M10 8.3a2.9 2.9 0 0 1 4 0M10.5 17.5h3')}
    </>
  ),
  external: (
    <>
      {r(3, 3, 8, 8, 1)}
      {r(13, 3, 8, 8, 1)}
      {r(3, 13, 8, 8, 1)}
      {r(13, 13, 8, 8, 1)}
    </>
  ),
  person: (
    <>
      {c(12, 8, 3.5)}
      {p('M5 20c.6-4 3.2-6 7-6s6.4 2 7 6')}
    </>
  ),

  plain: r(4, 4, 16, 16, 3),
};

/** The kinds that have a drawing of their own. */
export const ICON_NAMES = Object.keys(SHAPES).filter((k) => k !== 'plain');

/** The drawing for a part's kind, as its page writes it ("queue", "Cosmos DB", nothing). */
export function SystemIcon({ kind }: { kind: string | null }) {
  const info = kindInfo(kind);
  return (
    <svg
      className={`system-icon is-${info.tone}`}
      aria-hidden="true"
      width="28"
      height="28"
      viewBox="0 0 24 24"
    >
      {SHAPES[info.kind ?? 'plain'] ?? SHAPES.plain}
    </svg>
  );
}
