import tsconfigPaths from 'vite-tsconfig-paths';
import { defaultExclude, defineConfig, Plugin } from 'vitest/config';

// The fixtures are standalone projects, and react-vitest's tests run in its own Vitest.
// `.claude/skills` links to `.agents/skills`, so collecting `.claude` runs those tests twice.
const exclude = ['**/.claude/**', 'e2e/fixtures/**', ...defaultExclude];

// Each pin runs the whole CLI, and loading it takes seconds. The pins share workers, so it loads
// once per worker instead of once per file, and `sharedWorker.ts` starts each file afresh.
const pins = ['node-src/failure/pin/**/*.test.ts', 'node-src/options/pins/**/*.test.ts'];

export default defineConfig({
  test: {
    clearMocks: true, // Clear all mocks between each test
    exclude,
    coverage: {
      include: ['{bin,node}-src/**/*.{ts,tsx}', 'isChromatic.{mjs,js}'],
      exclude: [
        '**/*.fake.ts',
        '**/*.stories.{t,j}s',
        '**/*.frames.{t,j}s',
        '**/lib/{testLogger,testUtilities}.ts',
        '**/__mocks__/**',
      ],
    },
    projects: [
      { extends: true, test: { name: 'unit', exclude: [...exclude, ...pins] } },
      {
        extends: true,
        test: {
          name: 'pins',
          include: pins,
          isolate: false,
          setupFiles: ['node-src/failure/pin/sharedWorker.ts'],
        },
      },
    ],
  },
  plugins: [tsconfigPaths() as Plugin],
});
