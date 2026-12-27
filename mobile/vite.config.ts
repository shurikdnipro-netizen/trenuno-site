import { cpSync } from 'node:fs';
import { resolve } from 'node:path';
import preact from '@preact/preset-vite';
import { defineConfig } from 'vite';

const root = import.meta.dirname;

export default defineConfig({
  root,
  base: '/',
  resolve: { alias: { 'firebase/messaging': resolve(root, 'src/firebase-web-stub.ts') } },
  plugins: [
    preact(),
    {
      // Іконки, на які інтерфейс посилається як /app/icon-192.png
      name: 'copy-app-icons',
      closeBundle() {
        for (const f of ['icon-192.png', 'icon-512.png']) cpSync(resolve(root, '../public/app', f), resolve(root, 'www/app', f));
      },
    },
  ],
  build: { outDir: 'www', emptyOutDir: true, target: ['es2022', 'safari16', 'chrome111'] },
});
