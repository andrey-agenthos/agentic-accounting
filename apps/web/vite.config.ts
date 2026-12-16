import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [
    // Before the React plugin, as the router docs require; every route is code-split.
    tanstackRouter({ target: 'react', autoCodeSplitting: true, generatedRouteTree: './src/route-tree.gen.ts' }),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // The browser talks to one origin: the API is proxied, so the session cookie is first-party.
  server: { port: 5173, proxy: { '/api': process.env['API_PROXY'] ?? 'http://localhost:3001', '/.well-known/oauth-': process.env['API_PROXY'] ?? 'http://localhost:3001', '/.well-known/openid-configuration': process.env['API_PROXY'] ?? 'http://localhost:3001' } },
});
