#!/usr/bin/env node

import { $ } from 'execa';

import { main as publishAction } from './publishAction.mjs';

async function main() {
  const { stdout: status } = await $`git status --porcelain`;
  if (status) {
    console.error(`❗️ Working directory is not clean:\n${status}`);
    return;
  }

  const { stdout: nextVersion } = await $`auto shipit --dry-run --quiet`;

  // `auto` returns an empty version when there is nothing to release, e.g. when every PR merged
  // since the last release is labeled `skip-release`.
  if (!nextVersion) {
    console.info('⏭️ Nothing to release, skipping');
    return;
  }

  await build(nextVersion);
  await $({ stdout: 'inherit', stderr: 'inherit' })`auto shipit`;

  if (process.env.GITHUB_EVENT_NAME === 'push' && process.env.GITHUB_REF === 'refs/heads/main') {
    await publishAction('latest');
  } else {
    console.info(`📌 Temporarily bumping version to '${nextVersion}' for canary release`);
    await $`npm --no-git-tag-version version ${nextVersion}`;
    await publishAction('canary');
    console.info('🧹 Resetting changes');
    await $`git reset --hard`;
  }
}

async function build(nextVersion) {
  console.info(`📌 Temporarily bumping version to '${nextVersion}' for build step`);
  await $`npm --no-git-tag-version version ${nextVersion}`;

  console.info('📦 Building with new version');
  await $({
    stdio: 'inherit',
    env: {
      ...process.env,
      SENTRY_RELEASE: nextVersion,
    },
  })`yarn build`;

  console.info('🧹 Resetting changes to let `auto` do its thing');
  await $`git reset --hard`;

  console.info('🌐 Sending sourcemaps to Sentry');
  // `sentry sourcemap inject` and `upload` take one directory per run.
  await $({ stdout: 'inherit', stderr: 'inherit' })`sentry sourcemap inject dist`;
  await $({ stdout: 'inherit', stderr: 'inherit' })`sentry sourcemap inject action`;
  // In CI, `upload` waits up to five minutes for Sentry to process the files and fails if
  // processing does. `--no-wait` keeps a slow Sentry from failing the release before npm publish.
  await $({
    stdout: 'inherit',
    stderr: 'inherit',
  })`sentry sourcemap upload --release=${nextVersion} --dist=cli --no-wait dist`;
  await $({
    stdout: 'inherit',
    stderr: 'inherit',
  })`sentry sourcemap upload --release=${nextVersion} --dist=action --no-wait action`;

  console.info('🚀 Creating new release in Sentry');
  await $({ stdout: 'inherit', stderr: 'inherit' })`sentry release create ${nextVersion}`;

  // Without a matching repository integration, `--auto` falls back to the local git history, and
  // when the previous release's commit is missing it reads the last 20 commits.
  console.info('🔗 Associating commits with release');
  await $({
    stdout: 'inherit',
    stderr: 'inherit',
  })`sentry release set-commits ${nextVersion} --auto`;

  console.info('🧹 Removing sourcemaps from build');
  await $`yarn clean:sourcemaps`;

  console.info('✅ Build with new version completed, ready for auto!');
}

await main();
