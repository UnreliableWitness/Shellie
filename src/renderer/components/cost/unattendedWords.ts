import type { Vendor } from '../../../shared/budget';
import type { UnattendedView, UsedUpBudget } from '../../../shared/unattended';
import { eur } from '../../format';

export const VENDOR_NAMES: Record<Vendor, string> = {
  claude: 'Claude',
  copilot: 'Copilot',
};

/** "31 Dec". */
export const shortDay = (day: string): string =>
  new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
  });

/** What unattended work may still spend: "About €16 more by 31 Dec, at most €48". */
export function forecastWords(v: UnattendedView): string {
  const by = `by ${shortDay(v.until)}`;
  if (v.aboutEur !== null)
    return v.atMostEur === null
      ? `About ${eur(v.aboutEur)} more ${by}`
      : `About ${eur(v.aboutEur)} more ${by}, at most ${eur(v.atMostEur)}`;
  return v.atMostEur === null
    ? 'Too little use so far for a forecast'
    : `At most ${eur(v.atMostEur)} more ${by}`;
}

const list = (names: string[]): string =>
  names.length < 2
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** Why there is no "at most"; null when there is one. */
export function noLimitWords(v: UnattendedView): string | null {
  const names = (why: 'none' | 'no-price') =>
    v.noLimit.filter((x) => x.why === why).map((x) => x.name);
  const none = names('none');
  const unpriced = names('no-price');
  const parts = [
    ...(none.length ? [`there is no daily limit on ${list(none)}`] : []),
    ...(unpriced.length
      ? [
          `the limit on ${list(unpriced)} is in tokens, without a known price yet`,
        ]
      : []),
  ];
  return parts.length ? `No “at most”: ${parts.join(', and ')}.` : null;
}

/** What a used-up budget does to unattended work. */
export const usedUpWords = (b: UsedUpBudget): string =>
  b.goesOn
    ? `The ${VENDOR_NAMES[b.vendor]} budget is used up. Unattended work goes on until ${shortDay(b.nextDay)}, because you let it.`
    : `The ${VENDOR_NAMES[b.vendor]} budget is used up, so unattended work on it waits until ${shortDay(b.nextDay)}.`;
