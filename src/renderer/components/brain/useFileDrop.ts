import { useRef, useState, type DragEvent } from 'react';
import { api } from '../../api';
import type { DropLogRecord } from '../../../shared/dropLog';

const hasFiles = (e: DragEvent) =>
  Array.from(e.dataTransfer?.types ?? []).includes('Files');

/**
 * The drop log (a debug aid, only when the app was started with SHELLIE_DROP_LOG=1): what the drop said it held
 * (`types`, `items`, read first because some sources fill `files` only at drop time) and what `files` gave. Never a
 * file name or path.
 */
function logDrop(dt: DataTransfer, stage: 'enter' | 'drop') {
  if (!api().dropLog) return;
  const types = Array.from(dt.types ?? []);
  const items = Array.from(dt.items ?? []).map((i) => ({
    kind: i.kind,
    type: i.type,
  }));
  // While a drag is above the view, files are not readable yet.
  const files = Array.from(stage === 'drop' ? (dt.files ?? []) : []).map(
    (f) => {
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
    },
  );
  api().logDrop({ stage, types, items, files } satisfies DropLogRecord);
}

/**
 * Makes a whole view take dropped files: `dropProps` go on it, `dropping` says how many hang above it (0 when the
 * system does not tell), null when none do. Text that is dragged is left alone.
 */
export function useFileDrop(onFiles: (files: File[]) => void) {
  const [dropping, setDropping] = useState<{ count: number } | null>(null);
  // The drop log notes each drag once, when it enters the view.
  const logged = useRef(false);
  const dropProps = {
    onDragEnter: (e: DragEvent) => {
      if (!api().dropLog || logged.current) return;
      logged.current = true;
      logDrop(e.dataTransfer, 'enter');
    },
    onDragOver: (e: DragEvent) => {
      // With the drop log on, every drag is let through (one with only Outlook's own formats too), so it is logged.
      if (!hasFiles(e)) {
        if (api().dropLog) e.preventDefault();
        return;
      }
      e.preventDefault();
      if (!dropping) setDropping({ count: e.dataTransfer.items?.length ?? 0 });
    },
    onDragLeave: (e: DragEvent) => {
      // Leaving for a child of the view is not leaving the view.
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setDropping(null);
        logged.current = false;
      }
    },
    onDrop: (e: DragEvent) => {
      logged.current = false;
      logDrop(e.dataTransfer, 'drop');
      if (!hasFiles(e)) {
        if (api().dropLog) e.preventDefault();
        return;
      }
      e.preventDefault();
      setDropping(null);
      onFiles(Array.from(e.dataTransfer.files));
    },
  };
  return { dropping, dropProps };
}
