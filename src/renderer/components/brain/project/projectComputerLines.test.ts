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
  computerSummary,
  groupLines,
  markOf,
  stateWord,
} from './projectComputerLines';

describe('computerSummary', () => {
  it('is ready and folded when every line is ok', () => {
    expect(computerSummary(allOk)).toEqual({
      text: 'Ready to work on this project.',
      open: false,
    });
  });

  it('says what needs the person with one rule for every problem line, never a line to check yourself or the bots', () => {
    expect(computerSummary(missing)).toEqual({
      text: '3 things need you.',
      open: true,
    });
    expect(computerSummary(reportOf([pages, apiFork])).text).toBe(
      '1 thing needs you.',
    );
    expect(
      computerSummary(
        reportOf([{ ...signIn, state: 'signed-out' }, webMissing]),
      ).text,
    ).toBe('2 things need you.');
  });

  it('counts a repository being fetched apart, never as missing or not checked', () => {
    expect(computerSummary(reportOf([pages, webFetching]))).toEqual({
      text: '1 repository is being fetched.',
      open: true,
    });
    expect(
      computerSummary(
        reportOf([
          pages,
          apiNode,
          webFailed,
          { ...webWaiting, id: 'repo:x', identity: 'x' },
        ]),
      ).text,
    ).toBe('2 things need you. 1 repository is being fetched.');
  });

  it('says what could not be checked, and stays ready with only lines to check yourself or bots to look at', () => {
    expect(
      computerSummary(reportOf([pages, { ...signIn, state: 'unknown' }])),
    ).toEqual({ text: '1 thing could not be checked.', open: true });
    expect(computerSummary(reportOf([pages, apiMaven, botsWait]))).toEqual({
      text: 'Ready to work on this project.',
      open: false,
    });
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
      'Check this yourself',
      'Not checked',
    ]);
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
