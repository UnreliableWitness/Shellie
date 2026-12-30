import type { Rect } from './layout';
import type { Lid, Pane, Tone } from './scene';

/** The routes are read from closest by, so they are drawn largest. */
const WIDTH = { routes: 1200, other: 640 };
/** Of the sheets with figures; the words of the others are in its measure. */
const lidWidth = (look: Pane['look']): number =>
  look === 'routes' ? WIDTH.routes : WIDTH.other;
export const lidSize = (
  look: Pane['look'],
  [, , w, h]: Rect,
): [number, number] => {
  const width = lidWidth(look);
  return [width, Math.round((width * h) / w)];
};

const TONES: Record<Tone, string> = {
  plain: '#c9ced4',
  dim: '#9aa3ad',
  good: '#8bd97c',
  wait: '#f2c94c',
  bad: '#ff8d95',
};
const NAME = '#f4f2ee';

type Context = CanvasRenderingContext2D;

/** `text` with "…" at its end when it is wider than `most`. */
function fit(g: Context, text: string, most: number): string {
  if (g.measureText(text).width <= most) return text;
  let [a, b] = [0, text.length];
  while (a < b) {
    const m = (a + b + 1) >> 1;
    if (g.measureText(`${text.slice(0, m)}…`).width <= most) a = m;
    else b = m - 1;
  }
  return `${text.slice(0, a).trimEnd()}…`;
}

/** A name on at most two lines, cut where names are made of parts. */
function twoLines(g: Context, name: string, most: number): string[] {
  if (g.measureText(name).width <= most) return [name];
  const parts = name.split(/(?<=[-_./\s])/);
  let first = '';
  while (parts.length > 1 && g.measureText(first + parts[0]).width <= most)
    first += parts.shift()!;
  return first
    ? [first.trimEnd(), fit(g, parts.join(''), most)]
    : [fit(g, name, most)];
}

/** The words of a sheet over a service, a system, a block, or beside the blocks. */
export function drawLid(
  canvas: HTMLCanvasElement,
  lid: Lid,
  o: { look: Pane['look']; name: string | null; isBad: boolean; font: string },
): void {
  const g = canvas.getContext('2d');
  if (!g) return;
  const w = canvas.width;
  const h = canvas.height;
  g.textAlign = 'left';
  g.fillStyle = o.isBad ? '#3a171b' : '#17191c';
  g.fillRect(0, 0, w, h);
  if (o.look === 'routes') return drawRoutes(g, lid, o, w, h);
  if (o.look === 'small') {
    g.font = `500 84px ${o.font}`;
    g.fillStyle = NAME;
    const name = twoLines(g, o.name ?? '', w - 72);
    name.forEach((line, i) => g.fillText(line, 36, 118 + i * 96));
    g.font = `400 66px ${o.font}`;
    lid.rows.forEach((r, i) => {
      g.fillStyle = TONES[r.tone];
      g.fillText(fit(g, r.text, w - 72), 36, 118 + name.length * 96 + i * 78);
    });
    return;
  }
  const hasName = o.name !== null;
  const isService = o.look === 'service';
  let y = 176;
  if (o.name !== null) {
    g.font = `500 ${isService ? 60 : 56}px ${o.font}`;
    g.fillStyle = NAME;
    g.fillText(fit(g, o.name, w - 72), 36, 80);
    y = isService ? 240 : 200;
  }
  if (lid.big === '' && lid.unit) {
    g.font = `400 48px ${o.font}`;
    g.fillStyle = '#b9c0c8';
    y = 160;
    g.fillText(lid.unit, 36, y, w - 72);
  } else {
    g.fillStyle = 'white';
    g.font = `300 ${hasName ? 120 : 150}px ${o.font}`;
    g.fillText(lid.big, 36, y);
    const wide = g.measureText(lid.big).width;
    g.font = `400 46px ${o.font}`;
    g.fillStyle = '#b9c0c8';
    g.fillText(lid.unit, 54 + wide, y, w - wide - 80);
  }
  g.font = `400 42px ${o.font}`;
  lid.rows.forEach((r, i) => {
    g.fillStyle = TONES[r.tone];
    g.fillText(r.text, 36, (hasName ? y + 66 : y + 76) + i * 60, w - 60);
  });
}

/** A line each: the route, its figures, and how much of all it is. */
function drawRoutes(
  g: Context,
  lid: Lid,
  o: { name: string | null; font: string },
  w: number,
  h: number,
): void {
  const list = lid.routes ?? [];
  g.font = `500 44px ${o.font}`;
  g.fillStyle = NAME;
  g.fillText(fit(g, `${o.name}: its routes`, w - 96), 48, 74);
  const foot = lid.rows.length > 0 ? 56 : 16;
  const step = Math.min(120, (h - 112 - foot) / Math.max(1, list.length));
  const size = Math.min(34, step * 0.44);
  list.forEach((r, i) => {
    const y = 112 + i * step;
    g.fillStyle = r.tone === 'bad' ? '#7c2a33' : '#2b3947';
    g.fillRect(48, y + step * 0.68, (w - 96) * r.share, step * 0.12);
    g.font = `400 ${size}px ${o.font}`;
    g.fillStyle = TONES[r.tone];
    const wide = g.measureText(r.text).width;
    g.fillText(r.text, w - 48 - wide, y + step * 0.5);
    g.font = `500 ${size}px ${o.font}`;
    g.fillStyle = r.tone === 'dim' ? TONES.dim : NAME;
    g.fillText(fit(g, r.name, w - 140 - wide), 48, y + step * 0.5);
  });
  g.font = `400 30px ${o.font}`;
  lid.rows.forEach((r) => {
    g.fillStyle = TONES[r.tone];
    g.fillText(r.text, 48, h - 28, w - 96);
  });
}
