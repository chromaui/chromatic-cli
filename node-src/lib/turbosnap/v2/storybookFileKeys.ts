/**
 * The synthetic keys in the manifest's `storybookConfigHashes` map. They share one namespace and one
 * invariant, so they are declared together: a canonical relative path always starts with `./` or
 * `../`, so none of these bare names can collide with a real file.
 */

/**
 * Every `<configDir>/preview.*` subtree, unioned and rolled up; see `collectStorybookFiles`.
 * One category entry rather than one entry per preview path, so the map stays a homogeneous set of
 * category roll-ups.
 */
export const STORYBOOK_PREVIEW_KEY = 'preview';

/**
 * Every file that can affect every story, rolled up. The flow goes:
 *
 * 1. We walk from the builder entry point until we reach story files, collecting the dependencies
 *    of each file (these are all part of Storybook rendering)
 * 2. We locate remaining files that are not part of story dependencies and collect their
 *    dependencies (these are files that could be part of the builder entry point walk but the
 *    builder graph is disconnected)
 * 3. We roll up the hashes of all files found in steps 1 and 2 into a single hash, which is stored
 *    under this key. This ensures that any change in these files will trigger a rebuild of the
 *    Storybook preview.
 */
export const STORYBOOK_GLOBALS_KEY = 'storybookGlobals';

/**
 * The installed Storybook version. Unlike every other entry this is a version string rather than a
 * hash, because the preview core runtime is served outside the module graph on webpack and rspack;
 * see `resolveStorybookVersion`. An E2E build stores its E2E package and that package's version
 * instead, such as `@chromatic-com/vitest@1.0.2`; see `ManifestInput.e2ePackage`.
 */
export const STORYBOOK_VERSION_KEY = 'storybookVersion';

/**
 * The Storybook config directory and the static directories: Storybook inputs that are never bundler
 * inputs, so no module hash can see them change. The Index requires the config entry, so an E2E
 * build, which has no config directory, stores the roll-up of no files; see `ManifestInput.e2ePackage`.
 *
 * `package.json` and lockfiles deliberately have no key here, even though they are also not modules.
 * v1 diffed them only to derive changed package *names*; v2 content-hashes the installed packages
 * the graph reaches, which covers a dependency change more precisely: a story roll-up hashes the
 * package's files in the graph, and `preview` and `storybookGlobals` hash every file the package
 * ships, its own `package.json` included. Story roll-ups still miss files the stats leave out, such
 * as assets Vite builds reference from CSS with `url()`. Hashing the project's manifests on top
 * would recapture everything on lockfile churn that v1 correctly captures nothing for.
 */
export const STORYBOOK_CONFIG_KEY = 'storybookConfigFiles';

/** The static directories; see `STORYBOOK_CONFIG_KEY`. */
export const STATIC_FILES_KEY = 'staticFiles';

/**
 * The files matching the user's `--externals` globs, rolled up. The user names these because they
 * affect the built Storybook in a way no trace can see (a Tailwind config, a global stylesheet), so
 * the Index bails TurboSnap when this entry moves between a build and its baseline, as v1 bails when
 * such a file is in the git diff. See `hashOutOfGraphFiles`.
 */
export const EXTERNALS_KEY = 'externals';

/**
 * Every synthetic key in `storybookConfigHashes`. A canonical file path always starts `./` or `../`,
 * so none of these bare names can collide with one; see the note at the top of this file.
 */
export type StorybookFileKey =
  | typeof STORYBOOK_PREVIEW_KEY
  | typeof STORYBOOK_GLOBALS_KEY
  | typeof STORYBOOK_VERSION_KEY
  | typeof STORYBOOK_CONFIG_KEY
  | typeof STATIC_FILES_KEY
  | typeof EXTERNALS_KEY;
