import { useState, type DragEvent } from 'react';

const hasFiles = (e: DragEvent) =>
  Array.from(e.dataTransfer?.types ?? []).includes('Files');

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
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDropping(null);
      onFiles(Array.from(e.dataTransfer.files));
    },
  };
  return { dropping, dropProps };
}
