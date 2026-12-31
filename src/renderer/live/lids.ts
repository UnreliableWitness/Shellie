import type { Rect } from './layout';
import type { SystemKind } from '../../shared/running';
import type { Lid, Pane, Tone } from './scene';

/** The routes are read from closest by, so they are drawn largest. */
export const lidSize = (
  look: Pane['look'],
  [, , w, h]: Rect,
): [number, number] => {
  const width = look === 'routes' ? 1200 : 640;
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
/** The side of a service: how it goes, seen from afar. */
const STRIPES: Record<Tone, string> = { ...TONES, plain: '#4fb3d9' };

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

/** What kind of system it is, in lines. */
function drawIcon(
  g: Context,
  kind: SystemKind,
  x: number,
  y: number,
  size: number,
): void {
  const path = new Path2D(ICONS[kind]);
  g.save();
  g.translate(x, y);
  g.scale(size / 24, size / 24);
  g.lineWidth = 1.5;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = '#a99cf0';
  g.stroke(path);
  g.restore();
}
/** On a square of 24. */
const ICONS: Record<SystemKind, string> = {
  database:
    'M4 6c0-4 16-4 16 0s-16 4-16 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0',
  cache: 'M13 2 5 14h6l-1 8 9-13h-7z',
  queue: 'M3 7h4v10H3zM10 7h4v10h-4zM17 7h4v10h-4z',
  storage: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',
  'key vault': 'M12 9a4 4 0 1 1-8 0 4 4 0 0 1 8 0M11 12l9 9M16 17l3-3',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6',
  'AI model': 'M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z',
  'app without a log': 'M4 4h16v16H4zM4 9h16',
  'Azure resource': 'M12 2l9 5v10l-9 5-9-5V7z',
  'outside system':
    'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18',
};

/** The words of a sheet over a service, a system, a block, or beside the blocks. */
export function drawLid(
  canvas: HTMLCanvasElement,
  lid: Lid,
  o: { look: Pane['look']; name: string | null; font: string },
): void {
  const g = canvas.getContext('2d');
  if (!g) return;
  const w = canvas.width;
  const h = canvas.height;
  g.textAlign = 'left';
  g.fillStyle = lid.isBad ? '#34131a' : '#0f161c';
  g.fillRect(0, 0, w, h);
  if (o.look === 'routes') return drawRoutes(g, lid, o, w, h);
  if (o.look === 'step') return drawStep(g, lid, o, w, h);
  if (o.look === 'small') {
    if (lid.icon) drawIcon(g, lid.icon, w - 150, h - 146, 104);
    g.font = `500 88px ${o.font}`;
    g.fillStyle = NAME;
    const name = twoLines(g, o.name ?? '', w - 72);
    name.forEach((line, i) => g.fillText(line, 36, 118 + i * 96));
    g.font = `400 66px ${o.font}`;
    lid.rows.forEach((r, i) => {
      g.fillStyle = TONES[r.tone];
      g.fillText(fit(g, r.text, w - 210), 36, 118 + name.length * 96 + i * 78);
    });
    return;
  }
  const hasName = o.name !== null;
  const isService = o.look === 'service';
  if (isService) {
    g.fillStyle = STRIPES[lid.isBad ? 'bad' : (lid.stripe ?? 'plain')];
    g.fillRect(0, 0, 14, h);
  }
  let y = 176;
  if (o.name !== null) {
    g.font = `500 ${isService ? 74 : 56}px ${o.font}`;
    g.fillStyle = NAME;
    g.fillText(fit(g, o.name, w - 72), 36, isService ? 92 : 80);
    y = isService ? 238 : 200;
    if (lid.under) {
      g.font = `400 34px ${o.font}`;
      g.fillStyle = TONES.dim;
      g.fillText(fit(g, lid.under, w - 72), 36, 134);
      y = 262;
    }
  }
  if (lid.big === '' && lid.unit) {
    g.font = `400 48px ${o.font}`;
    g.fillStyle = '#b9c0c8';
    y = lid.under ? 206 : 176;
    g.fillText(lid.unit, 36, y, w - 72);
  } else {
    g.fillStyle = 'white';
    g.font = `300 ${isService ? 156 : hasName ? 120 : 150}px ${o.font}`;
    g.fillText(lid.big, 36, y);
    const wide = g.measureText(lid.big).width;
    g.font = `400 46px ${o.font}`;
    g.fillStyle = '#b9c0c8';
    g.fillText(lid.unit, 54 + wide, y, w - wide - 80);
  }
  g.font = `400 ${isService ? 48 : 42}px ${o.font}`;
  lid.rows.forEach((r, i) => {
    g.fillStyle = TONES[r.tone];
    g.fillText(
      r.text,
      36,
      y + (isService ? 68 : hasName ? 66 : 76) + i * 60,
      w - 60,
    );
  });
}

/** A step: its name, how much it is used, what is wrong with it or what it is. */
function drawStep(
  g: Context,
  lid: Lid,
  o: { name: string | null; font: string },
  w: number,
  h: number,
): void {
  g.fillStyle = STRIPES[lid.isBad ? 'bad' : (lid.stripe ?? 'plain')];
  g.fillRect(0, 0, w, 14);
  g.font = `600 72px ${o.font}`;
  g.fillStyle = lid.stripe === 'dim' ? TONES.dim : NAME;
  g.fillText(fit(g, o.name ?? '', w - 72), 36, 98);
  let y = 168;
  if (lid.big) {
    g.font = `300 104px ${o.font}`;
    g.fillStyle = 'white';
    y = 204;
    g.fillText(lid.big, 36, y);
    const wide = g.measureText(lid.big).width;
    g.font = `400 42px ${o.font}`;
    g.fillStyle = '#b9c0c8';
    g.fillText(lid.unit, 54 + wide, y, w - wide - 80);
    y += 62;
  }
  g.font = `400 40px ${o.font}`;
  for (const r of lid.rows) {
    g.fillStyle = TONES[r.tone];
    for (const line of wrapped(g, r.text, w - 72, 2)) {
      if (y > h - 14) return;
      g.fillText(line, 36, y);
      y += 48;
    }
  }
}

/** Words on so many lines at most, the last one cut. */
function wrapped(
  g: Context,
  text: string,
  most: number,
  lines: number,
): string[] {
  const words = text.split(' ');
  const out: string[] = [];
  while (words.length > 0 && out.length < lines - 1) {
    let line = words.shift()!;
    while (
      words.length > 0 &&
      g.measureText(`${line} ${words[0]}`).width <= most
    )
      line += ` ${words.shift()!}`;
    out.push(fit(g, line, most));
  }
  return words.length > 0 ? [...out, fit(g, words.join(' '), most)] : out;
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
