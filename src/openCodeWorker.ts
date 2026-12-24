import { parentPort } from 'node:worker_threads';
import {
  createReadHandler,
  type WorkerRequest,
} from './main/budget/openCodeRemote';

const handle = createReadHandler();
parentPort?.on('message', (request: WorkerRequest) => {
  parentPort?.postMessage(handle(request));
});
