import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

const CacheSchema = z.object({
  models: z.array(
    z.object({ slug: z.string(), visibility: z.string().optional() }),
  ),
});

/** The models Codex offers, as it last wrote them down itself; null when it never did, or not readably. */
export async function codexModels(home: string): Promise<string[] | null> {
  try {
    const { models } = CacheSchema.parse(
      JSON.parse(await readFile(path.join(home, 'models_cache.json'), 'utf8')),
    );
    const list = models
      .filter((m) => m.visibility !== 'hide')
      .map((m) => m.slug);
    return list.length > 0 ? list : null;
  } catch {
    return null;
  }
}
