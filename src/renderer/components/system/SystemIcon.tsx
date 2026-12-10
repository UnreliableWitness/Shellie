import type { Tone } from './systemWords';

/** One drawing per family of kinds, as on the design: a window, a cylinder, a key, a pulse, four tiles. */
const SHAPES: Record<Tone, React.ReactNode> = {
  app: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18" />
    </>
  ),
  data: (
    <>
      <ellipse cx="12" cy="6" rx="8" ry="3" />
      <path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6" />
    </>
  ),
  secret: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l9-9M17 6l3 3" />
    </>
  ),
  watch: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  outside: (
    <>
      <rect x="3" y="3" width="8" height="8" rx="1" />
      <rect x="13" y="3" width="8" height="8" rx="1" />
      <rect x="3" y="13" width="8" height="8" rx="1" />
      <rect x="13" y="13" width="8" height="8" rx="1" />
    </>
  ),
  plain: <rect x="4" y="4" width="16" height="16" rx="3" />,
};

export function SystemIcon({ tone }: { tone: Tone }) {
  return (
    <svg
      className={`system-icon is-${tone}`}
      aria-hidden="true"
      width="28"
      height="28"
      viewBox="0 0 24 24"
    >
      {SHAPES[tone]}
    </svg>
  );
}
