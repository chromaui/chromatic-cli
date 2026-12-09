import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import * as clack from '@clack/prompts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { Project } from './detect';
import { FileWriter } from './shared';
import { Session, tokenStep } from './token';

vi.mock('@clack/prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@clack/prompts')>();
  return {
    ...original,
    confirm: vi.fn(async () => true),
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
