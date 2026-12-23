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
 * Every file that can affect every story, rolled up: what the builder's composition roots reach,
 * stopping at story files, plus every hashed file that no story or preview reaches and what it
 * imports, unless only an untraced file reaches it. Preview files are left to
 * `STORYBOOK_PREVIEW_KEY`; see `collectStorybookFiles`.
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
 * The allowlisted config files in the config directory, read off disk: `main.*`, `preview.*`,
 * `preview-head.html` and `preview-body.html`. The bundler never sees `main.*` or the HTML files,
 * so no module hash can see them change; `preview.*` is swept too on purpose. The Index requires
 * this entry, so an E2E build, which has no config directory, stores the roll-up of no files; see
 * `ManifestInput.e2ePackage`.
 *
 * `package.json` and lockfiles deliberately have no key here, even though they are also not modules.
 * v1 diffed them only to derive changed package *names*; v2 content-hashes the installed files that
 * are in the graph, which covers a dependency change more precisely, except for files the stats
 * leave out, such as assets Vite builds reference from CSS with `url()`. Hashing manifest bytes on
 * top would recapture everything on lockfile churn that v1 correctly captures nothing for.
 */
export const STORYBOOK_CONFIG_KEY = 'storybookConfigFiles';

/**
 * The files in the configured static directories, read off disk. Storybook serves them by URL, so
 * no module hash can see them change.
 */
export const STATIC_FILES_KEY = 'staticFiles';

/**
 * The files matching the user's `--externals` globs, rolled up. The user names these because they
 * affect the built Storybook in a way no trace can see (a Tailwind config, a global stylesheet), so
 * the Index bails TurboSnap when this entry moves between a build and its baseline, as v1 bails when
 * such a file is in the git diff. See `hashOutOfGraphFiles`.
 */
export const EXTERNALS_KEY = 'externals';

export type StorybookFileKey =
  | typeof STORYBOOK_PREVIEW_KEY
  | typeof STORYBOOK_GLOBALS_KEY
  | typeof STORYBOOK_VERSION_KEY
  | typeof STORYBOOK_CONFIG_KEY
  | typeof STATIC_FILES_KEY
  | typeof EXTERNALS_KEY;
