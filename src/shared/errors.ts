/** The message of a thrown value: an Error's message, anything else as a string. */
export const errorMessage = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/**
 * A handler's error as the window gets it: Electron wraps it as "Error invoking remote method 'x': AdoError:
 * <message>"; this keeps the message, without the wrapper or the error's class name.
 */
export const plainRemoteMessage = (message: string): string =>
  message.replace(
    /^Error invoking remote method '[^']+': (?:(?:[A-Z][A-Za-z]*)?Error: )?/,
    '',
  );
