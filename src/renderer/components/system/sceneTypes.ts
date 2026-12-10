import type { Tone } from './systemWords';

/** A part as the map draws it. */
export type SceneBox = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  subtitle: string;
  /** Its kind as its page writes it: the drawing. */
  kind: string | null;
  /** Its kind's family: the colour. */
  tone: Tone;
  inferred: boolean;
  /** Not in the environment shown. */
  faded: boolean;
  selected: boolean;
  /** Not a part of the level shown: something its parts send to or get from. */
  outside: boolean;
};
/** A flow as the map draws it: corners from the sending box to the receiving one. */
export type SceneRoute = {
  id: string;
  from: string;
  to: string;
  points: [number, number][];
  label: string;
  inferred: boolean;
  selected: boolean;
};
export type SceneView = {
  level: string | null;
  /** Inside a block: what the frame around its parts says. */
  frame: string | null;
  boxes: SceneBox[];
  routes: SceneRoute[];
};
export type ScenePick =
  | { kind: 'component'; id: string }
  | { kind: 'flow'; id: string }
  | null;
export type SceneHandlers = {
  onPick: (pick: ScenePick) => void;
  /** A box opened (double click): look inside it. */
  onOpen: (id: string) => void;
};
