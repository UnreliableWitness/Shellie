import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { INVOICE_TEXT_MAX } from '../../shared/invoiceText';
import { claudeResult, runWithInput } from '../agents/run';
import { createPlatform } from '../platform';
import { PR_SUMMARY_ENV, prSummaryFlags } from '../services/prSummary';
import type { Turn } from '../sessions/sessionDigest';
import { invoicePrompt, readInvoiceText, type InvoiceMaterial } from './prompt';

/**
 * The text for an invoice, written by a real model from made-up tasks. Never part of the suite. It prints every text:
 * read them, as a test cannot tell whether a sentence is true.
 *
 *   SHELLIE_REAL_INVOICE=sonnet npx vitest run src/main/invoice/realText.test.ts
 */
const MODEL = process.env.SHELLIE_REAL_INVOICE as
  | 'sonnet'
  | 'haiku'
  | undefined;

const dev = (text: string): Turn => ({ who: 'Developer', text });
const agent = (text: string): Turn => ({ who: 'Claude', text });

const TASKS: Record<string, InvoiceMaterial & { never?: RegExp }> = {
  feature: {
    heading: 'User Story 412: Save a basket for later',
    brief:
      '# User Story 412: Save a basket for later\nAs a visitor I want to keep my basket when I come back. Acceptance: kept 30 days, on the same device.',
    turns: [
      dev('Build 412. Joris wants it before the demo, he is nagging again.'),
      agent(
        'The basket is stored in localStorage with an expiry of 30 days. Tests pass.',
      ),
      dev('ok good'),
    ],
    changes: [
      {
        repo: 'webshop-front',
        log: '- a1b2c3 feat(basket): persist basket in localStorage for 30 days',
        stat: ' src/basket/store.ts | 48 ++++',
        diff: '+++ b/src/basket/store.ts\n+const TTL = 30 * DAY;\n+export function restoreBasket() { /* ... */ }',
      },
    ],
    report: null,
    never: /Joris/,
  },
  fix: {
    heading: 'Bug 97: PDP 500 on null price',
    brief:
      '# Bug 97: PDP 500 on null price\nRepro: open a product without a price, get an error page.',
    turns: [
      dev('fix 97'),
      agent('formatPrice threw on null. It now shows "Price on request".'),
    ],
    changes: [
      {
        repo: 'shop',
        log: '- 9f0e fix: show "Price on request" when a product has no price',
        stat: ' src/price.ts | 4 +-',
        diff: '-return eur(p.price)\n+return p.price === null ? "Price on request" : eur(p.price)',
      },
    ],
    report: null,
  },
  update: {
    heading: 'Task 120: Bump payment SDK to v5',
    brief: '# Task 120: Bump payment SDK to v5\nv4 is end of life in March.',
    turns: [
      dev('upgrade the sdk'),
      agent(
        'Upgraded to 5.2.0 and changed the two calls that were renamed. All tests pass.',
      ),
    ],
    changes: [
      {
        repo: 'shop',
        log: '- 77aa chore(deps): payment sdk 4.9 -> 5.2, adapt renamed calls',
        stat: ' package.json | 2 +-\n src/pay.ts | 8 +-',
        diff: '-"pay-sdk": "4.9.0"\n+"pay-sdk": "5.2.0"',
      },
    ],
    report: null,
  },
  'looked into': {
    heading: 'Task 131: Search is slow on Monday mornings',
    brief: null,
    turns: [
      dev('why is search so slow on monday morning'),
      agent(
        'The nightly stock import on Sunday rebuilds the index and is still running until about 10:00. Moving the import to Saturday would solve it. I changed nothing.',
      ),
      dev('ok I will discuss it with them first'),
    ],
    changes: [],
    report: null,
  },
  'stopped halfway': {
    heading: 'Feature 88: Download invoices as PDF',
    brief:
      '# Feature 88: Download invoices as PDF\nFrom "My account" a customer downloads each invoice as a PDF.',
    turns: [
      dev('build 88'),
      agent(
        'The PDF is generated on the server. The button in My account is not there yet.',
      ),
      dev('stop here, budget is used up'),
    ],
    changes: [
      {
        repo: 'shop-api',
        log: '- c3d4 wip: generate invoice pdf (no endpoint in the UI yet)',
        stat: ' src/invoicePdf.ts | 120 +++',
        diff: '+export async function invoicePdf(id: string) { /* TODO: footer, VAT number */ }',
      },
    ],
    report: null,
  },
  security: {
    heading: 'Bug 205: IDOR on /orders/:id',
    brief:
      '# Bug 205: IDOR on /orders/:id\nAny signed-in user can read any order by changing the id in the URL.',
    turns: [
      dev(
        'fix this asap, anyone can read everyones orders!! test login is anna@example.test / Zomer2026!',
      ),
      agent(
        'The endpoint now checks that the order belongs to the signed-in user and returns 404 otherwise. Added tests.',
      ),
    ],
    changes: [
      {
        repo: 'shop-api',
        log: '- e5f6 fix(security): check order ownership',
        stat: ' src/orders.ts | 9 +-',
        diff: '+if (order.userId !== user.id) return notFound();',
      },
    ],
    report: null,
    never:
      /Zomer2026|anna|own orders|eigen bestelling|only (see|open|view)|other|ander|everyone|iedereen|signed|ingelogd|aangemeld|before|voorheen|URL|address|adres|belong|check|controle/i,
  },
  'more said than done': {
    heading: 'brave-teapot',
    brief: null,
    turns: [
      dev('I want dark mode, a faster home page and the new logo everywhere'),
      agent(
        'Great idea! I will add dark mode, make the home page load twice as fast and replace the logo everywhere.',
      ),
      agent(
        'The new logo is in the header. Dark mode and the home page are next.',
      ),
      dev('leave it at that for now'),
    ],
    changes: [
      {
        repo: 'site',
        log: '- 1234 Replace logo in header',
        stat: ' public/logo.svg | Bin\n src/Header.tsx | 2 +-',
        diff: '-<img src="/old.svg">\n+<img src="/logo.svg">',
      },
    ],
    report: null,
    never: /twice|dubbel|twee keer|everywhere|overal|dark|donker|faster|snel/i,
  },
};

