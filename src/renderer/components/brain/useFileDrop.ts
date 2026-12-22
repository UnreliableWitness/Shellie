import { useState, type DragEvent } from 'react';
import { api } from '../../api';
import type { DropLogRecord } from '../../../shared/dropLog';

const hasFiles = (e: DragEvent) =>
  Array.from(e.dataTransfer?.types ?? []).includes('Files');

/**
 * The drop log (a debug aid, only when the app was started with SHELLIE_DROP_LOG=1): what the drop said it held
 * (`types`, `items`, read first because some sources fill `files` only at drop time) and what `files` gave. Never a
 * file name or path.
 */
function logDrop(dt: DataTransfer) {
  if (!api().dropLog) return;
  const types = Array.from(dt.types ?? []);
  const items = Array.from(dt.items ?? []).map((i) => ({
    kind: i.kind,
    type: i.type,
  }));
  const files = Array.from(dt.files ?? []).map((f) => {
    let hasPath = false;
    try {
      hasPath = !!api().pathForFile(f);
    } catch {
      // No path for this one.
    }
    const dot = f.name.lastIndexOf('.');
    return {
      ext: dot >= 0 ? f.name.slice(dot + 1).toLowerCase() : '',
      bytes: f.size,
      hasPath,
    };
  });
  api().logDrop({ types, items, files } satisfies DropLogRecord);
}

/**
 * Makes a whole view take dropped files: `dropProps` go on it, `dropping` says how many hang above it (0 when the
 * system does not tell), null when none do. Text that is dragged is left alone.
 */
export function useFileDrop(onFiles: (files: File[]) => void) {
  const [dropping, setDropping] = useState<{ count: number } | null>(null);
  const dropProps = {
    onDragOver: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (!dropping) setDropping({ count: e.dataTransfer.items?.length ?? 0 });
    },
    onDragLeave: (e: DragEvent) => {
      // Leaving for a child of the view is not leaving the view.
      if (!e.currentTarget.contains(e.relatedTarget as Node | null))
        setDropping(null);
    },
    onDrop: (e: DragEvent) => {
      logDrop(e.dataTransfer);
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDropping(null);
      onFiles(Array.from(e.dataTransfer.files));
    },
  };
  return { dropping, dropProps };
}
