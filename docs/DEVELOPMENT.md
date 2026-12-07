# Development

## Building and running locally

This project uses `yarn 4`. If you have `yarn 1` installed globally, it is recommended that you run `corepack enable` so that the version of yarn set in `packageManager` in `package.json` is used for this project. You may have to install `corepack`, [see the installation instructions](https://yarnpkg.com/corepack#installation) for more information.

1. Ensure `yarn -v` shows that you're using `yarn 4` for the project
2. Install all dependencies with `yarn install`
3. Build + watch the code locally: `yarn dev`
4. Run a build of all the CLI's stories against a Chromatic project: `yarn chromatic -t <token>`.

### Running against staging

```bash
CHROMATIC_INDEX_URL=https://index.staging-chromatic.com yarn chromatic -t <token>
```

### Running against development

To test against a local development version of the Chromatic stack, use

```bash
CHROMATIC_INDEX_URL=https://index.dev-chromatic.com yarn chromatic -t <token>
```

To only test a small number of test stories as a smoke test, use:

```bash
SMOKE_TEST=1 CHROMATIC_INDEX_URL=https://index.dev-chromatic.com yarn chromatic -t <token>
```

### Running another project against local CLI

#### Call CLI directly

```
node /path/to/cli/repo/dist/bin.cjs -t <token>
```

_This should work in most cases. However, if you run into weird issues, try the symlink version below._

#### Symlink CLI

1. Navigate to the project you'd like to run builds against
2. Add `chromatic` to your dependencies

   ```
   yarn add chromatic
   ```

3. Use [yarn link](https://yarnpkg.com/cli/link) to symlink your local CLI repo

   ```
   yarn link /path/to/cli/repo
   ```

4. Run your build

   ```
   yarn chromatic -t <token>
   ```

You can also combine this with the `CHROMATIC_INDEX_URL` environment variable to run the build against different versions of Chromatic.

Builds without `SENTRY_RELEASE` (such as local and CI builds) and runs against an index other than production Chromatic don't report errors to Sentry by default. To check what one sends, run it with `DISABLE_ERROR_MONITORING=false`; its events are tagged with the `development` environment.

Also note: Since your `chromatic` dependency is symlinked, you can build your local CLI and your project will automatically get the updated code.

## Test organization

Tests normally live in `<module>.test.ts`. When a module's test suite becomes large, split substantial, cohesive behavioral concerns into `<module>.<concern>.test.ts`, such as `manifest.hashing.test.ts` or `projectFiles.ignoredPaths.test.ts`. Keep general coverage in `<module>.test.ts`.

## Publishing a new version

We use `auto` to automate the release process. Versions are bumped, tags are created and the changelog is updated automatically. A release runs when a PR merges to `main` and changes the published package or its dependencies (see the `push.paths` filter in `.github/workflows/release.yml`), unless that PR is labelled `skip-release`. Every PR needs one bump label (`major`, `minor`, `patch`) and one release label (`release`, `skip-release`); the [`open-pull-requests`](../.agents/skills/open-pull-requests/SKILL.md) skill explains which to pick and when and how to write release notes.

We have two types of releases:

- `latest` releases are the general audience production releases, used by most people. Automatically created when merging a PR with the `release` label.
- `canary` releases are intended for testing purposes and should not be used in production, as they may only work against a staging or dev environment. Automatically created on every PR that changes the package source, its build, or the release process (see the `paths` filter in `.github/workflows/release.yml`), but does not auto-publish the GitHub Action.

> For GitHub Actions, we may manually publish `chromaui/action-canary`.

A script is provided to manually publish the GitHub Action, though it's typically only necessary for `action-canary` releases:

```sh
yarn publish-action <canary|latest>
```

It publishes the bundle already in `action/`, so build it first with `SENTRY_RELEASE=<version> yarn build`. Without `SENTRY_RELEASE`, the bundle is a development build and doesn't report errors to Sentry by default.
