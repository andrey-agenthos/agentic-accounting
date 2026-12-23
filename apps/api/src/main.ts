import { createApp, exitOnSignal } from './app';
import { loadEnv } from './env';

const env = loadEnv();
const app = await createApp(env);
exitOnSignal(app);
await app.listen(env.PORT, '0.0.0.0');
