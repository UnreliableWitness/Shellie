/**
 * An error whose message names what never leaves the machine (pages, kinds, a module file, a colleague, a proposal's
 * title, a folder): the person is shown `message`, telemetry gets `publicMessage`, a fixed sentence, in the message and
 * in the stack, wherever the error is reported or logged.
 */
export class PrivateMessageError extends Error {
  constructor(
    message: string,
    readonly publicMessage: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}
