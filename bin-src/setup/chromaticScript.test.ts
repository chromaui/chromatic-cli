import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { chromaticArguments, chromaticScript, scriptUploadsPrebuilt } from './chromaticScript';
import type { DoctorInput } from './doctorInput';
import { hasProject } from './doctorTargets';
import { onlyChangedOffScript, onlyChangedScript } from './scriptTurboSnap';

describe('chromaticScript', () => {
  it('finds the script that runs a build, whatever it is called', () => {
    expect(
      chromaticScript({
        chromatic: 'chromatic init',
        notice: 'echo chromatic',
        'publish-visuals': 'npm run build && npx chromatic@latest --exit-zero-on-changes',
      })
    ).toBe('publish-visuals');
    expect(
      chromaticScript({
        visuals: 'chromatic',
        chromatic: 'CI=1 pnpm exec chromatic --only-changed',
      })
    ).toBe('chromatic');
    expect(chromaticScript({ lint: 'eslint .', check: 'chromatic doctor' })).toBeUndefined();
  });
  it('sees the CLI through env wrappers and package runners, but not as an argument', () => {
    const builds = [
      'dotenv -e .env.ci -- chromatic --only-changed',
      'cross-env X=1 chromatic',
      'env-cmd chromatic',
      'pnpm chromatic',
      './node_modules/.bin/chromatic',
    ];
    for (const command of builds)
      expect(chromaticScript({ visuals: command }), command).toBe('visuals');
    for (const command of [
      'dotenv -- echo chromatic',
      'npm run chromatic',
      'npx chromatic@latest trace',
    ])
      expect(chromaticScript({ visuals: command }), command).toBeUndefined();
  });
});

