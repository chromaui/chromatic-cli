import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { collectChecks } from './doctor';

let root: string;

// A repository whose packages/e2e runs tests with this framework's config and this Chromatic
// config.
function writeTestProject(configFile: string, config: object) {
  const e2e = path.join(root, 'packages', 'e2e');
  mkdirSync(path.join(e2e, 'tests'), { recursive: true });
  writeFileSync(path.join(e2e, 'package.json'), JSON.stringify({ name: 'e2e' }));
  writeFileSync(path.join(e2e, configFile), 'export default {}\n');
  writeFileSync(path.join(e2e, 'chromatic.config.json'), JSON.stringify(config));
  execFileSync('git', ['init', '-q'], { cwd: root });
  return e2e;
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'doctor-e2e-')));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'root' }));
  vi.stubEnv('CI', '1');
  vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('onlyChanged for E2E tests', () => {
  it('names Cypress, and offers to remove onlyChanged', async () => {
    const e2e = writeTestProject('cypress.config.ts', { onlyChanged: true, outputDir: 'out' });

    const checks = await collectChecks(e2e, ['--cypress', '--skip-update-check']);

    const check = checks.find((c) => c.title.includes('onlyChanged'));
    expect(check).toMatchObject({
      status: 'warn',
      title: 'onlyChanged has no effect on Cypress tests',
      fix: { id: 'onlyChanged.remove' },
    });
    // The fix writes the config file without onlyChanged, and keeps the rest.
    const [edit] = check?.fix?.edits ?? [];
    expect(edit.file).toBe(path.join(e2e, 'chromatic.config.json'));
    expect(JSON.parse(edit.content)).toEqual({ outputDir: 'out' });
  });

  it("offers no fix while externals needs onlyChanged, which a build won't run without", async () => {
    const e2e = writeTestProject('playwright.config.ts', {
      onlyChanged: true,
      externals: ['public/**'],
    });

    const checks = await collectChecks(e2e, ['--playwright', '--skip-update-check']);

    const check = checks.find((c) => c.title.includes('onlyChanged'));
    expect(check?.title).toBe('onlyChanged has no effect on Playwright tests');
    expect(check?.fix).toBeUndefined();
  });
});

describe('E2E archives', () => {
  it('names the folder above where the tests run, from the repository root', async () => {
    const e2e = writeTestProject('playwright.config.ts', {});

    const checks = await collectChecks(path.join(e2e, 'tests'), [
      '--playwright',
      '--skip-update-check',
    ]);

    expect(checks.find((check) => check.title.startsWith('Playwright runs'))).toMatchObject({
      status: 'fail',
      title:
        'Playwright runs from packages/e2e, so its archives are there; run Chromatic from packages/e2e',
    });
  });
});
