import type { Rect } from './layout';
import type { Lid, Tone } from './scene';

export const LID_WIDTH = 640;
export const lidHeight = ([, , w, h]: Rect): number =>
  Math.round((LID_WIDTH * h) / w);

const TONES: Record<Tone, string> = {
  plain: '#c9ced4',
  dim: '#9aa3ad',
  good: '#8bd97c',
  wait: '#f2c94c',
  bad: '#ff8d95',
};

/** The figures that lie over a block, or a card beside the blocks (with its name). */
export function drawLid(
  canvas: HTMLCanvasElement,
  lid: Lid,
  o: { name: string | null; isBad: boolean; font: string },
): void {
  const g = canvas.getContext('2d');
  if (!g) return;
  const w = canvas.width;
  g.fillStyle = o.isBad ? '#3a171b' : '#17191c';
  g.fillRect(0, 0, w, canvas.height);
  const isCard = o.name !== null;
  if (o.name !== null) {
    g.font = `500 56px ${o.font}`;
    g.fillStyle = '#f4f2ee';
    g.fillText(o.name, 36, 74, w - 60);
  }
  const y = isCard ? 200 : 176;
  g.fillStyle = 'white';
  g.font = `300 ${isCard ? 120 : 150}px ${o.font}`;
  g.fillText(lid.big, 36, y);
  const wide = g.measureText(lid.big).width;
  g.font = `400 46px ${o.font}`;
  g.fillStyle = '#b9c0c8';
  g.fillText(lid.unit, 54 + wide, y, w - wide - 80);
  g.font = `400 42px ${o.font}`;
  lid.rows.forEach((r, i) => {
    g.fillStyle = TONES[r.tone];
    g.fillText(r.text, 36, isCard ? y + 66 + i * 56 : y + 76 + i * 62, w - 60);
  });
}
