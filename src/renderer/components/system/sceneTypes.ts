/** What the map shows of one level: the boxes of its parts and the lines of the flows between them. */
export type SceneBox = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  /** Under the title: its kind, or what it is called in the chosen environment. */
  subtitle: string;
  /** Its colour (by kind), as `#rrggbb`. */
  color: string;
  /** Deduced, not stated: drawn dashed. */
  inferred: boolean;
  /** Known not to exist in the chosen environment. */
  faded: boolean;
  selected: boolean;
  /** It has parts: it can be opened. */
  opens: boolean;
};
export type SceneRoute = {
  id: string;
  from: string;
  to: string;
  points: [number, number][];
  /** What travels, for the label on the line. */
  label: string | null;
  inferred: boolean;
  selected: boolean;
};
export type SceneView = {
  /** The part that is open; null at the top. Another level moves the camera. */
  level: string | null;
  boxes: SceneBox[];
  routes: SceneRoute[];
};
export type ScenePick = { kind: 'component' | 'flow'; id: string } | null;
export type SceneHandlers = {
  /** A box or a line was clicked; null: the empty map. */
  onPick: (pick: ScenePick) => void;
  /** A box was double clicked: look inside. */
  onOpen: (id: string) => void;
  /** The graphics context is gone: show the flat map. */
  onLost: () => void;
};
export type SceneTheme = {
  light: boolean;
  background: string;
  card: string;
  text: string;
  muted: string;
  line: string;
  accent: string;
};
