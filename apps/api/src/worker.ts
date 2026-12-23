import { Logger } from '@nestjs/common';
import { createApp, exitOnSignal } from './app';
import { loadEnv } from './env';

/**
 * The `worker` process (tech spec 01 §1.4, 05 §5.1): the same image and modules as the API, initialised but never
 * listening on a port. With `PROCESS_ROLE=worker` the BullMQ adapter consumes the queues and registers the repeatable
 * jobs, and the in-process timers (statements, documents, digests, maintenance) run here instead of in the API.
 */
const env = loadEnv({ ...process.env, PROCESS_ROLE: 'worker' });
const app = await createApp(env);
exitOnSignal(app);
await app.init();
new Logger('Worker').log(`worker started (queue prefix ${env.QUEUE_PREFIX})`);
