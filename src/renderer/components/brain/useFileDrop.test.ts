import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DragEvent } from 'react';
import type { DropLogRecord } from '../../../shared/dropLog';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { useFileDrop } from './useFileDrop';

const drop = (files: { name: string; size: number; path?: string }[]) =>
  ({
    preventDefault: () => {},
    dataTransfer: {
      types: ['Files'],
      items: files.map(() => ({ kind: 'file', type: 'message/rfc822' })),
      files: files.map((f) => ({ ...f })),
    },
  }) as unknown as DragEvent;

describe('useFileDrop and the drop log', () => {
  let logged: DropLogRecord[];
  beforeEach(() => {
    installFakeApi();
    logged = [];
    window.shellie.logDrop = (r) => {
      logged.push(r);
    };
  });

  it('logs and sends nothing when the app was not started with SHELLIE_DROP_LOG=1', () => {
    const onFiles = vi.fn();
    const { result } = renderHook(() => useFileDrop(onFiles));
    result.current.dropProps.onDrop(drop([{ name: 'a.eml', size: 5 }]));
    expect(logged).toEqual([]);
    expect(onFiles).toHaveBeenCalled();
  });

  it('logs types, items and files without a name or path when the flag is on', () => {
    window.shellie.dropLog = true;
    const onFiles = vi.fn();
    const { result } = renderHook(() => useFileDrop(onFiles));
    result.current.dropProps.onDrop(
      drop([
        { name: 'Quote for Anna.EML', size: 5, path: '/x/Quote for Anna.EML' },
        { name: 'noext', size: 7 },
      ]),
    );
    expect(logged).toEqual([
      {
        types: ['Files'],
        items: [
          { kind: 'file', type: 'message/rfc822' },
          { kind: 'file', type: 'message/rfc822' },
        ],
        files: [
          { ext: 'eml', bytes: 5, hasPath: true },
          { ext: '', bytes: 7, hasPath: true },
        ],
      },
    ]);
    expect(JSON.stringify(logged)).not.toMatch(/Anna|Quote|noext|\/x/);
  });
});
