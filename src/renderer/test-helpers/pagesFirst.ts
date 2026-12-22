import { beforeAll } from 'vitest';
import { loadPages } from '../pagesLoader';

/**
 * For a test file that renders the whole shell (`Shell`, `App`): the pages are there before its first test, as they are
 * in the app a moment after the launch. Here each of their files is compiled on demand, which on a busy CI runner takes
 * longer than a test may wait. Import it for its effect.
 */
beforeAll(() => loadPages(), 60_000);
