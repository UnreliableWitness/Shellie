import fsp from 'node:fs/promises';
import path from 'node:path';
import { ontologyFiles } from '../brain/ontology/modules';
import { relatedFor } from '../brain/ontology/related';

/** Copies the `.md` files of `from`, folders and all, to `to`; a folder that cannot be read is skipped. */
export async function copyMarkdown(from: string, to: string): Promise<void> {
  const entries = await fsp
    .readdir(from, { withFileTypes: true })
    .catch(() => []);
  for (const e of entries) {
    const src = path.join(from, e.name);
    const dest = path.join(to, e.name);
    if (e.isDirectory()) await copyMarkdown(src, dest);
    else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
      await fsp.mkdir(to, { recursive: true });
      await fsp.copyFile(src, dest);
    }
  }
}

/** What of the brain a run folder holds beyond `index.md` and `wiki/`. */
export type BrainFiles = { ontology: boolean; related: boolean };

/** A bot that does not read the brain. */
export const NO_BRAIN_FILES: BrainFiles = { ontology: false, related: false };

/**
 * Lays the brain in `dest` for a bot: `index.md`, `wiki/**.md`, `ontology/*.yaml`, and `related.md` (the pages
 * closest to the work described by `texts`). `prefix` is how the agent names `dest` from where it stands (`brain/`).
 * A copy that fails is skipped; the list never fails or blocks a run.
 */
export async function placeBrain(o: {
  brainDir: string;
  dest: string;
  texts: string[];
  prefix: string;
}): Promise<BrainFiles> {
  await fsp.mkdir(o.dest, { recursive: true });
  await fsp
    .copyFile(path.join(o.brainDir, 'index.md'), path.join(o.dest, 'index.md'))
    .catch(() => undefined);
  await copyMarkdown(path.join(o.brainDir, 'wiki'), path.join(o.dest, 'wiki'));

  let ontology = false;
  const names = await ontologyFiles(o.brainDir).catch(() => [] as string[]);
  for (const name of names) {
    try {
      await fsp.mkdir(path.join(o.dest, 'ontology'), { recursive: true });
      await fsp.copyFile(
        path.join(o.brainDir, 'ontology', name),
        path.join(o.dest, 'ontology', name),
      );
      ontology = true;
    } catch {
      // Skipped, as index.md is.
    }
  }

  let related = false;
  const { text } = await relatedFor(o.brainDir, o.texts, o.prefix);
  if (text.trim() !== '') {
    try {
      await fsp.writeFile(
        path.join(o.dest, 'related.md'),
        `# The brain pages closest to this work\n\n${text}`,
      );
      related = true;
    } catch {
      // Skipped.
    }
  }
  return { ontology, related };
}

/**
 * The prompt's line(s) about the brain, as one list item starting with `- `. `startAtIndex` is false for a prompt
 * that never said to start at the index.
 */
export function brainReading(
  prefix: string,
  files: BrainFiles,
  startAtIndex = true,
): string {
  const head = `- \`${prefix}index.md\` and \`${prefix}wiki/\`: what the team knows and decided.`;
  const start = files.related
    ? ` Start at \`${prefix}related.md\`: the pages closest to this work and what is connected to them.${startAtIndex ? ' Then the index.' : ''}`
    : startAtIndex
      ? ' Start at the index.'
      : '';
  const kinds = files.ontology
    ? ` The pages' front matter carries kinds and named connections; \`${prefix}ontology/\` says what each means.`
    : '';
  return `${head}${start}${kinds}`;
}

/** The first `n` lines of a text: what describes the work to the list of pages. */
export const firstLines = (text: string, n = 200): string =>
  text.split('\n').slice(0, n).join('\n');
