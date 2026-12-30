import { BUDGETS } from '../../../shared/budget';
import { andList } from '../../../shared/text';
import { shortDate } from '../../../shared/time';
import {
  type UnattendedView,
  type UsedUpBudget,
  vendorOfModel,
} from '../../../shared/unattended';
import { eur } from '../../format';

/** What unattended work may still spend: "About €16 more by 31 Dec, at most €48". */
export function forecastWords(v: UnattendedView): string {
  const by = `by ${shortDate(v.until)}`;
  if (v.aboutEur !== null)
    return v.atMostEur === null
      ? `About ${eur(v.aboutEur)} more ${by}`
      : `About ${eur(v.aboutEur)} more ${by}, at most ${eur(v.atMostEur)}`;
  return v.atMostEur === null
    ? 'Too little use so far for a forecast'
    : `At most ${eur(v.atMostEur)} more ${by}`;
}

/** Why there is no "at most"; null when there is one. */
export function noLimitWords(v: UnattendedView): string | null {
  const names = (why: 'none' | 'no-price') =>
    v.noLimit.filter((x) => x.why === why).map((x) => x.name);
  const none = names('none');
  const unpriced = names('no-price');
  const parts = [
    ...(none.length ? [`there is no daily limit on ${andList(none)}`] : []),
    ...(unpriced.length
      ? [
          `the limit on ${andList(unpriced)} is in tokens, without a known price yet`,
        ]
      : []),
  ];
  return parts.length ? `No “at most”: ${parts.join(', and ')}.` : null;
}

/** What a used-up budget does to unattended work. */
export const usedUpWords = (b: UsedUpBudget): string =>
  b.goesOn
    ? `The ${BUDGETS[b.vendor].name} budget is used up. Unattended work goes on until ${shortDate(b.nextDay)}, because you let it.`
    : `The ${BUDGETS[b.vendor].name} budget is used up, so unattended work on it waits until ${shortDate(b.nextDay)}.`;

/** The monthly budget a model is paid from, by name when that is known. */
export const budgetName = (model: string | null): string => {
  const v = vendorOfModel(model);
  return v ? `${BUDGETS[v].name} budget` : 'monthly budget';
};
