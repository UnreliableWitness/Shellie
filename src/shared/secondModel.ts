import type { BudgetStop } from './unattended';

/** On a run that went to the second model: the first one, and what of its budget was used. */
export type Instead = { of: string | null; why: BudgetStop };

/** Why a run went to the second model, for its page. */
export const insteadWords = (i: Instead, name: (model: string) => string) => {
  const first = i.of ? name(i.of) : 'the first one';
  return i.why === 'plan'
    ? `On its second model, because ${first} had reached its plan’s limit`
    : `On its second model, because ${
        i.why === 'month'
          ? 'the monthly budget'
          : 'today’s share of the monthly budget'
      } of ${first} was used`;
};
