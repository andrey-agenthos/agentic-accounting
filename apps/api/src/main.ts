import { createApp } from './app';
import { loadEnv } from './env';

const env = loadEnv();
const app = await createApp(env);
await app.listen(env.PORT, '0.0.0.0');
