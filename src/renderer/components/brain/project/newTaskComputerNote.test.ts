import { describe, expect, it } from 'vitest';
import type { ReportLine } from '../../../../shared/projectReport';
import {
  agent,
  apiEnv,
  apiGo,
  apiMaven,
  apiNode,
  botsWait,
  line,
  pages,
  reportOf,
  signIn,
  webFetching,
  webMissing,
} from '../../../test-helpers/projectReportFixture';
import { newTaskComputerNote } from './projectComputerLines';

const mine = (l: ReportLine): ReportLine => ({
  ...l,
  repoIds: ['r-api', 'r-api-copy'],
});
const apiHere = mine(
  line({
    id: 'repo:x',
    about: 'repository',
    repository: 'api',
    text: 'api is here.',
  }),
);

describe('newTaskComputerNote', () => {
  it('says nothing without a report or when nothing is wrong', () => {
    expect(newTaskComputerNote(null, 'r-api')).toBeNull();
    expect(newTaskComputerNote(undefined, 'r-api')).toBeNull();
    expect(
      newTaskComputerNote(reportOf([pages, signIn, apiHere, agent]), 'r-api'),
    ).toBeNull();
  });

  it('matches a task started in any folder with the repository’s remote', () => {
    const r = reportOf([signIn, apiHere, mine(apiNode)]);
    expect(newTaskComputerNote(r, 'r-api-copy')?.count).toBe(1);
    expect(newTaskComputerNote(r, 'elsewhere')).toBeNull();
  });

  it('gives the report’s own sentence for one problem', () => {
    const r = reportOf([signIn, apiHere, mine(apiNode)]);
    expect(newTaskComputerNote(r, 'r-api')).toEqual({
      text: apiNode.text,
      count: 1,
    });
  });

  it('names a local file the task would start without', () => {
    expect(
      newTaskComputerNote(reportOf([signIn, apiHere, apiEnv]), 'r-api')?.text,
    ).toBe(apiEnv.text);
  });

  it('counts the needs of the repository and the sign-in, named by the repository', () => {
    const signedOut = line({
      id: 'sign-in',
      about: 'sign-in',
      state: 'signed-out',
      text: 'Signed out of Azure DevOps.',
    });
    const r = reportOf([signedOut, apiHere, mine(apiNode), mine(apiGo)]);
    expect(newTaskComputerNote(r, 'r-api')).toEqual({
      text: 'This computer lacks 3 things for api.',
      count: 3,
    });
  });

  it('leaves out other repositories, the agent, bots, lines to check yourself and fetching', () => {
    const r = reportOf([
      pages,
      signIn,
      apiHere,
      { ...webMissing, repoIds: ['r-web'] },
      webFetching,
      mine(apiMaven),
      line({
        id: 'agent',
        about: 'agent',
        state: 'missing',
        text: 'No agent.',
      }),
      botsWait,
      mine(
        line({
          id: 'x',
          about: 'need',
          repository: 'api',
          state: 'unknown',
          text: 'could not be checked',
        }),
      ),
    ]);
    expect(newTaskComputerNote(r, 'r-api')).toBeNull();
    expect(newTaskComputerNote(r, 'r-web')?.count).toBe(1);
  });
});
