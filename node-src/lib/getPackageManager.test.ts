import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { getPackageManagerRunCommand } from './getPackageManager';

// Creates the files in a temporary project and runs the test from `cwd` inside it.
const inProject = (files: string[], cwd = '.') => {
  const root = mkdtempSync(path.join(tmpdir(), 'chromatic-pm-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const file of files) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), file.endsWith('.json') ? '{}' : '');
  }
  vi.spyOn(process, 'cwd').mockReturnValue(path.join(root, cwd));
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
};

describe('getPackageManagerRunCommand', () => {
  // ni caches its settings the first time it reads them, so this runs first.
  it("runs the script through the package manager even when ni's runAgent is node", async () => {
    vi.stubEnv('NI_RUN_AGENT', 'node');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    inProject(['package.json', 'package-lock.json']);

    await expect(
      getPackageManagerRunCommand(['build-storybook', '--output-dir=/tmp/out'])
    ).resolves.toBe('npm run build-storybook -- --output-dir=/tmp/out');
  });

  // ni detects deno from a deno.json before any lockfile, but the CLI never supported deno.
  it.each([
    ['its lockfile', ['deno.json', 'pnpm-lock.yaml'], '.', 'pnpm run build-storybook'],
    [
      'a parent lockfile',
      ['yarn.lock', 'packages/ui/deno.json'],
      'packages/ui',
      'yarn run build-storybook',
    ],
    ['npm without a lockfile', ['deno.json'], '.', 'npm run build-storybook'],
  ])('runs a project with a deno.json through %s', async (_, files, cwd, expected) => {
    inProject(['package.json', ...files], cwd);

    await expect(getPackageManagerRunCommand(['build-storybook'])).resolves.toBe(expected);
  });
});
