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
        stage: 'drop',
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

  const drag = (types: string[]) => {
    const prevented = { n: 0 };
    const e = {
      preventDefault: () => {
        prevented.n++;
      },
      currentTarget: { contains: () => false },
      relatedTarget: null,
      dataTransfer: {
        types,
        items: types.map((t) => ({ kind: 'string', type: t })),
        files: [],
      },
    } as unknown as DragEvent;
    return { e, prevented };
  };
  const outlook = [
    'FileGroupDescriptorW',
    'FileContents',
    'RenPrivateMessages',
  ];

  it('with the flag on, lets an Outlook-only drag through and logs its types once as it enters', () => {
    window.shellie.dropLog = true;
    const onFiles = vi.fn();
    const { result } = renderHook(() => useFileDrop(onFiles));
    const over = drag(outlook);
    result.current.dropProps.onDragEnter(over.e);
    result.current.dropProps.onDragEnter(drag(outlook).e);
    result.current.dropProps.onDragOver(over.e);
    expect(over.prevented.n).toBe(1);
    expect(logged).toEqual([
      {
        stage: 'enter',
        types: outlook,
        items: outlook.map((t) => ({ kind: 'string', type: t })),
        files: [],
      },
    ]);
    const dropped = drag(outlook);
    result.current.dropProps.onDrop(dropped.e);
    expect(dropped.prevented.n).toBe(1);
    expect(logged.map((r) => r.stage)).toEqual(['enter', 'drop']);
    expect(onFiles).not.toHaveBeenCalled();
    // The next drag is logged again as it enters.
    result.current.dropProps.onDragEnter(drag(outlook).e);
    expect(logged.map((r) => r.stage)).toEqual(['enter', 'drop', 'enter']);
  });

  it('with the flag off, leaves a drag without files alone and logs nothing', () => {
    const onFiles = vi.fn();
    const { result } = renderHook(() => useFileDrop(onFiles));
    const over = drag(outlook);
    result.current.dropProps.onDragEnter(over.e);
    result.current.dropProps.onDragOver(over.e);
    result.current.dropProps.onDrop(over.e);
    expect(over.prevented.n).toBe(0);
    expect(logged).toEqual([]);
  });
});
