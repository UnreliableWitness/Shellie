import { describe, expect, it } from 'vitest';
import { azRunner } from '../../brain/azure/az';
import { createPlatform } from '../../platform';
import { LOOK_QUESTIONS, LookAskSchema, logsOf, readLog } from './azureLook';

/**
 * Reads a real Application Insights with the sign-in of this computer; it only reads. Never part of the suite:
 *
 *   SHELLIE_REAL_LOOK=<subscription id>/<resource group> npx vitest run src/main/bots/look/realLook.test.ts
 */
const [SUB, GROUP] = (process.env.SHELLIE_REAL_LOOK ?? '').split('/');

describe.skipIf(!GROUP)('a real log', () => {
  it('answers each question', async () => {
    const run = azRunner(createPlatform());
    const [log] = await logsOf(run, {
      name: 'real',
      subscriptionId: SUB,
      subscriptionName: '',
      resourceGroups: [GROUP],
    });
    expect(log).toBeDefined();
    for (const question of LOOK_QUESTIONS) {
      const began = Date.now();
      const said = await readLog(
        { run, fetcher: fetch },
        SUB,
        log,
        LookAskSchema.parse({ log: log.name, question, hours: 336 }),
      );
      console.log(`${Date.now() - began} ms\n${said}`);
      expect(said).toContain(question);
    }
  }, 120_000);
});
