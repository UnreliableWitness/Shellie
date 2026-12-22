/** What the renderer tells main about a drop on Brain › Add, when the app was started with SHELLIE_DROP_LOG=1. */
export type DropLogRecord = {
  /** When it was noted: as the drag entered the view (once per drag), or at the drop. */
  stage?: 'enter' | 'drop';
  /** `dataTransfer.types`. */
  types: string[];
  /** `dataTransfer.items` as the drop offered them: kind and type, read before `files`. */
  items: { kind: string; type: string }[];
  /** `dataTransfer.files`: extension, size and whether `pathForFile` gave a path. Never a name or path. */
  files: { ext: string; bytes: number; hasPath: boolean }[];
};

export const DROP_LOG_CHANNEL = 'debug:dropLog';
export const DROP_LOG_FILE = 'drop-log.txt';
/** Main's switch for the drop log; reaches the page as a flag so it sends nothing otherwise. */
export const DROP_LOG_ENV = 'SHELLIE_DROP_LOG';
/** The window's extra argument that carries the switch into the preload. */
export const DROP_LOG_ARG = '--shellie-drop-log';
