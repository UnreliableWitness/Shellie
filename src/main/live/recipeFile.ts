import {
  LIVE_STEPS_FILE,
  recipeOf,
  type LiveRecipe,
} from '../../shared/liveSteps';
import { absPath } from '../brain/paths';
import { readJson } from '../fsRetry';

/** The design in the brain; null when there is none, or it does not fit. */
export async function readRecipe(brainDir: string): Promise<LiveRecipe | null> {
  return recipeOf(
    await readJson(absPath(brainDir, LIVE_STEPS_FILE)).catch(() => null),
    null,
  );
}

/** The kept design two computers changed at once: the newest, and one that was kept above one that was taken off. */
export function mergeRecipes(
  ours: string | null,
  theirs: string | null,
): string | null {
  const at = (text: string | null) => {
    try {
      return recipeOf(JSON.parse(text ?? 'null'), null)?.at ?? '';
    } catch {
      return '';
    }
  };
  return at(ours) > at(theirs) ? ours : (theirs ?? ours);
}
