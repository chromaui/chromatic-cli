import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import * as clack from '@clack/prompts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { allowPnpRuntime } from '../../node-src/lib/installedPackages';
import type { Check } from './checks';
import type { DoctorInput } from './doctorInput';
import {
  type StorybookBuildTarget,
  storybookBuildTarget,
  withStorybookBuild,
} from './storybookBuild';

vi.mock('@clack/prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@clack/prompts')>();
  return { ...original, confirm: vi.fn() };
});

// A stand-in for Storybook's CLI: records how it was started, then builds into --output-dir.
const FAKE_BIN = `
const fs = require('fs');
const path = require('path');
const flag = (name) => process.argv.find((a) => a.startsWith(name + '='))?.slice(name.length + 1);
fs.writeFileSync(process.env.FAKE_RECORD, JSON.stringify({
  node: process.argv[0],
  script: process.argv[1],
  args: process.argv.slice(2),
  cwd: process.cwd(),
  token: process.env.CHROMATIC_PROJECT_TOKEN ?? null,
  full: process.env.STORYBOOK_FULL ?? null,
  nodeOptions: process.env.NODE_OPTIONS ?? null,
  invokedBy: process.env.STORYBOOK_INVOKED_BY,
}));
if (process.env.FAKE_FAIL) {
  console.log('info => Building preview');
  console.error(process.env.FAKE_FAIL);
  process.exit(1);
}
const out = flag('--output-dir');
fs.mkdirSync(path.join(out, 'assets'), { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), '<html></html>');
if (!process.env.FAKE_NO_STATS) fs.writeFileSync(path.join(out, 'preview-stats.json'), '{"modules":[]}');
`;

let root: string;
let record: string;