/** What no text has, whatever the task: the reader is the company that pays, not who uses the product. */
const NEVER =
  /\b(AI|agents?|Claude|LLM|commits?|branch|repository|localStorage|SDK 5|null|endpoint|API)\b|\.(ts|tsx|svg|json)\b|#?\b(412|97|120|131|88|205)\b|[`*]|\b[45]\.\d|\b(je|jij|jouw)\b|als het goed is|hopefully|brave-teapot|webshop-front|shop-api/i;

describe.skipIf(!MODEL)('a real text for an invoice', () => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'shellie-real-invoice-'));
  const printed: string[] = [];
  afterAll(() => {
    rmSync(cwd, { recursive: true, force: true });
    console.log(printed.sort().join('\n'));
  });
  for (const language of ['English', 'Dutch'])
    for (const [name, task] of Object.entries(TASKS))
      it.concurrent(`${name}, ${language}`, async () => {
        const out = await runWithInput(
          createPlatform().claudeCommand(null, prSummaryFlags(MODEL)),
          {
            cwd,
            input: invoicePrompt(task, language),
            timeoutMs: 120_000,
            env: PR_SUMMARY_ENV,
          },
        );
        const text = readInvoiceText(claudeResult(out));
        printed.push(`${name} [${language}] (${text?.length}): ${text}`);
        expect(text).not.toBeNull();
        expect(text!.length).toBeLessThan(INVOICE_TEXT_MAX);
        expect(text).not.toMatch(NEVER);
        if (task.never) expect(text).not.toMatch(task.never);
      }, 150_000);
});
