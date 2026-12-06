import { botCostSending } from './serverRecord';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Attribution, CostRecord } from '../../shared/ledger';
import { serverRecord } from './serverRecord';

const rec = (attribution: Attribution) =>
  ({ id: 'oc:1', costEur: 0.1, billable: true, attribution }) as CostRecord;
const bot = (o: Partial<Extract<Attribution, { level: 'bot' }>> = {}) =>
  rec({
    level: 'bot',
    organization: 'https://dev.azure.com/acme',
    project: 'Shop',
    bot: 'triage',
    workItemId: 412,
    workItemTitle: 'Export fails',
    ...o,
  });

describe('serverRecord', () => {
  // Bot cost is held back from the server for now; these tests are of the sending itself.
  beforeEach(() => {
    botCostSending.on = true;
  });
  afterEach(() => {
    botCostSending.on = false;
  });
  it('a bot run on a work item is sent as that work item’s cost', () => {
    expect(serverRecord(bot())).toEqual({
      ...bot(),
      attribution: {
        level: 'task',
        taskId: 'bot:triage:412',
        organization: 'https://dev.azure.com/acme',
        project: 'Shop',
        workItemId: 412,
        workItemTitle: 'Export fails',
        workItemType: null,
        repo: '',
      },
    });
  });

  it('a bot run with no work item (a pull request or a build) is sent as its project’s overhead', () => {
    expect(
      serverRecord(bot({ workItemId: null, workItemTitle: null }))?.attribution,
    ).toEqual({
      level: 'repo',
      organization: 'https://dev.azure.com/acme',
      project: 'Shop',
      repo: '',
    });
  });

  it('a bot record whose connection is gone or whose run is not known is not sent yet', () => {
    expect(serverRecord(bot({ organization: '', project: '' }))).toBeNull();
    expect(serverRecord(bot({ bot: '' }))).toBeNull();
  });

  it('brain and dream records are never sent; the others go as they are', () => {
    expect(serverRecord(rec({ level: 'dream', repo: 'web' }))).toBeNull();
    expect(
      serverRecord(
        rec({ level: 'brain', brainId: 'b', organization: 'o', project: 'p' }),
      ),
    ).toBeNull();
    const none = rec({ level: 'none' });
    expect(serverRecord(none)).toBe(none);
  });

  it('holds every bot record back while the switch is off, and sends the rest', () => {
    botCostSending.on = false;
    const bot = {
      id: 'oc:9',
      attribution: {
        level: 'bot',
        organization: 'https://dev.azure.com/acme',
        project: 'Fenix',
        bot: 'triage',
        workItemId: 7,
        workItemTitle: 'Export fails',
      },
    } as never;
    expect(serverRecord(bot)).toBeNull();
    const task = { id: 'cc:1', attribution: { level: 'none' } } as never;
    expect(serverRecord(task)).toBe(task);
  });
});