beforeEach(() => {
  // A space in the temporary folder, as in a Windows user name, must stay inside one argument.
  root = mkdtempSync(path.join(tmpdir(), 'chromatic sb build '));
  mkdirSync(path.join(root, 'tmp dir'));
  vi.stubEnv('TMPDIR', path.join(root, 'tmp dir'));
  record = path.join(root, 'record.json');
  vi.stubEnv('FAKE_RECORD', record);
  vi.stubEnv('CHROMATIC_PROJECT_TOKEN', 'chpt_secret');
  vi.mocked(clack.confirm).mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function writeProject(version: string, script = 'storybook build', extra: object = {}) {
  const project = path.join(root, 'app');
  const storybook = path.join(project, 'node_modules', 'storybook');
  mkdirSync(path.join(storybook, 'bin'), { recursive: true });
  mkdirSync(path.join(project, '.storybook'), { recursive: true });
  writeFileSync(
    path.join(storybook, 'package.json'),
    JSON.stringify({ name: 'storybook', version, bin: { storybook: './bin/index.cjs' } })
  );
  writeFileSync(path.join(storybook, 'bin', 'index.cjs'), FAKE_BIN);
  const packageJson = { scripts: { 'build-storybook': script }, ...extra };
  return {
    cwd: project,
    // As doctor reads them: no buildScriptName unless --build-script-name is passed.
    options: {},
    sources: {},
    packageJson,
    prebuilt: false,
    storybookConfigDirectory: path.join(project, '.storybook'),
  } as unknown as DoctorInput;
}

const readRecord = () => JSON.parse(readFileSync(record, 'utf8'));

const turboSnap = (on: boolean): Check => ({
  group: 'Values',
  status: on ? 'pass' : 'warn',
  title: on ? 'TurboSnap is on' : "TurboSnap isn't on here",
  ...(on && { inPlace: ['onlyChanged.enable'] }),
});

// Doctor's checks as withStorybookBuild sees them, recording the stats file each check reads.
function fakeChecks(turboSnapOn: () => boolean) {
  const target = storybookBuildTarget(writeProject('9.1.0'));
  const calls: (string | undefined)[] = [];
  const check = async (statsFile?: string): Promise<Check[]> => {
    calls.push(statsFile);
    return [
      turboSnap(turboSnapOn()),
      statsFile
        ? { group: 'Values', status: 'warn', title: 'preview.ts reaches 3 project files' }
        : {
            group: 'Values',
            status: 'info',
            title: 'No storybook-static/preview-stats.json to show what preview imports',
            detail: 'Build Storybook into storybook-static with --stats-json.',
            storybookBuild: target,
          },
    ];
  };
  return { calls, check };
}

// Builds through withStorybookBuild, as doctor --build-storybook does, and returns the stats file
// the next check read, or the line shown in place of the missing-stats line.
async function build(target: StorybookBuildTarget | undefined) {
  if (!target) throw new Error('expected a target');
  const read: (string | undefined)[] = [];
  const wrapped = withStorybookBuild(
    async (statsFile) => {
      read.push(statsFile);
      return [
        turboSnap(true),
        { group: 'Values', status: 'info', title: 'No stats', storybookBuild: target },
      ];
    },
    { build: true, ask: false, rerun: 'rerun' }
  );
  const [, line] = await wrapped();
  return { statsFile: read[1], line };
}

describe('building Storybook', () => {
  it("runs Storybook's own binary with node and one argument per path, without the token", async () => {
    const input = writeProject(
      '9.1.0',
      'NODE_OPTIONS=--max-old-space-size=4096 cross-env STORYBOOK_FULL=1 storybook build && echo built'
    );
    const { statsFile } = await build(storybookBuildTarget(input));

    if (!statsFile) throw new Error('expected a stats file');
    const folder = path.dirname(statsFile);
    expect(path.dirname(folder)).toBe(path.join(root, 'tmp dir'));
    const { node, script, args, cwd, token, full, nodeOptions, invokedBy } = readRecord();
    // Node runs the bin's JavaScript itself: no shell, package manager or .cmd shim in between.
    expect(node).toBe(process.execPath);
    expect(script).toBe(path.join(input.cwd, 'node_modules', 'storybook', 'bin', 'index.cjs'));
    expect(args).toEqual([
      'build',
      `--output-dir=${folder}`,
      `--stats-json=${folder}`,
      `--config-dir=${path.join(input.cwd, '.storybook')}`,
    ]);
    expect(cwd).toBe(input.cwd);
    expect(token).toBeNull();
    expect(full).toBe('1');
    expect(nodeOptions).toBe('--max-old-space-size=4096');
    expect(invokedBy).toBe('chromatic');
    // Only the stats file stays, and the log goes once the build succeeds.
    expect(readdirSync(folder)).toEqual(['preview-stats.json']);
    expect(existsSync(`${folder}.log`)).toBe(false);
  });

  it("adds Yarn Plug'n'Play's hooks to the NODE_OPTIONS the script sets", async () => {
    allowPnpRuntime();
    const input = writeProject('9.1.0', 'NODE_OPTIONS=--max-old-space-size=4096 storybook build');
    const pnpFile = path.join(input.cwd, '.pnp.cjs');
    writeFileSync(pnpFile, 'module.exports = { setup() {} };\n');
    // As under `yarn chromatic`, whose hooks the script's NODE_OPTIONS replaces.
    vi.stubEnv('NODE_OPTIONS', `--require ${JSON.stringify(pnpFile)}`);

    await build(storybookBuildTarget(input));

    expect(readRecord().nodeOptions).toBe(
      `--max-old-space-size=4096 --require ${JSON.stringify(pnpFile)}`
    );
  });

  it('builds in storybookBaseDir, from the git root, where the stats file is read from', async () => {
    const project = writeProject('9.1.0', 'cd app && storybook build');
    const input = {
      ...project,
      // Neither the git root nor the base folder, so each is told apart from where doctor runs.
      cwd: path.join(root, 'tmp dir'),
      gitRoot: root,
      options: { storybookBaseDir: 'app' },
    } as DoctorInput;

    await build(storybookBuildTarget(input));

    expect(readRecord().cwd).toBe(project.cwd);
  });

  it('uses --webpack-stats-json before Storybook 8.5', async () => {
    await build(storybookBuildTarget(writeProject('8.4.7')));

    expect(readRecord().args[2]).toMatch(/^--webpack-stats-json=/);
  });

  it('keeps the log and says what failed, removing the folder', async () => {
    vi.stubEnv('FAKE_FAIL', 'Error: Rollup failed to resolve import "x"');

    const { statsFile, line } = await build(storybookBuildTarget(writeProject('9.1.0')));

    expect(statsFile).toBeUndefined();
    expect(line.detail).toMatch(/^Storybook's build failed: exit code 1\.\nFull log: /);
    const logFile = /Full log: (.*\.log)$/.exec(line.detail ?? '')?.[1] ?? '';
    expect(readFileSync(logFile, 'utf8')).toContain('Building preview');
    expect(existsSync(logFile.replace(/\.log$/, ''))).toBe(false);
  });

  it('says so when Storybook builds but writes no stats file', async () => {
    vi.stubEnv('FAKE_NO_STATS', '1');

    const { line } = await build(storybookBuildTarget(writeProject('7.6.20')));

    expect(line.detail).toMatch(/^Storybook 7\.6\.20 built, but wrote no preview-stats\.json\.\n/);
  });
});

describe('storybookBuildTarget', () => {
  it.each([
    ['a prebuilt Storybook', { options: { storybookBuildDir: 'dist' } }],
    ['a custom build command', { options: { buildCommand: 'make storybook' } }],
    ['an Angular Storybook', { packageJson: { devDependencies: { '@storybook/angular': '9' } } }],
    ['no config folder', { storybookConfigDirectory: '/nowhere/.storybook' }],
  ])('leaves out %s', (_name, override) => {
    const input = writeProject('9.1.0');
    expect(storybookBuildTarget({ ...input, ...override })).toBeUndefined();
  });

  it('keeps a project whose chromatic script uploads with -d', () => {
    expect(storybookBuildTarget({ ...writeProject('9.1.0'), prebuilt: true })).toBeDefined();
    // Doctor reads the script's -d into storybookBuildDir, which still says only what it uploads.
    const fromScript = {
      ...writeProject('9.1.0'),
      options: { storybookBuildDir: 'storybook-static' },
      sources: { storybookBuildDir: 'packageScript' as const },
    };
    expect(storybookBuildTarget(fromScript)).toBeDefined();
    // The config file's storybookBuildDir still says the project uploads a prebuilt Storybook.
    const alsoConfig = { ...fromScript, configJson: { storybookBuildDir: 'storybook-static' } };
    expect(storybookBuildTarget(alsoConfig)).toBeUndefined();
  });

  it("leaves out a storybookBaseDir that isn't a folder", () => {
    const input = { ...writeProject('9.1.0'), gitRoot: root };
    writeFileSync(path.join(root, 'app', 'notes.txt'), 'a file');
    for (const baseDirectory of ['app/notes.txt', 'app/missing']) {
      const options = { storybookBaseDir: baseDirectory };
      expect(storybookBuildTarget({ ...input, options })).toBeUndefined();
    }
  });

  it('leaves out Storybook 6 and a project where Storybook does not resolve', () => {
    expect(storybookBuildTarget(writeProject('6.5.16'))).toBeUndefined();
    const input = writeProject('9.1.0');
    rmSync(path.join(input.cwd, 'node_modules'), { recursive: true });
    expect(storybookBuildTarget(input)).toBeUndefined();
  });
});

describe('withStorybookBuild', () => {
  it('asks once, on the first check with TurboSnap on, then reuses the stats file', async () => {
    let on = false;
    const { calls, check } = fakeChecks(() => on);
    vi.mocked(clack.confirm).mockResolvedValue(true);
    const wrapped = withStorybookBuild(check, { build: false, ask: true, rerun: 'rerun' });

    const [, off] = await wrapped();
    expect(off.title).toMatch(/^No storybook-static/);
    expect(clack.confirm).not.toHaveBeenCalled();
    on = true; // As after the fix that turns TurboSnap on.
    const [, built] = await wrapped();
    const [, again] = await wrapped();
    expect(built.title).toBe('preview.ts reaches 3 project files');
    expect(again.title).toBe('preview.ts reaches 3 project files');

    expect(clack.confirm).toHaveBeenCalledTimes(1);
    // Yes is the default, so Enter builds.
    expect(clack.confirm).toHaveBeenCalledWith(expect.objectContaining({ initialValue: true }));
    expect(calls.slice(2).every((file) => file?.endsWith('preview-stats.json'))).toBe(true);
  });

  it('asks when TurboSnap is on but its check warns', async () => {
    const { check } = fakeChecks(() => true);
    vi.mocked(clack.confirm).mockResolvedValue(false);
    const warned = async (statsFile?: string): Promise<Check[]> => {
      const [on, ...rest] = await check(statsFile);
      return [{ ...on, status: 'warn' }, ...rest];
    };

    await withStorybookBuild(warned, { build: false, ask: true, rerun: 'rerun' })();

    expect(clack.confirm).toHaveBeenCalledTimes(1);
  });

  it("doesn't ask again after a no, and points to the flag that builds", async () => {
    const { check } = fakeChecks(() => true);
    vi.mocked(clack.confirm).mockResolvedValue(false);
    const wrapped = withStorybookBuild(check, {
      build: false,
      ask: true,
      rerun: 'npx chromatic doctor --build-storybook',
    });

    await wrapped();
    const [, line] = await wrapped();

    expect(clack.confirm).toHaveBeenCalledTimes(1);
    expect(existsSync(record)).toBe(false);
    expect(line).not.toHaveProperty('storybookBuild');
    expect(stripVTControlCharacters(line.detail ?? '')).toBe(
      'Build Storybook into storybook-static with --stats-json. Or run npx chromatic doctor --build-storybook to build it into a temporary folder.'
    );
  });

  it('builds without asking with --build-storybook, and shows a failure in place of the line', async () => {
    const { check } = fakeChecks(() => true);
    vi.stubEnv('FAKE_FAIL', 'Error: Rollup failed to resolve import "x"');
    const wrapped = withStorybookBuild(check, { build: true, ask: false, rerun: 'rerun' });

    const [, line] = await wrapped();

    expect(clack.confirm).not.toHaveBeenCalled();
    expect(line).toMatchObject({
      status: 'info',
      title: "Couldn't build Storybook to show what preview imports",
    });
    expect(line.detail).toMatch(/^Storybook's build failed: exit code 1\.\nFull log: .*\.log$/);
  });

  it('says how to give Node more memory when Storybook runs out', async () => {
    const { check } = fakeChecks(() => true);
    vi.stubEnv(
      'FAKE_FAIL',
      'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory'
    );
    const wrapped = withStorybookBuild(check, { build: true, ask: false, rerun: 'rerun' });

    const [, line] = await wrapped();

    expect(line.detail).toContain('NODE_OPTIONS=--max-old-space-size=4096');
  });
});
