import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@ionic\/core\/components$/,
        replacement: resolve(__dirname, 'node_modules/@ionic/core/components/index.js'),
      },
    ],
  },
  test: {
    pool: 'threads',
    maxWorkers: 2,
    setupFiles: ['src/vitest.setup.ts'],
    server: {
      deps: {
        inline: ['@ionic/angular', '@ionic/core', '@stencil/core'],
      },
    },
  },
});
