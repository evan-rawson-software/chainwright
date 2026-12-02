import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Served from https://<owner>.github.io/chainwright/
  base: '/chainwright/',
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
