import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { commit, root, uiConfig, writePackage } from './__fixtures__/doctorRepository';
import { collectChecks, main } from './doctor';
import { startFakeIndex } from './setup/chromaticIndex.fake';

// The registry, as doctor's update check reads it: releases a year old, past any release-age gate.
vi.mock('../node-src/lib/checkForUpdates', async (importOriginal) => {
  const original = await importOriginal<typeof import('../node-src/lib/checkForUpdates')>();
  const old = '2025-01-01T00:00:00.000Z';
  const published = { '16.9.9': old, '16.9.12': old, '16.14.0': old, '18.0.1': old };
  return { ...original, fetchReleases: async () => ({ latest: '18.0.1', published }) };
});

describe('projectId', () => {
  const id = '6af754c5146235893e94bea3';
  const other = '0123456789abcdef01234567';

  // Each test names its own token: doctor looks each one up once per run.
  async function projectIdCheck(
    config: object,
    token: string,
    project: { readsId?: boolean } = {}
  ) {
    writeFileSync(path.join(root, 'chromatic.config.json'), JSON.stringify(config));
    commit();
    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', token);
    const index = await startFakeIndex({ [token]: id }, project);
    vi.stubEnv('CHROMATIC_INDEX_URL', index.url);
    try {
      const checks = await collectChecks(root, ['--skip-update-check']);
      return checks.find((check) => check.title.includes('projectId'));
    } finally {
      await index.close();
    }
  }

  it.each(['chpt_0123456789ab', 'Project:chpt_0123456789ab', ' project:chpt_0123456789ab'])(
    'catches a project token pasted in as %j, and masks it in the fix',
    async (projectId) => {
      const check = await projectIdCheck({ projectId }, `chpt_pasted${projectId.length}`);

      expect(check).toMatchObject({
        status: 'warn',
        title: 'projectId is a project token, not a project ID',
        fix: { id: 'projectId.set', secrets: expect.arrayContaining([projectId]) },
      });
      expect(check?.title + (check?.detail ?? '')).not.toContain('0123456789ab');
    }
  );

  it.each([
    id,
    `project:${id}`,
    `Project:${id.slice(1)}`,
    `Project:${id}0`,
    `App:${id}`,
    ` Project:${id}`,
  ])(
    "warns that %j isn't Project: and 24 hex characters, without showing it",
    async (projectId) => {
      const check = await projectIdCheck({ projectId }, '');

      expect(check).toMatchObject({
        status: 'warn',
        title: "projectId isn't Project: followed by 24 hex characters",
      });
    }
  );

  it('reports a missing projectId without a fix when there is no token to look it up', async () => {
    const check = await projectIdCheck({}, '');

    expect(check).toMatchObject({ status: 'info', title: 'No projectId in the config file' });
    expect(check?.fix).toBeUndefined();
  });

  it("passes a projectId that's the token's project, in either case", async () => {
    expect(await projectIdCheck({ projectId: `Project:${id}` }, 'chpt_same1')).toMatchObject({
      status: 'pass',
      title: `projectId Project:${id} is the project token's project`,
    });
    expect(
      await projectIdCheck({ projectId: `Project:${id.toUpperCase()}` }, 'chpt_same2')
    ).toMatchObject({ status: 'pass' });
  });

  it("warns about another project's ID and offers the token's, asking first", async () => {
    const check = await projectIdCheck({ projectId: `Project:${other}` }, 'chpt_other');

    expect(check).toMatchObject({
      status: 'warn',
      title: `projectId Project:${other} is another project's`,
    });
    expect(check?.fix?.question).toBeDefined();
    expect(JSON.parse(check?.fix?.edits[0].content ?? '{}')).toEqual({
      projectId: `Project:${id}`,
    });
  });

  it.each([
    ['another project', other, true],
    ['the same project', id, false],
  ])("asks before replacing a malformed ID that names %s, so --yes can't", async (_, hex, asks) => {
    for (const projectId of [hex, `project:${hex}`]) {
      const check = await projectIdCheck({ projectId }, `chpt_malformed${projectId.length}${asks}`);

      expect(check?.fix?.id).toBe('projectId.set');
      expect(check?.fix?.question !== undefined).toBe(asks);
    }
  });

  it("offers to add the token's project ID when the config has none", async () => {
    const check = await projectIdCheck({}, 'chpt_missing');

    expect(check).toMatchObject({ status: 'warn', fix: { id: 'projectId.add' } });
    expect(check?.fix?.question).toBeUndefined();
    expect(JSON.parse(check?.fix?.edits[0].content ?? '{}')).toEqual({
      projectId: `Project:${id}`,
    });
  });

  it("doesn't judge a projectId it can't compare with the token's project", async () => {
    const check = await projectIdCheck({ projectId: `Project:${other}` }, 'chpt_refused', {
      readsId: false,
    });

    expect(check).toMatchObject({
      status: 'info',
      title: `projectId is Project:${other}; doctor couldn't check it against the project token`,
    });
    expect(check?.fix).toBeUndefined();
  });

  it.each([
    ['--apply projectId.add', ['--apply', 'projectId.add']],
    ['--fix --yes', ['--fix', '--yes']],
  ])('adds the ID with %s, and a rerun changes nothing', async (_, flags) => {
    writePackage('ui', true);
    // chromatic is already a dependency, so --yes installs nothing.
    writeFileSync(
      path.join(root, 'packages', 'ui', 'package.json'),
      JSON.stringify({
        name: 'ui',
        scripts: { 'build-storybook': 'storybook build' },
        devDependencies: { chromatic: '^18.0.0' },
      })
    );
    commit();
    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', `chpt_add${flags.length}${flags[1].length}`);
    const index = await startFakeIndex({ [`chpt_add${flags.length}${flags[1].length}`]: id });
    vi.stubEnv('CHROMATIC_INDEX_URL', index.url);
    process.chdir(root);
    const run = () => main(['--project', 'packages/ui', '--skip-update-check', ...flags]);
    try {
      await run();
      const written = readFileSync(uiConfig(), 'utf8');
      expect(JSON.parse(written)).toMatchObject({ projectId: `Project:${id}` });

      await run();
      expect(readFileSync(uiConfig(), 'utf8')).toBe(written);
    } finally {
      await index.close();
    }
  });
});
