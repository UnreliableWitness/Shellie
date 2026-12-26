import { botAgentOf, isBotModel } from '../../shared/agentModel';
import { agentReady, brainLimitOf, type Brain } from '../../shared/brain';
import { workModel, type BrainWork } from '../../shared/brainWork';
import type { BudgetStop } from '../../shared/unattended';

/**
 * The second model of the brain for a kind of work, and the first it stands in for; null while it may not run: a
 * budget holds it too, or the brain's skills do not fit its agent.
 */
export function secondOf(
  b: Pick<Brain, 'options' | 'templatesVersion'>,
  work: BrainWork,
  budgetStops: (model: string) => BudgetStop | null,
  priced: (model: string) => boolean = () => true,
): { of: string | null; by: string } | null {
  const by = b.options.secondModel;
  if (!by || !isBotModel(by) || budgetStops(by)) return null;
  // A limit in euros cannot count a model without a price.
  if (brainLimitOf(b.options).kind === 'eur' && !priced(by)) return null;
  const agent = botAgentOf(by);
  return agentReady({ ...b, options: { ...b.options, agent } })
    ? { of: workModel(b.options, work), by }
    : null;
}
