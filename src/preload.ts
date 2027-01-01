import { contextBridge, ipcRenderer, webUtils } from 'electron';
import {
  BOOT_READY_CHANNEL,
  EVENT_PREFIX,
  type ShellieApi,
} from './shared/ipc';
import { wrapSent } from './shared/ipcSentAt';
import { TELEMETRY_CHANNEL } from './shared/telemetry';
import { DROP_LOG_ARG, DROP_LOG_CHANNEL } from './shared/dropLog';
import { lookFromArgs } from './shared/look';
import { titleBarKind } from './shared/titleBar';
import { errorMessage, plainRemoteMessage } from './shared/errors';

// The page loads while main is still booting: its calls wait here until main has its handlers (at once after boot).
const bootReady = ipcRenderer.invoke(BOOT_READY_CHANNEL).catch(() => undefined);

const api: ShellieApi = {
  invoke: async (channel, ...args) => {
    await bootReady;
    try {
      // The send time lets main tell waiting for a busy main from time in the handler (`ipc.queue.ms`).
      return await ipcRenderer.invoke(channel, wrapSent(args, Date.now()));
    } catch (e) {
      // Electron wraps handler errors as "Error invoking remote method 'x': Error: <message>"; hand the renderer the plain message.
      const message = errorMessage(e);
      throw new Error(plainRemoteMessage(message));
    }
  },
  on: (event, listener) => {
    const channel = `${EVENT_PREFIX}${event}`;
    const wrapped = (_e: Electron.IpcRendererEvent, payload: unknown) =>
      listener(payload as never);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
  pathForFile: (file) => webUtils.getPathForFile(file),
  track: (message) => ipcRenderer.send(TELEMETRY_CHANNEL, message),
  titleBar: titleBarKind(process.platform),
  look: lookFromArgs(process.argv),
  dropLog: process.argv.includes(DROP_LOG_ARG),
  logDrop: (record) => ipcRenderer.send(DROP_LOG_CHANNEL, record),
};

contextBridge.exposeInMainWorld('shellie', api);
