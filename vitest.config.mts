import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC compiles Nest's decorators (with metadata) the way tsc does.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['test/unit/**/*.spec.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['test/integration/**/*.spec.ts'],
          // One Postgres container per run; one database per worker.
          globalSetup: ['test/setup/database.ts'],
          setupFiles: ['test/setup/environment.ts'],
          pool: 'forks',
          maxWorkers: 4,
          testTimeout: 20_000,
          hookTimeout: 60_000,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/main.ts', 'src/**/*.module.ts', 'src/**/*.dto.ts'],
      reporter: ['text-summary', 'html', 'lcov'],
    },
  },
});
