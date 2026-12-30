/** The small words the views share. */

/** A `yyyy-mm-dd` day (or a timestamp) as "4 Nov"; the text as it is when it is not a day. */
export function shortDay(day: string | null): string {
  if (!day) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  if (!m) return day;
  return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
  });
}

/** Minutes as "50 min" or "1 h 50 min". */
export function duration(minutes: number): string {
  const all = Math.max(0, Math.round(minutes));
  const h = Math.floor(all / 60);
  const m = all % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}
