/** How long the keeper waits before it redoes another machine's lost work: redone work costs money. */

const DAY_MS = 24 * 60 * 60 * 1000;

/** `from` plus 24 hours, not counting Saturday and Sunday in local time. Fri 15:00 → Mon 15:00; Sat 10:00 → Tue 00:00. */
export function afterWorkingDay(from: Date): Date {
  let left = DAY_MS;
  for (let at = from; ;) {
    const midnight = new Date(
      at.getFullYear(),
      at.getMonth(),
      at.getDate() + 1,
    );
    if (at.getDay() !== 0 && at.getDay() !== 6) {
      const span = midnight.getTime() - at.getTime();
      if (left <= span) return new Date(at.getTime() + left);
      left -= span;
    }
    at = midnight;
  }
}
