import { describe, expect, it } from 'vitest';
import { endMarked } from './leftovers';

describe('endMarked', () => {
  const list = async () =>
    [
      `${process.pid} 40 electron A=1`,
      '  51  50 node server.js HOME=/x CALL=abc PATH=/bin',
      '  52  50 node other.js CALL=abc',
      '  61  60 node server.js CALL=abcd',
      '  71  70 echo NOT_CALL=abc',
      '  81  40 node inside CALL=abc',
    ].join('\n');
  const ended = async (os: NodeJS.Platform) => {
    const pids: number[] = [];
    await endMarked('CALL', 'abc', {
      os,
      list,
      kill: (pid) => {
        pids.push(pid);
        throw new Error('ESRCH');
      },
    });
    return pids;
  };

  it('ends the groups of what carries the mark, never the group Shellie is in', async () => {
    expect(await ended('darwin')).toEqual([-50, 81]);
  });

  it('leaves Windows to the tree kill', async () => {
    expect(await ended('win32')).toEqual([]);
  });
});
