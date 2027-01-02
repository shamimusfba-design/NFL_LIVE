import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const own = (file: string) => fileURLToPath(new URL(`./src/ownServer/${file}.ts`, import.meta.url));

// `--mode own` builds the same app for the company's own server (server/): only the three Firebase packages are swapped.
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react()],
  resolve: { alias: mode === 'own' ? { 'firebase/app': own('app'), 'firebase/auth': own('auth'), 'firebase/firestore': own('firestore') } : {} },
  build: mode === 'own' ? { outDir: 'dist-own' } : {},
  server: {
    port: 5173
  }
}));
