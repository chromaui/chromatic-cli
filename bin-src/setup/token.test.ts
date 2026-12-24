import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import * as clack from '@clack/prompts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { startFakeIndex } from './chromaticIndex.fake';
import type { Project } from './detect';
import { FileWriter } from './shared';
import { Session, tokenStep } from './token';

vi.mock('@clack/prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@clack/prompts')>();
  return {
    ...original,
    confirm: vi.fn(async () => true),
    password: vi.fn(),
    log: { ...original.log, info: vi.fn(), warn: vi.fn() },
    spinner: () => ({ start: vi.fn(), stop: vi.fn(), error: vi.fn() }),
  };
});

let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'token-test-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  vi.stubEnv('CHROMATIC_PROJECT_TOKEN', '');
  // Nothing answers, so the token check gives up at once.
  vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(clack.confirm).mockClear();
  vi.mocked(clack.password).mockReset();
  vi.mocked(clack.log.warn).mockClear();
  rmSync(root, { recursive: true, force: true });
});

const run = (interactive: boolean, projectToken: string) =>
  tokenStep(
    { gitRoot: root, interactive, writer: new FileWriter(false, root), flags: { projectToken } },
    { directory: root } as Project
  );

it('offers to save a --project-token token in a terminal', async () => {
  await run(true, 'chpt_flag');

  expect(clack.confirm).toHaveBeenCalledOnce();
  expect(readFileSync(path.join(root, '.env'), 'utf8')).toBe('CHROMATIC_PROJECT_TOKEN=chpt_flag\n');
});

it('saves nothing from --project-token when the answer is no', async () => {
  vi.mocked(clack.confirm).mockResolvedValueOnce(false);

  await run(true, 'chpt_flag');

  expect(existsSync(path.join(root, '.env'))).toBe(false);
});

it('says why it saved nothing when git tracks .env', async () => {
  writeFileSync(path.join(root, '.env'), '');
  execFileSync('git', ['add', '.env'], { cwd: root });

  await run(true, 'chpt_flag');

  expect(clack.log.warn).toHaveBeenCalledWith(
    "Didn't save the token: git tracks .env, so the token would be committed."
  );
  expect(readFileSync(path.join(root, '.env'), 'utf8')).toBe('');
});

it('warns and goes on without a token when none is set', async () => {
  const session: Session = {
    gitRoot: root,
    interactive: false,
    writer: new FileWriter(false, root),
    flags: {},
  };

  await tokenStep(session, { directory: root } as Project);

  expect(clack.log.warn).toHaveBeenCalledWith(
    'No project token. Set CHROMATIC_PROJECT_TOKEN before running Chromatic.'
  );
  expect(session.token).toBeUndefined();
});

describe('when Chromatic rejects the token', () => {
  let index: Awaited<ReturnType<typeof startFakeIndex>>;
  beforeEach(async () => {
    index = await startFakeIndex({ chpt_good: '0123456789abcdef01234567' });
    vi.stubEnv('CHROMATIC_INDEX_URL', index.url);
  });
  afterEach(() => index.close());

  it.each([
    ['from --project-token in a terminal', true],
    ['without a terminal', false],
  ])('stops on a token %s', async (_, interactive) => {
    await expect(run(interactive, 'chpt_bad')).rejects.toMatchObject({
      exitCode: 1,
      message: 'Invalid project token',
    });
    expect(existsSync(path.join(root, '.env'))).toBe(false);
  });

  it('asks again at the prompt, no longer offering the rejected one', async () => {
    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', 'chpt_bad');
    // Enter takes the offered token, then the user pastes another.
    vi.mocked(clack.password).mockResolvedValueOnce('').mockResolvedValueOnce('chpt_good');
    const session: Session = {
      gitRoot: root,
      interactive: true,
      writer: new FileWriter(false, root),
      flags: {},
    };

    await tokenStep(session, { directory: root } as Project);

    const asked = vi.mocked(clack.password).mock.calls.map(([prompt]) => prompt.message);
    expect(asked).toEqual([
      expect.stringContaining('or press Enter to use CHROMATIC_PROJECT_TOKEN'),
      'Paste your project token',
    ]);
    expect(session).toMatchObject({
      token: 'chpt_good',
      projectId: 'Project:0123456789abcdef01234567',
    });
    // A pasted token isn't set anywhere yet, so init offers to save it.
    expect(readFileSync(path.join(root, '.env'), 'utf8')).toBe(
      'CHROMATIC_PROJECT_TOKEN=chpt_good\n'
    );
  });
});

it.each([
  ['without a terminal', false, ''],
  ['when CHROMATIC_PROJECT_TOKEN already holds it', true, 'chpt_flag'],
])('neither asks nor saves a --project-token token %s', async (_, interactive, environment) => {
  vi.stubEnv('CHROMATIC_PROJECT_TOKEN', environment);

  await run(interactive, 'chpt_flag');

  expect(clack.confirm).not.toHaveBeenCalled();
  expect(existsSync(path.join(root, '.env'))).toBe(false);
});

it.each([
  [
    "the config file's projectToken over CHROMATIC_PROJECT_TOKEN",
    '"chpt_config"',
    'chpt_shell',
    'chpt_config',
  ],
  ["the project's .env when nothing else sets a token", undefined, undefined, 'chpt_dotenv'],
  [
    'CHROMATIC_PROJECT_TOKEN over a projectToken that is not a string',
    '123',
    'chpt_shell',
    'chpt_shell',
  ],
])('uses %s, as a build would', async (_, configToken, environment, expected) => {
  vi.stubEnv('CHROMATIC_PROJECT_TOKEN', environment);
  if (configToken) {
    writeFileSync(path.join(root, 'chromatic.config.json'), `{ "projectToken": ${configToken} }\n`);
  }
  writeFileSync(path.join(root, '.env'), 'CHROMATIC_PROJECT_TOKEN=chpt_dotenv\n');
  const session: Session = {
    gitRoot: root,
    interactive: false,
    writer: new FileWriter(false, root),
    flags: {},
  };

  await tokenStep(session, { directory: root } as Project);

  expect(session.token).toBe(expected);
});

it.each([
  ['.env.custom', 'chpt_custom'],
  ['~/.env.custom', 'chpt_custom'],
  ['', 'chpt_dotenv'],
])(
  'uses the .env file DOTENV_CONFIG_PATH names, %j, from the project, as a build would',
  async (configured, expected) => {
    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', undefined);
    vi.stubEnv('HOME', root);
    vi.stubEnv('DOTENV_CONFIG_PATH', configured);
    writeFileSync(path.join(root, '.env'), 'CHROMATIC_PROJECT_TOKEN=chpt_dotenv\n');
    writeFileSync(path.join(root, '.env.custom'), 'CHROMATIC_PROJECT_TOKEN=chpt_custom\n');
    const session: Session = {
      gitRoot: root,
      interactive: false,
      writer: new FileWriter(false, root),
      flags: {},
    };

    await tokenStep(session, { directory: root } as Project);

    expect(session.token).toBe(expected);
  }
);
