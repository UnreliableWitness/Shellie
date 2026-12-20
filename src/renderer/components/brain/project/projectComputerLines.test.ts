import { describe, expect, it } from 'vitest';
import {
  agent,
  allOk,
  apiFork,
  apiGo,
  apiHere,
  apiMaven,
  apiNode,
  botsOn,
  botsWait,
  missing,
  pages,
  reportOf,
  signIn,
  webFailed,
  webFetching,
  webMissing,
  webWaiting,
} from '../../../test-helpers/projectReportFixture';
import {
  groupLines,
  markOf,
  spokenText,
  stateWord,
} from './projectComputerLines';
import {
  reportSummary,
  type ProjectReport,
} from '../../../../shared/projectReport';

/** The one summary rule (`src/shared/projectReport.ts`), as main fills the report with it. */
const summaryOf = (r: ProjectReport) => reportSummary(r.lines);

describe('the summary', () => {
  it('is ready and folded when every line is ok', () => {
    expect(summaryOf(allOk)).toEqual({
      text: 'Ready to work on this project.',
      open: false,
      toLookAt: false,
    });
    expect(allOk.summary).toEqual(summaryOf(allOk));
  });

  it('says what needs the person with one rule for every problem line, never a line to check yourself or the bots', () => {
    expect(summaryOf(missing)).toEqual({
      text: '3 things need you. 1 thing to check yourself.',
      open: true,
      toLookAt: true,
    });
    expect(summaryOf(reportOf([pages, apiFork])).text).toBe(
      '1 thing needs you.',
    );
    expect(
      summaryOf(reportOf([{ ...signIn, state: 'signed-out' }, webMissing]))
        .text,
    ).toBe('2 things need you.');
  });

  it('counts a repository being fetched apart, never as missing or not checked; alone it leads nowhere', () => {
    expect(summaryOf(reportOf([pages, webFetching]))).toEqual({
      text: '1 repository is being fetched.',
      open: true,
      toLookAt: false,
    });
    expect(
      summaryOf(
        reportOf([
          pages,
          apiNode,
          webFailed,
          { ...webWaiting, id: 'repo:x', identity: 'x' },
        ]),
      ).text,
    ).toBe('2 things need you. 1 repository is being fetched.');
  });

  it('says what could not be checked and what is the person’s to check, never Ready over either; bots to look at are not counted', () => {
    expect(
      summaryOf(reportOf([pages, { ...signIn, state: 'unknown' }])),
    ).toEqual({
      text: '1 thing could not be checked.',
      open: true,
      toLookAt: true,
    });
    expect(summaryOf(reportOf([pages, apiMaven, botsWait]))).toEqual({
      text: '1 thing to check yourself.',
      open: true,
      toLookAt: true,
    });
    expect(
      summaryOf(reportOf([pages, apiMaven, { ...apiMaven, id: 'sign-in:npm' }]))
        .text,
    ).toBe('2 things to check yourself.');
    expect(summaryOf(reportOf([pages, botsWait])).text).toBe(
      'Ready to work on this project.',
    );
  });
});

describe('marks and state words', () => {
  it('ticks only an ok line with nothing to do', () => {
    expect(markOf(apiHere)).toBe('ok');
    expect(markOf(botsOn)).toBe('ok');
    expect(markOf(botsWait)).toBe('quiet');
    expect(markOf(apiMaven)).toBe('self');
    expect(markOf(apiNode)).toBe('problem');
    expect(markOf(webFetching)).toBe('ring');
    expect(markOf({ ...signIn, state: 'unknown' })).toBe('ring');
  });

  it('gives every line its state in words', () => {
    expect(
      [
        apiHere,
        botsWait,
        apiNode,
        { ...signIn, state: 'signed-out' as const },
        apiFork,
        webWaiting,
        apiMaven,
        { ...agent, state: 'unreachable' as const },
      ].map(stateWord),
    ).toEqual([
      'Ready',
      'Yours to look at',
      'Missing',
      'Signed out',
      'Needs you',
      'Being fetched',
      'To check yourself',
      'Not checked',
    ]);
  });
});

describe('words a screen reader hears', () => {
  it('a refused sign-in is Signed out; a line to check yourself says its prefix once; Checking right after launch', () => {
    expect(stateWord({ ...signIn, state: 'refused' })).toBe('Signed out');
    expect(stateWord({ ...apiFork })).toBe('Needs you');
    expect(stateWord({ ...agent, state: 'checking', text: 'Checking…' })).toBe(
      'Checking',
    );
    expect(spokenText(apiMaven)).toBe('maven 3.9.');
    expect(spokenText(apiNode)).toBe(apiNode.text);
  });
});

describe('groupLines', () => {
  it('puts each repository once with its needs under it, in groups', () => {
    const g = groupLines(missing.lines);
    expect(g.project.map((l) => l.id)).toEqual(['pages', 'sign-in']);
    expect(
      g.repositories.map((r) => [r.line?.id, r.needs.map((n) => n.id)]),
    ).toEqual([
      [apiHere.id, [apiNode.id, apiGo.id, apiMaven.id]],
      [webMissing.id, []],
    ]);
    expect(g.agent).toEqual([agent]);
    expect(g.bots).toEqual([botsWait]);
  });
});