describe('chromaticArguments with the package scripts', () => {
  // Each script runs as `x` beside `"chromatic": "chromatic"`: whether it runs a build, uploads a
  // prebuilt Storybook, and turns TurboSnap on or off, read only from the chromatic command.
  const cases: [string, { setUp: boolean; prebuilt?: true; turboSnap?: 'on' | 'off' }][] = [
    ['chromatic', { setUp: true }],
    ['npx chromatic --only-changed', { setUp: true, turboSnap: 'on' }],
    ['npx chromatic@latest --only-changed', { setUp: true, turboSnap: 'on' }],
    ['npx --yes chromatic -d storybook-static', { setUp: true, prebuilt: true }],
    // eslint-disable-next-line no-restricted-syntax -- Script text doctor reads, not a command the test spawns.
    ['yarn chromatic --only-changed', { setUp: true, turboSnap: 'on' }],
    ['pnpm exec chromatic --only-changed', { setUp: true, turboSnap: 'on' }],
    ['npm exec -- chromatic --only-changed', { setUp: true, turboSnap: 'on' }],
    ['./node_modules/.bin/chromatic --only-changed', { setUp: true, turboSnap: 'on' }],
    ['dotenv -e .env -- chromatic --only-changed', { setUp: true, turboSnap: 'on' }],
    ['cross-env CI=true chromatic --no-only-changed', { setUp: true, turboSnap: 'off' }],
    ['CHROMATIC_PROJECT_TOKEN=$TOKEN chromatic --only-changed', { setUp: true, turboSnap: 'on' }],
    ['cd packages/ui && chromatic --only-changed', { setUp: true, turboSnap: 'on' }],
    ['storybook build && chromatic -d storybook-static', { setUp: true, prebuilt: true }],
    ['chromatic --storybook-build-dir=dist', { setUp: true, prebuilt: true }],
    ['npm run chromatic -- --only-changed', { setUp: true, turboSnap: 'on' }],
    ['npm run -s chromatic -- --only-changed', { setUp: true, turboSnap: 'on' }],
    ['npm --silent run chromatic -- --no-only-changed', { setUp: true, turboSnap: 'off' }],
    ['npm --workspace=packages/ui run chromatic -- --only-changed', { setUp: false }],
    ['pnpx chromatic --only-changed', { setUp: true, turboSnap: 'on' }],
    // eslint-disable-next-line no-restricted-syntax -- Script text doctor reads, not a command the test spawns.
    ['yarn run chromatic --only-changed', { setUp: true, turboSnap: 'on' }],
    ['pnpm run chromatic -d storybook-static', { setUp: true, prebuilt: true }],
    ['bunx chromatic --only-changed', { setUp: true, turboSnap: 'on' }],
    ['bun x chromatic --only-changed', { setUp: true, turboSnap: 'on' }],
    ['bun run chromatic --only-changed', { setUp: true, turboSnap: 'on' }],
    // eslint-disable-next-line no-restricted-syntax -- Script text doctor reads, not a command the test spawns.
    ['node node_modules/chromatic/dist/bin.js --only-changed', { setUp: false }],
    ['turbo run chromatic', { setUp: false }],
    ['nx run ui:chromatic', { setUp: false }],
    ['npm-run-all chromatic:*', { setUp: false }],
    ['chromatic doctor', { setUp: false }],
    ['chromatic init --yes', { setUp: false }],
    ['chromatic trace --only-changed', { setUp: false }],
    ['echo chromatic', { setUp: false }],
    ['chromatic-wrapper --only-changed', { setUp: false }],
    ['chromatic && jest --only-changed', { setUp: true }],
    ['npx chromatic && storybook build -d out', { setUp: true }],
    // Flags on any chromatic command in the script count.
    ['chromatic && chromatic --only-changed', { setUp: true, turboSnap: 'on' }],
    ['chromatic && chromatic --no-only-changed', { setUp: true, turboSnap: 'off' }],
    ['chromatic && chromatic -d out', { setUp: true, prebuilt: true }],
    // What npm 10 and 12, Yarn 4, pnpm 12 and Bun pass the script: npm keeps a flag before -- for
    // itself and passes the words; Yarn and pnpm pass --, after which the CLI reads no flags.
    ['npm run chromatic --only-changed', { setUp: true }],
    ['npm run chromatic doctor -- --only-changed', { setUp: false }],
    // eslint-disable-next-line no-restricted-syntax -- Script text doctor reads, not a command the test spawns.
    ['yarn run chromatic -- --only-changed', { setUp: true }],
    ['pnpm run chromatic -- --only-changed', { setUp: true }],
    ['bun run chromatic -- --only-changed', { setUp: true, turboSnap: 'on' }],
    ['chromatic -- --only-changed', { setUp: true }],
    ['cross-env CI=true npm run chromatic -- --only-changed', { setUp: true, turboSnap: 'on' }],
  ];
  it.each(cases)('reads %s', (x, expected) => {
    const scripts = { chromatic: 'chromatic', x };
    const input = { packageJson: { scripts } } as unknown as DoctorInput;
    expect({
      setUp: chromaticArguments(x, scripts) !== undefined,
      ...(scriptUploadsPrebuilt(scripts) && { prebuilt: true }),
      ...(onlyChangedScript(input) === 'x' && { turboSnap: 'on' }),
      ...(onlyChangedOffScript(input) === 'x' && { turboSnap: 'off' }),
    }).toEqual(expected);
  });

  it('decides whether doctor counts a folder as set up', () => {
    const cases = {
      'npx chromatic@latest': true,
      './node_modules/.bin/chromatic': true,
      'turbo run chromatic': false,
      'chromatic doctor': false,
    };
    for (const [script, setUp] of Object.entries(cases)) {
      const directory = mkdtempSync(path.join(tmpdir(), 'chromatic-script-'));
      writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ scripts: { script } }));
      expect(hasProject(directory, {}), script).toBe(setUp);
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('adds what a runner passes to the end of the script it runs, and ends loops', () => {
    expect(
      chromaticArguments('npm run visuals -- --only-changed', {
        // eslint-disable-next-line no-restricted-syntax -- Script text doctor reads, not a command the test spawns.
        visuals: 'npm run build && yarn chromatic -d out',
        build: 'storybook build',
        chromatic: 'chromatic --exit-zero-on-changes',
      })
    ).toBe('--exit-zero-on-changes -d out --only-changed');
    expect(
      chromaticArguments('npm run chromatic -- --only-changed', {
        chromatic: 'chromatic && echo done',
      })
    ).toBe('');
    expect(chromaticArguments('npm run a', { a: 'npm run b', b: 'yarn a' })).toBeUndefined();
    // yarn run and bun run run the binary when no script has its name.
    for (const runner of ['yarn run', 'bun run'])
      expect(chromaticArguments(`${runner} chromatic --only-changed`, { lint: 'eslint .' })).toBe(
        '--only-changed'
      );
    // npm run and pnpm run fail when no script has the name.
    for (const runner of ['npm run', 'pnpm run'])
      expect(
        chromaticArguments(`${runner} chromatic -- --only-changed`, { lint: 'eslint .' })
      ).toBeUndefined();
    // A script with that name runs instead, in doctor and init.
    const shadowed = { visuals: 'bun run chromatic --only-changed', chromatic: 'echo no-publish' };
    expect(chromaticArguments(shadowed.visuals, shadowed)).toBeUndefined();
    expect(chromaticScript(shadowed)).toBeUndefined();
    // pnpm exec runs the package even when a script has that name.
    expect(
      chromaticArguments('pnpm exec chromatic --only-changed', { exec: 'echo not a build' })
    ).toBe('--only-changed');
  });
});
