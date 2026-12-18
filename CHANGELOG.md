# v19.0.3 (Fri Dec 18 2026)

#### 🐛 Bug Fix

- List changed files on git older than 2.28 again [#1925](https://github.com/chromaui/chromatic-cli/pull/1925) ([@codykaup](https://github.com/codykaup))
- Run the share upload on runTask instead of Listr [#1922](https://github.com/chromaui/chromatic-cli/pull/1922) ([@codykaup](https://github.com/codykaup))
- Add a verify recipe for share() from chromatic/node [#1924](https://github.com/chromaui/chromatic-cli/pull/1924) ([@codykaup](https://github.com/codykaup))
- Find TurboSnap 2.0's stories entry when Storybook was built outside the project [#1912](https://github.com/chromaui/chromatic-cli/pull/1912) ([@codykaup](https://github.com/codykaup))
- Keep writes to a closed stdout or stderr out of Sentry [#1907](https://github.com/chromaui/chromatic-cli/pull/1907) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v19.0.2 (Fri Dec 18 2026)

### Release Notes

#### Trace dependency bumps in packages with a dot in their name ([#1917](https://github.com/chromaui/chromatic-cli/pull/1917))

**Upgrading a dependency with a dot in its name, such as `chart.js` or `lodash.merge`, now retests the stories that import it.** Before, TurboSnap could miss the upgrade and skip the build, so those stories weren't captured.

#### Ask for --project instead of waiting at doctor's picker under --yes ([#1915](https://github.com/chromaui/chromatic-cli/pull/1915))

**`chromatic doctor --yes` no longer waits for an answer when it finds several projects.** At a monorepo root with more than one project set up with Chromatic, `doctor --yes` now lists the projects and exits with code 2, as it does in CI. Pass `--project <directory>` to choose which project to check.

---

#### 🐛 Bug Fix

- Trace dependency bumps in packages with a dot in their name [#1917](https://github.com/chromaui/chromatic-cli/pull/1917) ([@codykaup](https://github.com/codykaup))
- Add a verify recipe for TurboSnap 1.0's package-file fallback [#1920](https://github.com/chromaui/chromatic-cli/pull/1920) ([@codykaup](https://github.com/codykaup))
- Render the JUnit report step with Clack [#1923](https://github.com/chromaui/chromatic-cli/pull/1923) ([@codykaup](https://github.com/codykaup))
- Merge pull request #1921 from chromaui/cody/cap-6098-doctor-yes-journeys [#1921](https://github.com/chromaui/chromatic-cli/pull/1921) ([@codykaup](https://github.com/codykaup))
- Keep package files out of the TurboSnap 1.0 debug log [#1918](https://github.com/chromaui/chromatic-cli/pull/1918) ([@codykaup](https://github.com/codykaup))
- Fix `--untraced` and `--externals` globs named like `constructor` or `toString` matching every file [#1916](https://github.com/chromaui/chromatic-cli/pull/1916) ([@codykaup](https://github.com/codykaup))
- Declare one metadata file per target path [#1914](https://github.com/chromaui/chromatic-cli/pull/1914) ([@codykaup](https://github.com/codykaup))
- Ask for --project instead of waiting at doctor's picker under --yes [#1915](https://github.com/chromaui/chromatic-cli/pull/1915) ([@codykaup](https://github.com/codykaup))
- Merge pull request #1919 from chromaui/codykaup/cap-6119-recipe [#1919](https://github.com/chromaui/chromatic-cli/pull/1919) ([@codykaup](https://github.com/codykaup))
- Merge pull request #1913 from chromaui/codykaup/cap-6013 [#1913](https://github.com/chromaui/chromatic-cli/pull/1913) ([@codykaup](https://github.com/codykaup))
- Merge pull request #1911 from chromaui/codykaup/cap-6211 [#1911](https://github.com/chromaui/chromatic-cli/pull/1911) ([@codykaup](https://github.com/codykaup))
- Rerun the failed Capture review run when a Capture member approves [#1910](https://github.com/chromaui/chromatic-cli/pull/1910) ([@codykaup](https://github.com/codykaup))
- Bump the storybook group across 1 directory with 4 updates [#1903](https://github.com/chromaui/chromatic-cli/pull/1903) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump eslint from 9.39.4 to 10.16.0 [#1905](https://github.com/chromaui/chromatic-cli/pull/1905) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump semver from 7.8.5 to 7.8.6 [#1902](https://github.com/chromaui/chromatic-cli/pull/1902) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Move fanout's --files listing into a function [#1908](https://github.com/chromaui/chromatic-cli/pull/1908) ([@codykaup](https://github.com/codykaup))
- Bump prettier from 3.10.1 to 3.10.2 [#1904](https://github.com/chromaui/chromatic-cli/pull/1904) ([@dependabot[bot]](https://github.com/dependabot[bot]))

#### Authors: 2

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v19.0.1 (Thu Dec 17 2026)

### Release Notes

#### Find story files in TurboSnap 2.0 for a Storybook built in another directory ([#1906](https://github.com/chromaui/chromatic-cli/pull/1906))

**TurboSnap 2.0 now properly locates your stories when your Storybook is built in a different directory than the one Chromatic runs in.**

#### Name an outdated builder-vite when TurboSnap 2.0 bails on a configuration change ([#1867](https://github.com/chromaui/chromatic-cli/pull/1867))

**The CLI now says when an older Storybook is why TurboSnap 2.0 ran a full build.** Storybook's Vite builder before 10.6.8 leaves some modules out of the stats TurboSnap reads, so a change to a file behind one of them makes TurboSnap 2.0 run a full build. When that happens, the "TurboSnap 2.0 disabled" warning now names your installed `@storybook/builder-vite` version. Upgrade Storybook to 10.6.8 or later to fix it. What your builds capture doesn't change.

#### Time out each upload attempt ([#1892](https://github.com/chromaui/chromatic-cli/pull/1892))

A stalled upload to Chromatic's storage now times out and retries after about a minute, plus extra time for large files, instead of waiting for the operating system to drop the connection, which could take around 16 minutes. If uploads from your network are slow enough to hit the timeout, raise the base with the `CHROMATIC_UPLOAD_TIMEOUT` environment variable, in milliseconds (default `60000`).

#### Run at most 2 git show at once in the TurboSnap 1.0 package-file fallback ([#1857](https://github.com/chromaui/chromatic-cli/pull/1857))

**TurboSnap no longer recaptures every story by mistake in some large repositories.** When TurboSnap can't read your dependency changes from the lockfile, it compares your `package.json` files against earlier builds instead. In repositories with many packages and many earlier builds, some of those comparisons timed out, and TurboSnap treated each timeout as a dependency change. The CLI now runs fewer comparisons at once, so they finish, and in our tests this step's peak memory dropped by about 70%, from 1.3 GB to 400 MB.

---

#### 🐛 Bug Fix

- Find story files in TurboSnap 2.0 for a Storybook built in another directory [#1906](https://github.com/chromaui/chromatic-cli/pull/1906) ([@codykaup](https://github.com/codykaup))
- Return --patch-build to its starting branch without git checkout - [#1885](https://github.com/chromaui/chromatic-cli/pull/1885) ([@codykaup](https://github.com/codykaup))
- Name an outdated builder-vite when TurboSnap 2.0 bails on a configuration change [#1867](https://github.com/chromaui/chromatic-cli/pull/1867) ([@codykaup](https://github.com/codykaup))
- Time out each upload attempt [#1892](https://github.com/chromaui/chromatic-cli/pull/1892) ([@jmhobbs](https://github.com/jmhobbs))
- Log the network error when an upload retries [#1891](https://github.com/chromaui/chromatic-cli/pull/1891) ([@jmhobbs](https://github.com/jmhobbs))
- Warn in doctor when a script's --only-changed overrides onlyChanged: false [#1871](https://github.com/chromaui/chromatic-cli/pull/1871) ([@codykaup](https://github.com/codykaup))
- Keep error messages in debug output and log files [#1882](https://github.com/chromaui/chromatic-cli/pull/1882) ([@codykaup](https://github.com/codykaup))
- Name the stats flag a build adds in doctor's build command check [#1872](https://github.com/chromaui/chromatic-cli/pull/1872) ([@codykaup](https://github.com/codykaup))
- Keep the git-not-installed error out of Sentry [#1832](https://github.com/chromaui/chromatic-cli/pull/1832) ([@codykaup](https://github.com/codykaup))
- Check that every file webpack built reaches the TurboSnap 2.0 manifest [#1880](https://github.com/chromaui/chromatic-cli/pull/1880) ([@codykaup](https://github.com/codykaup))
- Name the git command that timed out [#1881](https://github.com/chromaui/chromatic-cli/pull/1881) ([@codykaup](https://github.com/codykaup))
- Ignore Storybook major updates in Dependabot [#1879](https://github.com/chromaui/chromatic-cli/pull/1879) ([@codykaup](https://github.com/codykaup))
- Add a verify recipe for npm lockfile changes in a nested workspace [#1884](https://github.com/chromaui/chromatic-cli/pull/1884) ([@codykaup](https://github.com/codykaup))
- Add a fan-out count and an equivalence run for behavior-preserving changes [#1873](https://github.com/chromaui/chromatic-cli/pull/1873) ([@codykaup](https://github.com/codykaup))
- Add a Node API recipe to verify-chromatic-cli [#1887](https://github.com/chromaui/chromatic-cli/pull/1887) ([@codykaup](https://github.com/codykaup))
- Merge pull request #1889 from chromaui/codykaup/cap-6055 [#1889](https://github.com/chromaui/chromatic-cli/pull/1889) ([@codykaup](https://github.com/codykaup))
- Delete dead internal code in tasks, uploadZip and verify [#1883](https://github.com/chromaui/chromatic-cli/pull/1883) ([@codykaup](https://github.com/codykaup))
- Merge pull request #1898 from chromaui/codykaup/cap-6192-greptile-auto-approve [#1898](https://github.com/chromaui/chromatic-cli/pull/1898) ([@codykaup](https://github.com/codykaup))
- Merge pull request #1886 from chromaui/codykaup/cap-6142 [#1886](https://github.com/chromaui/chromatic-cli/pull/1886) ([@codykaup](https://github.com/codykaup))
- Tell contributors about CodeRabbit's `coderabbit` label [#1897](https://github.com/chromaui/chromatic-cli/pull/1897) ([@codykaup](https://github.com/codykaup))
- Add a verify-chromatic-cli recipe for the GitHub Action [#1888](https://github.com/chromaui/chromatic-cli/pull/1888) ([@codykaup](https://github.com/codykaup))
- Add a Greptile review config for the CLI [#1895](https://github.com/chromaui/chromatic-cli/pull/1895) ([@codykaup](https://github.com/codykaup))
- Run the Capture review check on pull_request [#1896](https://github.com/chromaui/chromatic-cli/pull/1896) ([@codykaup](https://github.com/codykaup))
- Let CodeRabbit approve Capture's pull requests [#1890](https://github.com/chromaui/chromatic-cli/pull/1890) ([@codykaup](https://github.com/codykaup))
- Bump @antfu/ni from 0.21.12 to 30.6.0 [#1813](https://github.com/chromaui/chromatic-cli/pull/1813) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@codykaup](https://github.com/codykaup))
- Share one module-key lookup across the TurboSnap 2.0 stats graph [#1854](https://github.com/chromaui/chromatic-cli/pull/1854) ([@codykaup](https://github.com/codykaup))
- Run at most 2 git show at once in the TurboSnap 1.0 package-file fallback [#1857](https://github.com/chromaui/chromatic-cli/pull/1857) ([@codykaup](https://github.com/codykaup))
- Stop reporting TurboSnap 1.0 bails to Sentry [#1870](https://github.com/chromaui/chromatic-cli/pull/1870) ([@codykaup](https://github.com/codykaup))
- Bump the npm_and_yarn group across 7 directories with 2 updates [#1839](https://github.com/chromaui/chromatic-cli/pull/1839) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump eslint-plugin-jsdoc from 62.9.0 to 65.7.2 [#1875](https://github.com/chromaui/chromatic-cli/pull/1875) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump eslint-plugin-simple-import-sort from 12.1.1 to 14.0.0 [#1876](https://github.com/chromaui/chromatic-cli/pull/1876) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Offer doctor's Storybook build when a chromatic script passes -d [#1858](https://github.com/chromaui/chromatic-cli/pull/1858) ([@codykaup](https://github.com/codykaup))
- Keep the React Native --only-changed failure out of Sentry [#1853](https://github.com/chromaui/chromatic-cli/pull/1853) ([@codykaup](https://github.com/codykaup))
- Keep connection failures to the index out of Sentry [#1861](https://github.com/chromaui/chromatic-cli/pull/1861) ([@codykaup](https://github.com/codykaup))
- End auto's release notes at the first HTML comment [#1868](https://github.com/chromaui/chromatic-cli/pull/1868) ([@codykaup](https://github.com/codykaup))

#### Authors: 3

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v19.0.0 (Mon Dec 14 2026)

### Release Notes

#### Turn TurboSnap on by default and add flag to disable ([#1793](https://github.com/chromaui/chromatic-cli/pull/1793))

**Chromatic CLI 19.0.0 is here!** This release includes breaking changes. Here's what you need to know before upgrading.

**🚀 TurboSnap is on by default**

Chromatic now captures only the stories affected by your changes and reuses existing snapshots for the rest. No configuration required.

Before upgrading, run `npx chromatic@latest doctor` to check for files TurboSnap might miss (like external stylesheets or fonts) and incompatible build commands.

- **Custom build commands** now receive `--stats-json`. Prebuilt Storybooks without stats still capture every story.
- **E2E, React Native, and builds targeting specific stories** remain opt-in.
- **Prefer full builds?** Pass `--no-only-changed`, set `"onlyChanged": false` in your config, or use `onlyChanged: false` in the GitHub Action.

Branch globs still work. `--only-changed=true` and `--only-changed=false` now toggle TurboSnap instead of matching branch names.

**⚠️ Stricter CLI validation**

Invalid arguments now stop the build with exit code `254` instead of being ignored or producing a warning.

| Check your scripts for | Use instead |
| --- | --- |
| `--ci=1` or `--ci=True` | `--ci` or `--ci=true` |
| `--branch-name $BRANCH` when unset | `--branch-name "$BRANCH"` |
| `--log-prefix --x` | `--log-prefix=--x` |
| Bundled flags like `-bt` | `-b <script> -t <token>` |

Unknown commands, invalid values, missing arguments, duplicate single-value flags, and extra arguments to `doctor` or `init` now fail too. Empty project tokens still work with `--skip`.

**🗑️ Removed options**

- `--preserve-missing` (including its negated forms) and the Action's `preserveMissing` input.
- The GitHub Action's unused `token` input.
- The unused `CHROMATIC_TIMEOUT` environment variable.

**🔢 Updated exit codes**

If your CI handles specific exit codes, update these checks:

| Error | Before | Now |
| --- | --- | --- |
| Missing `scripts` in `package.json` | `252` | `254` |
| Cannot find a merge base with `--patch-build` | `255` | `103` |
| Storybook or E2E build timeout | `105` / `51` | `106` |

**📦 Node API changes**

- Use `ctx.task` instead of the removed `Context.environment`, `Context.activity`, and `Context.title` fields. Diagnostics no longer include `environment`.
- Removed `Flags.preserveMissing`, `Options.preserveMissingSpecs`, and `Environment.CHROMATIC_TIMEOUT`.
- `run()` and `share()` now report a missing `scripts` block without terminating your process.
- `run({ argv })` rejects invalid arguments. Check `err.exitCode === 254` to handle them.

---

#### 💥 Breaking Change

- Fail on unknown flags and commands with exit 254 [#1869](https://github.com/chromaui/chromatic-cli/pull/1869) ([@codykaup](https://github.com/codykaup))
- Exit 106 when the build command times out [#1845](https://github.com/chromaui/chromatic-cli/pull/1845) ([@codykaup](https://github.com/codykaup))
- Remove Context.title from chromatic/node [#1844](https://github.com/chromaui/chromatic-cli/pull/1844) ([@codykaup](https://github.com/codykaup))
- Show the merge base error when --patch-build names a branch git can't resolve [#1831](https://github.com/chromaui/chromatic-cli/pull/1831) ([@codykaup](https://github.com/codykaup))
- Remove the unused CHROMATIC_TIMEOUT environment variable [#1826](https://github.com/chromaui/chromatic-cli/pull/1826) ([@codykaup](https://github.com/codykaup))
- Remove the Action's unused token input [#1828](https://github.com/chromaui/chromatic-cli/pull/1828) ([@codykaup](https://github.com/codykaup))
- Exit 254 instead of 252 when package.json has no scripts block [#1824](https://github.com/chromaui/chromatic-cli/pull/1824) ([@codykaup](https://github.com/codykaup))
- Remove deprecated Context.environment and Context.activity [#1823](https://github.com/chromaui/chromatic-cli/pull/1823) ([@codykaup](https://github.com/codykaup))
- Remove the deprecated --preserve-missing flag [#1820](https://github.com/chromaui/chromatic-cli/pull/1820) ([@codykaup](https://github.com/codykaup))
- Turn TurboSnap on by default and add flag to disable [#1793](https://github.com/chromaui/chromatic-cli/pull/1793) ([@codykaup](https://github.com/codykaup))

#### 🚀 Enhancement

- Warn in doctor when a custom build command won't take --stats-json [#1827](https://github.com/chromaui/chromatic-cli/pull/1827) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Fix --patch-build when the branches have more than one merge base [#1860](https://github.com/chromaui/chromatic-cli/pull/1860) ([@codykaup](https://github.com/codykaup))
- Make doctor and init tests fail when the code they cover breaks [#1855](https://github.com/chromaui/chromatic-cli/pull/1855) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.19.1 (Thu Dec 10 2026)

### Release Notes

#### Fix the custom DNS resolver on supported Node versions ([#1863](https://github.com/chromaui/chromatic-cli/pull/1863))

**Builds no longer fail with "Invalid IP address: undefined" when the CLI uses its own DNS resolver.** On Node 22 and later, requests failed this way when you set `CHROMATIC_DNS_SERVERS`, or when your CI's DNS lookup failed and the CLI switched to its own resolver. Those builds now reach Chromatic. No action is needed.


<!-- This is an auto-generated comment: release notes by coderabbit.ai -->

<!-- coderabbit-ai-generated:v1 -->

---

#### 🐛 Bug Fix

- Fix the custom DNS resolver on supported Node versions [#1863](https://github.com/chromaui/chromatic-cli/pull/1863) ([@codykaup](https://github.com/codykaup))
- Ask doctor no questions under --debug [#1862](https://github.com/chromaui/chromatic-cli/pull/1862) ([@codykaup](https://github.com/codykaup))
- Keep invalid project ID auth failures out of Sentry [#1838](https://github.com/chromaui/chromatic-cli/pull/1838) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.19.0 (Thu Dec 10 2026)

### Release Notes

#### Switch CLI parsing to commander and warn on mistyped input ([#1825](https://github.com/chromaui/chromatic-cli/pull/1825))

`chromatic help` and `chromatic help <command>` now show help instead of starting a build. The help lists every command and groups the options by task.

Mistyped flags are no longer ignored silently. The CLI prints a warning with a suggestion. A mistyped command such as `chromatic doctr` now stops with exit 254 and a suggestion instead of starting a build. In the next major version, unknown flags and commands will fail with exit 254. `chromatic init help` and `chromatic doctor help` now show that command's help instead of running it, and other extra words after a command that takes none print a warning.

#### Keep a package.json that isn't valid JSON out of Sentry ([#1851](https://github.com/chromaui/chromatic-cli/pull/1851))

When your `package.json` isn't valid JSON, such as after a trailing comma, the error now ends with the file's path so you know which one to fix. The exit code is still 255.

---

#### 🚀 Enhancement

- Switch CLI parsing to commander and warn on mistyped input [#1825](https://github.com/chromaui/chromatic-cli/pull/1825) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Check React Native Storybook as an RN build reads it [#1797](https://github.com/chromaui/chromatic-cli/pull/1797) ([@jmhobbs](https://github.com/jmhobbs))
- Detect React Native Storybook in doctor and init [#1796](https://github.com/chromaui/chromatic-cli/pull/1796) ([@jmhobbs](https://github.com/jmhobbs))
- Keep proxy credentials out of https-proxy-agent's DEBUG output [#1847](https://github.com/chromaui/chromatic-cli/pull/1847) ([@codykaup](https://github.com/codykaup))
- Add an authenticated proxy recipe to verify-chromatic-cli [#1846](https://github.com/chromaui/chromatic-cli/pull/1846) ([@codykaup](https://github.com/codykaup))
- Keep a package.json that isn't valid JSON out of Sentry [#1851](https://github.com/chromaui/chromatic-cli/pull/1851) ([@codykaup](https://github.com/codykaup))
- Run the react-vitest e2e fixture in Playwright's Docker image [#1849](https://github.com/chromaui/chromatic-cli/pull/1849) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v18.18.1 (Wed Dec 09 2026)

### Release Notes

#### Run at most 2 TurboSnap baseline git diffs at once ([#1856](https://github.com/chromaui/chromatic-cli/pull/1856))

**TurboSnap uses much less memory in repositories with many baseline builds.** TurboSnap used to compare your commit with every baseline build at the same time, which could run large repositories out of CI memory. It now compares two at a time, and in our tests with 40 baseline builds, this step's peak memory dropped by about 90%, from 2.8 GB to 250 MB, while taking slightly longer.

#### Exit 201 with a clear message when the index returns no data ([#1842](https://github.com/chromaui/chromatic-cli/pull/1842))

When Chromatic can't load your project, such as during a service outage, the CLI now exits with code 201 and tells you Chromatic may be having trouble, instead of crashing with an error like "Cannot read properties of null". If your CI retries on exit code 201, it will now retry these failures too.

<!-- This is an auto-generated comment: release notes by coderabbit.ai -->
<!-- coderabbit-ai-generated:v1 -->

#### Pick the same project token in init and doctor as in a build ([#1841](https://github.com/chromaui/chromatic-cli/pull/1841))

`chromatic init` and `chromatic doctor` now use the same project token a build would: `--project-token` first, then `projectToken` in your Chromatic config file, then `CHROMATIC_PROJECT_TOKEN` from the environment or the `.env` file in the project folder, including the folder given with `--project`. Before, they could pick a different token, so init could save another project's `projectId` to your config file without an error.

If you ran `init` or `doctor` with a `projectToken` in your config file, or with `--project` in a monorepo, rerun `npx chromatic doctor` to check your `projectId`.

<!-- This is an auto-generated comment: release notes by coderabbit.ai -->
<!-- coderabbit-ai-generated:v1 -->

---

#### 🐛 Bug Fix

- Run at most 2 TurboSnap baseline git diffs at once [#1856](https://github.com/chromaui/chromatic-cli/pull/1856) ([@codykaup](https://github.com/codykaup))
- Exit 201 with a clear message when the index returns no data [#1842](https://github.com/chromaui/chromatic-cli/pull/1842) ([@codykaup](https://github.com/codykaup))
- Keep patch-build dependency install failures out of Sentry [#1834](https://github.com/chromaui/chromatic-cli/pull/1834) ([@codykaup](https://github.com/codykaup))
- Pick the same project token in init and doctor as in a build [#1841](https://github.com/chromaui/chromatic-cli/pull/1841) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.18.0 (Tue Dec 08 2026)

### Release Notes

#### Build Storybook in doctor to show what preview imports ([#1816](https://github.com/chromaui/chromatic-cli/pull/1816))

`chromatic doctor` can now build your Storybook to show what the preview imports. With TurboSnap, a change to any of those files recaptures every story. When TurboSnap is on and there's no `preview-stats.json`, doctor asks before building. It runs Storybook's own CLI into a temporary folder, so your `storybook-static` and build scripts aren't touched.

`chromatic init` asks the same question at the end of setup once TurboSnap is on.

#### Skip the JUnit report on a dry run instead of crashing ([#1850](https://github.com/chromaui/chromatic-cli/pull/1850))

Running with `--dry-run` and `--junit-report` together no longer fails with "Cannot destructure property 'number'" and exit code 255. A dry run tests no build, so the CLI now skips the JUnit report and exits 0, the same as a dry run without `--junit-report`.


<!-- This is an auto-generated comment: release notes by coderabbit.ai -->

<!-- coderabbit-ai-generated:v1 -->

#### Fall back to git's branch when a push event has no ref ([#1840](https://github.com/chromaui/chromatic-cli/pull/1840))

The GitHub Action no longer crashes with "Cannot read properties of undefined (reading 'replace')" when you run a workflow locally with nektos/act on a `push` event without an event file. It now builds the branch checked out in `workingDir`. If no branch is checked out there (a detached HEAD), the step fails with a message saying what's missing; check out a branch or pass an event file with `ref`, `after`, and `repository`.

#### Point the outdated CLI warning at npx chromatic@latest doctor --fix ([#1837](https://github.com/chromaui/chromatic-cli/pull/1837))

When the CLI is a major version behind, its warning now tells you to run `npx chromatic@latest doctor --fix`. Doctor updates `chromatic` with your project's package manager (npm, pnpm or Yarn), then checks your project and offers fixes for anything that could cause trouble with the new version.

#### Run doctor at the end of init ([#1805](https://github.com/chromaui/chromatic-cli/pull/1805))

`chromatic init` now finishes by running `chromatic doctor` on the project it set up, so it also reports files TurboSnap can't see and an outdated `chromatic`. Without a terminal or with `--yes`, init reports what doctor found and prints the command to apply each fix; a failing check exits 1. `doctor` now offers to add files to `externals` only when TurboSnap is on.


<!-- This is an auto-generated comment: release notes by coderabbit.ai -->

<!-- coderabbit-ai-generated:v1 -->

#### Skip the imports of a barrel webpack dropped in TurboSnap 2.0 ([#1800](https://github.com/chromaui/chromatic-cli/pull/1800))

On webpack projects that declare `sideEffects` in `package.json`, TurboSnap 2.0 no longer recaptures every story that imports through a barrel file (an `index` file that re-exports components) when only one component changed. It now recaptures only the stories that use the changed component.

The first build after upgrading may recapture the stories that import through a barrel once.

---

#### 🚀 Enhancement

- Build Storybook in doctor to show what preview imports [#1816](https://github.com/chromaui/chromatic-cli/pull/1816) ([@codykaup](https://github.com/codykaup))
- Run doctor at the end of init [#1805](https://github.com/chromaui/chromatic-cli/pull/1805) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Skip the JUnit report on a dry run instead of crashing [#1850](https://github.com/chromaui/chromatic-cli/pull/1850) ([@codykaup](https://github.com/codykaup))
- Key TurboSnap 2.0 importers the same way as graph nodes [#1852](https://github.com/chromaui/chromatic-cli/pull/1852) ([@codykaup](https://github.com/codykaup))
- Fall back to git's branch when a push event has no ref [#1840](https://github.com/chromaui/chromatic-cli/pull/1840) ([@codykaup](https://github.com/codykaup))
- Show the keys doctor's pickers answer, and start the externals confirm on No [#1822](https://github.com/chromaui/chromatic-cli/pull/1822) ([@codykaup](https://github.com/codykaup))
- Point the outdated CLI warning at npx chromatic@latest doctor --fix [#1837](https://github.com/chromaui/chromatic-cli/pull/1837) ([@codykaup](https://github.com/codykaup))
- Upload a copy of chromatic.log so its declared size can't go stale [#1843](https://github.com/chromaui/chromatic-cli/pull/1843) ([@codykaup](https://github.com/codykaup))
- Trim AGENTS.md rules table to CI-only checks and judgment rules [#1801](https://github.com/chromaui/chromatic-cli/pull/1801) ([@codykaup](https://github.com/codykaup))
- Skip the imports of a barrel webpack dropped in TurboSnap 2.0 [#1800](https://github.com/chromaui/chromatic-cli/pull/1800) ([@codykaup](https://github.com/codykaup))
- Move PR label and release notes rules into an open-pull-requests skill [#1799](https://github.com/chromaui/chromatic-cli/pull/1799) ([@codykaup](https://github.com/codykaup))
- Keep our own test runs out of Sentry by default [#1804](https://github.com/chromaui/chromatic-cli/pull/1804) ([@codykaup](https://github.com/codykaup))
- Run the Bun fixture in the e2e-fixtures matrix [#1809](https://github.com/chromaui/chromatic-cli/pull/1809) ([@codykaup](https://github.com/codykaup))
- Keep commands stopped by SIGTERM or SIGINT out of Sentry [#1806](https://github.com/chromaui/chromatic-cli/pull/1806) ([@codykaup](https://github.com/codykaup))
- Add a Bun fixture and a verify recipe that drives the CLI in it [#1808](https://github.com/chromaui/chromatic-cli/pull/1808) ([@codykaup](https://github.com/codykaup))
- Keep proxy credentials out of the debug log [#1803](https://github.com/chromaui/chromatic-cli/pull/1803) ([@codykaup](https://github.com/codykaup))
- Lint against fs imports in TurboSnap 2.0 outside ProjectFiles [#1795](https://github.com/chromaui/chromatic-cli/pull/1795) ([@codykaup](https://github.com/codykaup))
- Suggest the nearest key on an unknown config file key [#1818](https://github.com/chromaui/chromatic-cli/pull/1818) ([@codykaup](https://github.com/codykaup))
- Keep the Storybook build working when the output directory has a space [#1811](https://github.com/chromaui/chromatic-cli/pull/1811) ([@codykaup](https://github.com/codykaup))
- Read the Storybook build script's -c and -s with parseArgs instead of meow [#1819](https://github.com/chromaui/chromatic-cli/pull/1819) ([@codykaup](https://github.com/codykaup))
- Move the react-webpack5 e2e fixture to Storybook 11 [#1781](https://github.com/chromaui/chromatic-cli/pull/1781) ([@codykaup](https://github.com/codykaup))
- Split the verify skill's unmapped list into uncovered surfaces and cases without a recipe [#1807](https://github.com/chromaui/chromatic-cli/pull/1807) ([@codykaup](https://github.com/codykaup))
- Bump @actions/core from 1.11.1 to 3.0.1 [#1814](https://github.com/chromaui/chromatic-cli/pull/1814) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump ws from 8.23.0 to 8.23.1 [#1815](https://github.com/chromaui/chromatic-cli/pull/1815) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump knip from 6.43.0 to 6.49.0 [#1812](https://github.com/chromaui/chromatic-cli/pull/1812) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Capture CLI and Action Sentry events in a local verify sink [#1752](https://github.com/chromaui/chromatic-cli/pull/1752) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.17.0 (Fri Dec 04 2026)

### Release Notes

#### Exit 201 on index HTTP errors and show the final exit code in the debug block ([#1785](https://github.com/chromaui/chromatic-cli/pull/1785))

An HTTP error status from the Chromatic index (for example a 403 from a proxy, a 404, or a 5xx during an outage) now exits 201 (`FETCH_ERROR`) instead of 255 (`UNKNOWN_ERROR`). CI scripts that retry on 201 will now retry these failures too.

---

#### 🚀 Enhancement

- Write the project ID in init and check or add it in doctor [#1794](https://github.com/chromaui/chromatic-cli/pull/1794) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Bump prettier from 3.8.3 to 3.10.1 [#1789](https://github.com/chromaui/chromatic-cli/pull/1789) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@codykaup](https://github.com/codykaup))
- Exit 201 on index HTTP errors and show the final exit code in the debug block [#1785](https://github.com/chromaui/chromatic-cli/pull/1785) ([@codykaup](https://github.com/codykaup))
- Respect storybookLogFile from the config file when the flag isn't passed [#1792](https://github.com/chromaui/chromatic-cli/pull/1792) ([@codykaup](https://github.com/codykaup))
- Redact token-shaped strings from Sentry events [#1784](https://github.com/chromaui/chromatic-cli/pull/1784) ([@codykaup](https://github.com/codykaup))
- Warn about Vitest stories that index.json lists but the stats file lacks [#1782](https://github.com/chromaui/chromatic-cli/pull/1782) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.16.0 (Thu Dec 03 2026)

### Release Notes

#### Drop .env.vault support with dotenv 18, and pin @types/node to 22.x ([#1779](https://github.com/chromaui/chromatic-cli/pull/1779))

dotenv 18 no longer supports `.env.vault`. If you keep your Chromatic project token in an encrypted `.env.vault` and decrypt it with `DOTENV_KEY`, move the token to a regular `.env` file or an environment variable, or the CLI fails with "Missing project token". The `dotenv_config_path=` option is also no longer read.

---

#### 🚀 Enhancement

- Give each doctor fix an ID, and apply one with --apply [#1750](https://github.com/chromaui/chromatic-cli/pull/1750) ([@codykaup](https://github.com/codykaup))
- Show files TurboSnap can't see in doctor, and offer them as externals [#1748](https://github.com/chromaui/chromatic-cli/pull/1748) ([@codykaup](https://github.com/codykaup))
- Show the installed chromatic version in doctor, and how far behind it is [#1747](https://github.com/chromaui/chromatic-cli/pull/1747) ([@codykaup](https://github.com/codykaup))
- Show in doctor what the Storybook preview reaches [#1731](https://github.com/chromaui/chromatic-cli/pull/1731) ([@codykaup](https://github.com/codykaup))
- Rebuild chromatic init as a step-by-step setup [#1730](https://github.com/chromaui/chromatic-cli/pull/1730) ([@codykaup](https://github.com/codykaup))
- Add chromatic doctor to check a project's setup without a build [#1729](https://github.com/chromaui/chromatic-cli/pull/1729) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Bump the storybook group with 4 updates [#1787](https://github.com/chromaui/chromatic-cli/pull/1787) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump @tsconfig/node16 from 16.1.8 to 16.1.10 [#1790](https://github.com/chromaui/chromatic-cli/pull/1790) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump the vitest group with 2 updates [#1788](https://github.com/chromaui/chromatic-cli/pull/1788) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Drop .env.vault support with dotenv 18, and pin @types/node to 22.x [#1779](https://github.com/chromaui/chromatic-cli/pull/1779) ([@codykaup](https://github.com/codykaup))
- Check storybook.apk is an APK before upload [#1754](https://github.com/chromaui/chromatic-cli/pull/1754) ([@jmhobbs](https://github.com/jmhobbs))
- Bump dotenv from 17.4.2 to 18.0.10 [#1767](https://github.com/chromaui/chromatic-cli/pull/1767) ([@dependabot[bot]](https://github.com/dependabot[bot]))

#### Authors: 3

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v18.15.6 (Wed Dec 02 2026)

#### 🐛 Bug Fix

- Bail to a full build when the npm lockfile parser can't resolve a dependency [#1755](https://github.com/chromaui/chromatic-cli/pull/1755) ([@codykaup](https://github.com/codykaup))
- Don't report a Storybook with no stories as an unknown builder [#1764](https://github.com/chromaui/chromatic-cli/pull/1764) ([@codykaup](https://github.com/codykaup))
- Require every Vitest story to reach a tracked file, and warn when some don't [#1756](https://github.com/chromaui/chromatic-cli/pull/1756) ([@codykaup](https://github.com/codykaup))
- Show the git-not-installed error when git is missing [#1763](https://github.com/chromaui/chromatic-cli/pull/1763) ([@codykaup](https://github.com/codykaup))
- Bump browserslist from 4.28.2 to 4.29.6 [#1776](https://github.com/chromaui/chromatic-cli/pull/1776) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump picomatch and @types/picomatch [#1774](https://github.com/chromaui/chromatic-cli/pull/1774) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump cross-spawn from 7.0.6 to 7.1.0 [#1778](https://github.com/chromaui/chromatic-cli/pull/1778) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump tar from 7.5.13 to 7.5.23 [#1777](https://github.com/chromaui/chromatic-cli/pull/1777) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump js-yaml from 4.1.1 to 4.3.2 [#1775](https://github.com/chromaui/chromatic-cli/pull/1775) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump baseline-browser-mapping from 2.10.21 to 2.11.39 [#1773](https://github.com/chromaui/chromatic-cli/pull/1773) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump tmp from 0.2.5 to 0.2.7 [#1770](https://github.com/chromaui/chromatic-cli/pull/1770) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump @xmldom/xmldom from 0.8.13 to 0.8.15 [#1769](https://github.com/chromaui/chromatic-cli/pull/1769) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump ws and @types/ws [#1768](https://github.com/chromaui/chromatic-cli/pull/1768) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Compare package size against the PR base and quiet Dependabot failures [#1762](https://github.com/chromaui/chromatic-cli/pull/1762) ([@codykaup](https://github.com/codykaup))
- Report each failed metadata upload to Sentry with its cause [#1743](https://github.com/chromaui/chromatic-cli/pull/1743) ([@codykaup](https://github.com/codykaup))
- Stop reporting update check failures to Sentry [#1740](https://github.com/chromaui/chromatic-cli/pull/1740) ([@codykaup](https://github.com/codykaup))
- Let the GitHub Action flush Sentry events before it exits [#1745](https://github.com/chromaui/chromatic-cli/pull/1745) ([@codykaup](https://github.com/codykaup))
- Show help for -h or --help anywhere instead of starting a build [#1753](https://github.com/chromaui/chromatic-cli/pull/1753) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.15.5 (Mon Nov 30 2026)

#### 🐛 Bug Fix

- Run every git command without a shell [#1751](https://github.com/chromaui/chromatic-cli/pull/1751) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 1

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v18.15.4 (Mon Nov 30 2026)

#### 🐛 Bug Fix

- Stop reporting user-error task failures to Sentry [#1742](https://github.com/chromaui/chromatic-cli/pull/1742) ([@codykaup](https://github.com/codykaup))
- Fail a missing build script as an invalid option [#1744](https://github.com/chromaui/chromatic-cli/pull/1744) ([@codykaup](https://github.com/codykaup))
- List what a build found when it has errors or changes [#1719](https://github.com/chromaui/chromatic-cli/pull/1719) ([@justin-thurman](https://github.com/justin-thurman))
- Keep class names when minifying the CLI and Action bundles [#1741](https://github.com/chromaui/chromatic-cli/pull/1741) ([@codykaup](https://github.com/codykaup))
- Fail an upload the index rejects as a user error [#1749](https://github.com/chromaui/chromatic-cli/pull/1749) ([@codykaup](https://github.com/codykaup))
- Redact the logger's secrets from Sentry events [#1746](https://github.com/chromaui/chromatic-cli/pull/1746) ([@codykaup](https://github.com/codykaup))
- Bump storybook from 10.2.13 to removed in /e2e/fixtures/monorepo-npm in the npm_and_yarn group across 1 directory [#1761](https://github.com/chromaui/chromatic-cli/pull/1761) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@codykaup](https://github.com/codykaup))
- Bump the storybook group with 4 updates [#1757](https://github.com/chromaui/chromatic-cli/pull/1757) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump @snyk/dep-graph from 2.16.8 to 2.16.11 [#1759](https://github.com/chromaui/chromatic-cli/pull/1759) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump the vitest group with 2 updates [#1758](https://github.com/chromaui/chromatic-cli/pull/1758) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump @expo/config-types from 55.0.5 to 58.0.3 [#1760](https://github.com/chromaui/chromatic-cli/pull/1760) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Reject stats files without a modules array instead of crashing TurboSnap [#1737](https://github.com/chromaui/chromatic-cli/pull/1737) ([@codykaup](https://github.com/codykaup))

#### Authors: 3

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v18.15.3 (Tue Nov 24 2026)

#### 🐛 Bug Fix

- Pass getCommit's revision to git without a shell [#1739](https://github.com/chromaui/chromatic-cli/pull/1739) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 1

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v18.15.2 (Mon Nov 23 2026)

#### 🐛 Bug Fix

- Resolve the Storybook version and builder from the config directory [#1722](https://github.com/chromaui/chromatic-cli/pull/1722) ([@codykaup](https://github.com/codykaup))
- Return TurboSnap results from prepare and upload instead of Context [#1720](https://github.com/chromaui/chromatic-cli/pull/1720) ([@codykaup](https://github.com/codykaup))
- Correct verify-chromatic-cli recipes found stale in a live pass [#1725](https://github.com/chromaui/chromatic-cli/pull/1725) ([@codykaup](https://github.com/codykaup))
- Move installed-package lookups into a shared module [#1721](https://github.com/chromaui/chromatic-cli/pull/1721) ([@codykaup](https://github.com/codykaup))
- Check storybook.app can run on an iPhone simulator before upload [#1726](https://github.com/chromaui/chromatic-cli/pull/1726) ([@jmhobbs](https://github.com/jmhobbs))
- Bump string-argv from 0.3.2 to 0.4.0 [#1735](https://github.com/chromaui/chromatic-cli/pull/1735) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump the storybook group with 4 updates [#1733](https://github.com/chromaui/chromatic-cli/pull/1733) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump zen-observable from 0.8.15 to 0.10.0 [#1734](https://github.com/chromaui/chromatic-cli/pull/1734) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump cross-env from 7.0.3 to 10.1.0 [#1736](https://github.com/chromaui/chromatic-cli/pull/1736) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Run the packed CLI against the e2e fixtures in the merge queue [#1727](https://github.com/chromaui/chromatic-cli/pull/1727) ([@codykaup](https://github.com/codykaup))
- Bump vite to 8.3.8 in the dev setup, e2e fixtures, and smoke tests [#1717](https://github.com/chromaui/chromatic-cli/pull/1717) ([@codykaup](https://github.com/codykaup))
- Recapture every snapshot when an E2E build's own package changes [#1724](https://github.com/chromaui/chromatic-cli/pull/1724) ([@codykaup](https://github.com/codykaup))
- Report only unsupported builders when TurboSnap 2.0 finds no story files [#1713](https://github.com/chromaui/chromatic-cli/pull/1713) ([@codykaup](https://github.com/codykaup))

#### Authors: 3

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v18.15.1 (Thu Nov 19 2026)

#### 🐛 Bug Fix

- Pair workspace manifests with the nearest lockfile above them [#1718](https://github.com/chromaui/chromatic-cli/pull/1718) ([@codykaup](https://github.com/codykaup))
- Replace the README recording with a current CLI run [#1715](https://github.com/chromaui/chromatic-cli/pull/1715) ([@winkerVSbecks](https://github.com/winkerVSbecks))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Varun Vachhar ([@winkerVSbecks](https://github.com/winkerVSbecks))

---

# v18.15.0 (Wed Nov 18 2026)

#### 🚀 Enhancement

- Honor --untraced on the main config in TurboSnap 2.0 [#1714](https://github.com/chromaui/chromatic-cli/pull/1714) ([@codykaup](https://github.com/codykaup))
- Explain when --untraced matches a config file TurboSnap always traces [#1663](https://github.com/chromaui/chromatic-cli/pull/1663) ([@codykaup](https://github.com/codykaup))
- Hash only allowlisted Storybook config files in TurboSnap 2.0 [#1662](https://github.com/chromaui/chromatic-cli/pull/1662) ([@codykaup](https://github.com/codykaup))
- Bail TurboSnap 1.0 only on allowlisted Storybook config files [#1661](https://github.com/chromaui/chromatic-cli/pull/1661) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Report why TurboSnap bailed on a Storybook config change [#1660](https://github.com/chromaui/chromatic-cli/pull/1660) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.14.6 (Tue Nov 17 2026)

#### 🐛 Bug Fix

- Fix TurboSnap 2.0 Storybook version lookup, load Yarn Plug'n'Play, and stop reporting install problems [#1706](https://github.com/chromaui/chromatic-cli/pull/1706) ([@codykaup](https://github.com/codykaup))
- Don't print an undefined test count on --only-changed dry runs [#1712](https://github.com/chromaui/chromatic-cli/pull/1712) ([@codykaup](https://github.com/codykaup))
- Share the Storybook config allowlist between TurboSnap 1.0 and 2.0 [#1659](https://github.com/chromaui/chromatic-cli/pull/1659) ([@codykaup](https://github.com/codykaup))
- Show the TurboSnap result when a dry run finishes [#1689](https://github.com/chromaui/chromatic-cli/pull/1689) ([@codykaup](https://github.com/codykaup))
- Keep the CLI's own files and nested repositories out of the uncommitted hash [#1704](https://github.com/chromaui/chromatic-cli/pull/1704) ([@codykaup](https://github.com/codykaup))
- Remove unused lint:package script and sort-package-json [#1701](https://github.com/chromaui/chromatic-cli/pull/1701) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.14.5 (Mon Nov 16 2026)

#### 🐛 Bug Fix

- Read only stdout from git commands, so warnings never become values [#1703](https://github.com/chromaui/chromatic-cli/pull/1703) ([@codykaup](https://github.com/codykaup))
- Correct verify-chromatic-cli recipes found stale in a live pass [#1688](https://github.com/chromaui/chromatic-cli/pull/1688) ([@codykaup](https://github.com/codykaup))
- Show the API's real errors instead of crashing or hiding them [#1690](https://github.com/chromaui/chromatic-cli/pull/1690) ([@codykaup](https://github.com/codykaup))
- Lint the whole repo, drop a CI check that can't fail, and require reasons after @internal [#1711](https://github.com/chromaui/chromatic-cli/pull/1711) ([@codykaup](https://github.com/codykaup))
- Stop reporting a repository with no tracked files to Sentry [#1702](https://github.com/chromaui/chromatic-cli/pull/1702) ([@codykaup](https://github.com/codykaup))
- Group failed git commands in Sentry by subcommand [#1671](https://github.com/chromaui/chromatic-cli/pull/1671) ([@codykaup](https://github.com/codykaup))
- Bump execa from 9.6.1 to 10.2.1 [#1700](https://github.com/chromaui/chromatic-cli/pull/1700) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@codykaup](https://github.com/codykaup))
- Bump boxen from 7.1.1 to 9.0.0 [#1696](https://github.com/chromaui/chromatic-cli/pull/1696) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump @clack/prompts from 1.4.0 to 1.9.0 [#1699](https://github.com/chromaui/chromatic-cli/pull/1699) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump vitest from 5.0.5 to 5.1.0 [#1697](https://github.com/chromaui/chromatic-cli/pull/1697) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@codykaup](https://github.com/codykaup))
- Bump filesize from 11.0.29 to 11.0.30 [#1695](https://github.com/chromaui/chromatic-cli/pull/1695) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump tsdown from 0.21.10 to 0.23.7 [#1694](https://github.com/chromaui/chromatic-cli/pull/1694) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump wrap-ansi from 10.0.0 to 10.0.2 [#1692](https://github.com/chromaui/chromatic-cli/pull/1692) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump @eslint-community/eslint-plugin-eslint-comments from 4.7.1 to 4.8.1 [#1693](https://github.com/chromaui/chromatic-cli/pull/1693) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump the storybook group with 4 updates [#1691](https://github.com/chromaui/chromatic-cli/pull/1691) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Cover Vitest E2E builds in the verify-chromatic-cli skill [#1678](https://github.com/chromaui/chromatic-cli/pull/1678) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.14.4 (Fri Nov 13 2026)

#### 🐛 Bug Fix

- Run TurboSnap 2.0 on Vitest builds, and skip it for Playwright and Cypress [#1677](https://github.com/chromaui/chromatic-cli/pull/1677) ([@codykaup](https://github.com/codykaup))
- Pass the upload result through the upload task unchanged [#1687](https://github.com/chromaui/chromatic-cli/pull/1687) ([@justin-thurman](https://github.com/justin-thurman))
- Let register.js handle every subcommand failure [#1686](https://github.com/chromaui/chromatic-cli/pull/1686) ([@codykaup](https://github.com/codykaup))
- Delete duplicated timeout and NUL helpers [#1685](https://github.com/chromaui/chromatic-cli/pull/1685) ([@codykaup](https://github.com/codykaup))
- Lint unneeded nullish guards and type assertions [#1680](https://github.com/chromaui/chromatic-cli/pull/1680) ([@codykaup](https://github.com/codykaup))
- Replace JSDoc links with code names [#1683](https://github.com/chromaui/chromatic-cli/pull/1683) ([@codykaup](https://github.com/codykaup))
- Require git options on every git call so none drops gitTimeout [#1681](https://github.com/chromaui/chromatic-cli/pull/1681) ([@codykaup](https://github.com/codykaup))
- Refuse to build a TurboSnap 2.0 manifest with no story files [#1676](https://github.com/chromaui/chromatic-cli/pull/1676) ([@codykaup](https://github.com/codykaup))
- Add a Vitest e2e fixture with no Storybook of its own [#1675](https://github.com/chromaui/chromatic-cli/pull/1675) ([@codykaup](https://github.com/codykaup))
- Run knip in production mode in CI [#1682](https://github.com/chromaui/chromatic-cli/pull/1682) ([@codykaup](https://github.com/codykaup))
- Exit 1 with the error message when a subcommand fails [#1674](https://github.com/chromaui/chromatic-cli/pull/1674) ([@codykaup](https://github.com/codykaup))
- Remove Codecov from CI [#1673](https://github.com/chromaui/chromatic-cli/pull/1673) ([@codykaup](https://github.com/codykaup))
- Retain ancestor build details in diagnostics [#1672](https://github.com/chromaui/chromatic-cli/pull/1672) (reubenellis@Reubens-MacBook-Pro-2.local)
- Correct verify-chromatic-cli recipes found stale in a live pass [#1646](https://github.com/chromaui/chromatic-cli/pull/1646) ([@codykaup](https://github.com/codykaup))
- Remove dead environment field, git param, and task option [#1668](https://github.com/chromaui/chromatic-cli/pull/1668) ([@codykaup](https://github.com/codykaup))
- Fix Blob$1 type error in bundled chromatic/node declarations [#1669](https://github.com/chromaui/chromatic-cli/pull/1669) ([@codykaup](https://github.com/codykaup))
- Remove the test-only countNodeModulesFiles helper [#1667](https://github.com/chromaui/chromatic-cli/pull/1667) ([@codykaup](https://github.com/codykaup))
- Remove three unused error message modules [#1666](https://github.com/chromaui/chromatic-cli/pull/1666) ([@codykaup](https://github.com/codykaup))
- Ignore trailing slashes in the Git remote URL when deriving the repository slug [#1583](https://github.com/chromaui/chromatic-cli/pull/1583) ([@RaphaelFakhri](https://github.com/RaphaelFakhri))
- Cancel superseded check-labels runs and exclude Markdown from Prettier [#1657](https://github.com/chromaui/chromatic-cli/pull/1657) ([@codykaup](https://github.com/codykaup))
- Bump mime-types and @types/mime-types [#1651](https://github.com/chromaui/chromatic-cli/pull/1651) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Refuse build-ref comparisons with different dependencies [#1647](https://github.com/chromaui/chromatic-cli/pull/1647) ([@justin-thurman](https://github.com/justin-thurman))
- Report bundled dependency version changes in package-size comments [#1648](https://github.com/chromaui/chromatic-cli/pull/1648) ([@justin-thurman](https://github.com/justin-thurman))
- Remove unused upload lifecycle callback options [#1658](https://github.com/chromaui/chromatic-cli/pull/1658) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 5

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))
- Raphael Fakhri ([@RaphaelFakhri](https://github.com/RaphaelFakhri))
- Reuben Ellis ([@ethriel3695](https://github.com/ethriel3695))

---

# v18.14.3 (Mon Nov 09 2026)

#### 🐛 Bug Fix

- Hash TurboSnap v2 story subtrees from a shared index [#1641](https://github.com/chromaui/chromatic-cli/pull/1641) ([@codykaup](https://github.com/codykaup))
- Limit untracked-file discovery to TurboSnap manifest inputs [#1644](https://github.com/chromaui/chromatic-cli/pull/1644) ([@tayloroai](https://github.com/tayloroai) [@codykaup](https://github.com/codykaup))
- Bump adm-zip from 0.5.17 to 0.6.1 [#1649](https://github.com/chromaui/chromatic-cli/pull/1649) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@codykaup](https://github.com/codykaup))
- Bump the npm_and_yarn group across 2 directories with 1 update [#1655](https://github.com/chromaui/chromatic-cli/pull/1655) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump @sentry/cli from 2.58.5 to 3.8.2 [#1653](https://github.com/chromaui/chromatic-cli/pull/1653) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump fake-tag from 2.0.0 to 5.0.0 [#1652](https://github.com/chromaui/chromatic-cli/pull/1652) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump eslint-plugin-security from 3.0.1 to 4.2.1 [#1650](https://github.com/chromaui/chromatic-cli/pull/1650) ([@dependabot[bot]](https://github.com/dependabot[bot]))

#### Authors: 3

- [@dependabot[bot]](https://github.com/dependabot[bot])
- [@tayloroai](https://github.com/tayloroai)
- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.14.2 (Fri Nov 06 2026)

#### 🐛 Bug Fix

- Let users skip TurboSnap 1.0 when the Index applies 2.0 [#1645](https://github.com/chromaui/chromatic-cli/pull/1645) ([@codykaup](https://github.com/codykaup))
- Align smoke-tests Storybook packages with storybook 10.6.5 [#1643](https://github.com/chromaui/chromatic-cli/pull/1643) ([@ObviousApp](https://github.com/ObviousApp) [@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot]))

#### Authors: 3

- [@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Obvious ([@ObviousApp](https://github.com/ObviousApp))

---

# v18.14.1 (Wed Nov 04 2026)

### Release Notes

#### Add knip dead code audit and restore dotenv 16 ([#1630](https://github.com/chromaui/chromatic-cli/pull/1630))

The CLI reads `.env` files with dotenv 16 again, as it did before 18.10.0. Releases 18.10.0 through 18.13.9 accidentally bundled dotenv 8, which kept inline comments in values: `KEY=value # comment` became `value # comment`. With dotenv 16, an unquoted `#` starts a comment. If you added a value with a literal `#` while on those releases, quote it, for example `CHROMATIC_BRANCH="fix#123"`.

---

#### 🐛 Bug Fix

- Narrow the Git index scan for scoped TurboSnap externals [#1609](https://github.com/chromaui/chromatic-cli/pull/1609) ([@tayloroai](https://github.com/tayloroai))
- Document how TurboSnap 2.0 manifest hashes decide recaptures [#1632](https://github.com/chromaui/chromatic-cli/pull/1632) ([@codykaup](https://github.com/codykaup))
- Fail CI when an e2e fixture mixes Storybook versions [#1640](https://github.com/chromaui/chromatic-cli/pull/1640) ([@codykaup](https://github.com/codykaup))
- Bump dotenv from 16.6.1 to 17.4.2 [#1367](https://github.com/chromaui/chromatic-cli/pull/1367) ([@codykaup](https://github.com/codykaup) [@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump @vitest/coverage-v8 from 4.1.5 to 5.0.5 [#1634](https://github.com/chromaui/chromatic-cli/pull/1634) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@codykaup](https://github.com/codykaup))
- Bump vite from 8.0.10 to 8.3.5 [#1639](https://github.com/chromaui/chromatic-cli/pull/1639) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump vite-tsconfig-paths from 5.1.4 to 6.1.1 [#1635](https://github.com/chromaui/chromatic-cli/pull/1635) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump read-package-up from 11.0.0 to 12.0.0 [#1633](https://github.com/chromaui/chromatic-cli/pull/1633) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump brace-expansion from 1.1.14 to 1.1.21 [#1638](https://github.com/chromaui/chromatic-cli/pull/1638) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump source-map-js from 1.2.1 to 1.2.2 [#1636](https://github.com/chromaui/chromatic-cli/pull/1636) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Align e2e fixture Storybook framework packages with storybook [#1624](https://github.com/chromaui/chromatic-cli/pull/1624) ([@codykaup](https://github.com/codykaup))
- Add knip dead code audit and restore dotenv 16 [#1630](https://github.com/chromaui/chromatic-cli/pull/1630) ([@justin-thurman](https://github.com/justin-thurman))
- Align all Storybook packages on 10.6.5 [#1631](https://github.com/chromaui/chromatic-cli/pull/1631) ([@codykaup](https://github.com/codykaup))

#### Authors: 4

- [@dependabot[bot]](https://github.com/dependabot[bot])
- [@tayloroai](https://github.com/tayloroai)
- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v18.14.0 (Tue Nov 03 2026)

#### 🚀 Enhancement

- Exclude React Native stories from manifest.json with reactNative.excludeStoryIds [#1628](https://github.com/chromaui/chromatic-cli/pull/1628) ([@jmhobbs](https://github.com/jmhobbs))

#### 🐛 Bug Fix

- Treat a workspace added since the baseline as all new [#1590](https://github.com/chromaui/chromatic-cli/pull/1590) ([@codykaup](https://github.com/codykaup))
- Bump @storybook/builder-vite from 10.3.5 to 10.6.5 [#1627](https://github.com/chromaui/chromatic-cli/pull/1627) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Keep the metadata git timeout cap in one place [#1629](https://github.com/chromaui/chromatic-cli/pull/1629) ([@justin-thurman](https://github.com/justin-thurman))
- Enforce file size, in-process trace tests, and skip-release default [#1620](https://github.com/chromaui/chromatic-cli/pull/1620) ([@codykaup](https://github.com/codykaup))
- Bump fs-extra and @types/fs-extra [#1625](https://github.com/chromaui/chromatic-cli/pull/1625) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump p-limit from 3.1.0 to 7.3.3 [#1626](https://github.com/chromaui/chromatic-cli/pull/1626) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Ignore dependency changes from workspaces the Storybook doesn't load [#1592](https://github.com/chromaui/chromatic-cli/pull/1592) ([@codykaup](https://github.com/codykaup))

#### Authors: 4

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v18.13.9 (Mon Nov 02 2026)

#### 🐛 Bug Fix

- Write --zip archives with yazl instead of archiver [#1599](https://github.com/chromaui/chromatic-cli/pull/1599) ([@codykaup](https://github.com/codykaup))
- Bump the npm_and_yarn group across 1 directory with 2 updates [#1623](https://github.com/chromaui/chromatic-cli/pull/1623) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@codykaup](https://github.com/codykaup))
- Bump meow from 9.0.0 to 14.1.0 [#1617](https://github.com/chromaui/chromatic-cli/pull/1617) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@codykaup](https://github.com/codykaup))
- Bump the npm_and_yarn group across 6 directories with 2 updates [#1622](https://github.com/chromaui/chromatic-cli/pull/1622) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump filesize from 10.1.6 to 11.0.29 [#1616](https://github.com/chromaui/chromatic-cli/pull/1616) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump @actions/github from 5.1.1 to 9.1.1 [#1615](https://github.com/chromaui/chromatic-cli/pull/1615) ([@dependabot[bot]](https://github.com/dependabot[bot]))

#### Authors: 2

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.13.8 (Mon Nov 02 2026)

#### 🐛 Bug Fix

- Ignore pnpm peer-suffix renames in TurboSnap v2 roll-ups [#1607](https://github.com/chromaui/chromatic-cli/pull/1607) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.13.7 (Mon Nov 02 2026)

#### 🐛 Bug Fix

- Report TurboSnap 2.0 instead of 1.0 results when Chromatic applies it [#1606](https://github.com/chromaui/chromatic-cli/pull/1606) ([@codykaup](https://github.com/codykaup))
- Drop guards for git output that can't be missing [#1618](https://github.com/chromaui/chromatic-cli/pull/1618) ([@justin-thurman](https://github.com/justin-thurman))
- Say TurboSnap 1.0 and 2.0 instead of v1 and v2 in CLI output [#1605](https://github.com/chromaui/chromatic-cli/pull/1605) ([@codykaup](https://github.com/codykaup))
- Find TurboSnap package metadata with one git ls-files call [#1598](https://github.com/chromaui/chromatic-cli/pull/1598) ([@codykaup](https://github.com/codykaup))
- Fix Storybook build when stdin is redirected from a file [#1597](https://github.com/chromaui/chromatic-cli/pull/1597) ([@codykaup](https://github.com/codykaup))
- Log the Index's TurboSnap v2 decision at debug level [#1603](https://github.com/chromaui/chromatic-cli/pull/1603) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v18.13.6 (Thu Oct 29 2026)

#### 🐛 Bug Fix

- Tell the Index whether TurboSnap was requested when uploading hashes [#1596](https://github.com/chromaui/chromatic-cli/pull/1596) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.13.5 (Thu Oct 29 2026)

#### 🐛 Bug Fix

- Resolve the Storybook version for Storybook 6 and report a wrong config dir first [#1600](https://github.com/chromaui/chromatic-cli/pull/1600) ([@codykaup](https://github.com/codykaup))
- Bump uuid, https-proxy-agent, and semver [#1601](https://github.com/chromaui/chromatic-cli/pull/1601) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v18.13.4 (Wed Oct 28 2026)

#### 🐛 Bug Fix

- Read the configured gitTimeout in seconds [#1595](https://github.com/chromaui/chromatic-cli/pull/1595) ([@codykaup](https://github.com/codykaup))
- fix: honor gitTimeout when comparing TurboSnap baselines [#1594](https://github.com/chromaui/chromatic-cli/pull/1594) ([@ethriel3695](https://github.com/ethriel3695))
- Add an overview, service map, and feature map to AGENTS.md [#1584](https://github.com/chromaui/chromatic-cli/pull/1584) ([@justin-thurman](https://github.com/justin-thurman))
- Only run PR canary releases when shipped code or the release process changes [#1588](https://github.com/chromaui/chromatic-cli/pull/1588) ([@codykaup](https://github.com/codykaup))
- Make the CLI verification skill cover main-vs-branch, canaries, and scratch projects [#1570](https://github.com/chromaui/chromatic-cli/pull/1570) ([@codykaup](https://github.com/codykaup))
- Tell agents how to label PRs [#1571](https://github.com/chromaui/chromatic-cli/pull/1571) ([@codykaup](https://github.com/codykaup))
- Check merged PR build commits with one git cat-file call [#1581](https://github.com/chromaui/chromatic-cli/pull/1581) ([@codykaup](https://github.com/codykaup))
- Assign repository code ownership to capture team [#1586](https://github.com/chromaui/chromatic-cli/pull/1586) ([@justin-thurman](https://github.com/justin-thurman))
- Normalize absolute paths passed to chromatic trace [#1580](https://github.com/chromaui/chromatic-cli/pull/1580) ([@codykaup](https://github.com/codykaup))
- [TurboSnap v2] Skip every untracked file, not just gitignored ones [#1558](https://github.com/chromaui/chromatic-cli/pull/1558) ([@codykaup](https://github.com/codykaup))
- Don't suggest `--exit-once-uploaded` for local builds [#1575](https://github.com/chromaui/chromatic-cli/pull/1575) ([@codykaup](https://github.com/codykaup))
- Look up upload targets by path with a Map [#1579](https://github.com/chromaui/chromatic-cli/pull/1579) ([@codykaup](https://github.com/codykaup))
- Use a Map for file lengths in buildFileList [#1577](https://github.com/chromaui/chromatic-cli/pull/1577) ([@codykaup](https://github.com/codykaup))
- Reuse one Intl.DateTimeFormat for log timestamps [#1578](https://github.com/chromaui/chromatic-cli/pull/1578) ([@codykaup](https://github.com/codykaup))
- Retry action-canary push when a concurrent canary release moves main [#1566](https://github.com/chromaui/chromatic-cli/pull/1566) ([@justin-thurman](https://github.com/justin-thurman))
- Exit non-zero and support --help in `trim-stats-file` subcommand [#1560](https://github.com/chromaui/chromatic-cli/pull/1560) ([@codykaup](https://github.com/codykaup))
- Add E2E fixture projects and a helper to prepare them [#1543](https://github.com/chromaui/chromatic-cli/pull/1543) ([@codykaup](https://github.com/codykaup))

#### Authors: 3

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))
- Reuben Ellis ([@ethriel3695](https://github.com/ethriel3695))

---

# v18.13.3 (Thu Oct 22 2026)

### Release Notes

#### Lower default TurboSnap lockfile parse concurrency to 1 ([#1564](https://github.com/chromaui/chromatic-cli/pull/1564))

TurboSnap now parses one lockfile at a time by default (previously 200), which greatly reduces peak memory in repositories with many package manifests. Wall time is unchanged, since parsing is synchronous. Set `CHROMATIC_TURBOSNAP_PACKAGE_CONCURRENCY` to override the default.

---

#### 🐛 Bug Fix

- Lower default TurboSnap lockfile parse concurrency to 1 [#1564](https://github.com/chromaui/chromatic-cli/pull/1564) ([@codykaup](https://github.com/codykaup))
- [TurboSnap v2] Skip generated directories under `node_modules` [#1557](https://github.com/chromaui/chromatic-cli/pull/1557) ([@codykaup](https://github.com/codykaup))
- Replace raceFulfilled with Promise.any and fix findChangedPackageFiles short-circuit [#1556](https://github.com/chromaui/chromatic-cli/pull/1556) ([@codykaup](https://github.com/codykaup))
- Show upload task as skipped when TurboSnap bypasses the build [#1559](https://github.com/chromaui/chromatic-cli/pull/1559) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.13.2 (Wed Oct 21 2026)

#### 🐛 Bug Fix

- [git] Speed up baseline commit filtering [#1561](https://github.com/chromaui/chromatic-cli/pull/1561) ([@sharmila-oai](https://github.com/sharmila-oai))
- Fold webpack loader-chain stats ids onto their resource [#1550](https://github.com/chromaui/chromatic-cli/pull/1550) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Sharmila ([@sharmila-oai](https://github.com/sharmila-oai))

---

# v18.13.1 (Wed Oct 21 2026)

#### 🐛 Bug Fix

- Confirm COMPONENTOWNERS upload outside the interactive UI [#1551](https://github.com/chromaui/chromatic-cli/pull/1551) ([@justin-thurman](https://github.com/justin-thurman))
- [TurboSnap v2] Tighten context-marker matching [#1554](https://github.com/chromaui/chromatic-cli/pull/1554) ([@ObviousApp](https://github.com/ObviousApp) [@codykaup](https://github.com/codykaup) [@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot]))
- Authenticate action publish pushes with a credential helper [#1552](https://github.com/chromaui/chromatic-cli/pull/1552) ([@justin-thurman](https://github.com/justin-thurman))
- Remove `no-secrets` lint rule [#1555](https://github.com/chromaui/chromatic-cli/pull/1555) ([@codykaup](https://github.com/codykaup))
- [TurboSnap v2]: fold NUL-prefixed and query-suffixed stats ids into the file they stand for [#1529](https://github.com/chromaui/chromatic-cli/pull/1529) ([@ObviousApp](https://github.com/ObviousApp) [@codykaup](https://github.com/codykaup) [@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot]))
- Keep credentials out of the diagnostics and log files [#1536](https://github.com/chromaui/chromatic-cli/pull/1536) ([@ObviousApp](https://github.com/ObviousApp) [@codykaup](https://github.com/codykaup) [@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot]))
- Merge TurboSnap V1 modules that normalize to one name [#1530](https://github.com/chromaui/chromatic-cli/pull/1530) ([@ObviousApp](https://github.com/ObviousApp) [@codykaup](https://github.com/codykaup) [@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot]))
- Skip tests on PRs that only change docs and agent files [#1540](https://github.com/chromaui/chromatic-cli/pull/1540) ([@codykaup](https://github.com/codykaup))
- Skip release when there is nothing to release [#1545](https://github.com/chromaui/chromatic-cli/pull/1545) ([@codykaup](https://github.com/codykaup))
- fix: preserve orb toolchain selection after environment reload [#1549](https://github.com/chromaui/chromatic-cli/pull/1549) ([@justin-thurman](https://github.com/justin-thurman))
- Add CLI verification skills [#1533](https://github.com/chromaui/chromatic-cli/pull/1533) ([@codykaup](https://github.com/codykaup))
- Add amp orb setup scripts [#1548](https://github.com/chromaui/chromatic-cli/pull/1548) ([@justin-thurman](https://github.com/justin-thurman))
- Merge pull request #1547 from chromaui/cody/cap-5335-turbosnap-v1-rsbuild-concatenated-story-module-becomes-the [#1547](https://github.com/chromaui/chromatic-cli/pull/1547) ([@codykaup](https://github.com/codykaup))
- Merge pull request #1546 from chromaui/cody/cap-5336-turbosnap-v1-opaque-nul-ids-0commonjshelpersjs-0vitepreload [#1546](https://github.com/chromaui/chromatic-cli/pull/1546) ([@codykaup](https://github.com/codykaup))
- Merge pull request #1544 from chromaui/cody/cap-5104 [#1544](https://github.com/chromaui/chromatic-cli/pull/1544) ([@codykaup](https://github.com/codykaup))
- Fix "Build passed" output for exit-zero builds with pending or denied changes [#1535](https://github.com/chromaui/chromatic-cli/pull/1535) ([@ObviousApp](https://github.com/ObviousApp) [@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot]))
- Don't log "Traversing dependencies" when TurboSnap tracing will not run [#1539](https://github.com/chromaui/chromatic-cli/pull/1539) ([@ObviousApp](https://github.com/ObviousApp) [@coderabbitai[bot]](https://github.com/coderabbitai[bot]) [@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot]))
- Fail fast when an explicit `--config-file` does not exist [#1534](https://github.com/chromaui/chromatic-cli/pull/1534) ([@ObviousApp](https://github.com/ObviousApp) [@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot]))
- Remove `**/build/*` ESLint ignore [#1538](https://github.com/chromaui/chromatic-cli/pull/1538) ([@ObviousApp](https://github.com/ObviousApp) [@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot]))
- Add AGENTS.md with public-repository guidance for agents [#1532](https://github.com/chromaui/chromatic-cli/pull/1532) ([@codykaup](https://github.com/codykaup))
- Pass visited commit SHAs to git log via stdin to avoid E2BIG [#1531](https://github.com/chromaui/chromatic-cli/pull/1531) ([@b-pm](https://github.com/b-pm))

#### Authors: 6

- [@coderabbitai[bot]](https://github.com/coderabbitai[bot])
- [@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot])
- B. ([@b-pm](https://github.com/b-pm))
- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))
- Obvious ([@ObviousApp](https://github.com/ObviousApp))

---

# v18.13.0 (Fri Oct 16 2026)

#### 🚀 Enhancement

- [TurboSnap v2] Apply gitignore values from sibling packages in monorepos [#1527](https://github.com/chromaui/chromatic-cli/pull/1527) ([@ObviousApp](https://github.com/ObviousApp) [@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot]))
- [TurboSnap v2] Skip gitignored files in the Storybook config directory [#1525](https://github.com/chromaui/chromatic-cli/pull/1525) ([@codykaup](https://github.com/codykaup))
- [TurboSnap v2] Add `--untraced` support [#1522](https://github.com/chromaui/chromatic-cli/pull/1522) ([@codykaup](https://github.com/codykaup))
- [TurboSnap v2] Add `--externals` support [#1516](https://github.com/chromaui/chromatic-cli/pull/1516) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Dedupe concurrent Release workflow runs [#1526](https://github.com/chromaui/chromatic-cli/pull/1526) ([@ObviousApp](https://github.com/ObviousApp) [@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot]))
- Autobuild onboarding: add .obvious agent contract (validated local dev + snapshot) [#1521](https://github.com/chromaui/chromatic-cli/pull/1521) ([@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot]) [@ObviousApp](https://github.com/ObviousApp))

#### Authors: 3

- [@obvious-autobuild[bot]](https://github.com/obvious-autobuild[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Obvious ([@ObviousApp](https://github.com/ObviousApp))

---

# v18.12.2 (Wed Oct 14 2026)

#### 🐛 Bug Fix

- [WFL-1206] Azure DevOps slug parsing [#1517](https://github.com/chromaui/chromatic-cli/pull/1517) ([@ax-vasquez](https://github.com/ax-vasquez))
- Remove alpha warning from React Native build [#1520](https://github.com/chromaui/chromatic-cli/pull/1520) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 2

- Armando Vasquez ([@ax-vasquez](https://github.com/ax-vasquez))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v18.12.1 (Tue Oct 13 2026)

#### 🐛 Bug Fix

- List untracked files relative to the repository root [#1519](https://github.com/chromaui/chromatic-cli/pull/1519) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.12.0 (Thu Oct 08 2026)

#### 🚀 Enhancement

- [TurboSnap v2] Skip files that git ignores [#1515](https://github.com/chromaui/chromatic-cli/pull/1515) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- [WFL-1014] fix: add ADO provider support and generic speedUpCI message [#1464](https://github.com/chromaui/chromatic-cli/pull/1464) ([@ax-vasquez](https://github.com/ax-vasquez))

#### Authors: 2

- Armando Vasquez ([@ax-vasquez](https://github.com/ax-vasquez))
- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.11.0 (Mon Oct 05 2026)

#### 🚀 Enhancement

- Communicate the number of ignored tests [#1481](https://github.com/chromaui/chromatic-cli/pull/1481) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 1

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v18.10.2 (Fri Oct 02 2026)

#### 🐛 Bug Fix

- Skip TurboSnap v2 hash collection when TurboSnap is explicitly disabled [#1511](https://github.com/chromaui/chromatic-cli/pull/1511) ([@codykaup](https://github.com/codykaup))
- Hash single-file `staticDirs` entries in the TurboSnap v2 manifest [#1509](https://github.com/chromaui/chromatic-cli/pull/1509) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.10.1 (Mon Sep 28 2026)

#### 🐛 Bug Fix

- Advise users when the Storybook config directory is invalid [#1499](https://github.com/chromaui/chromatic-cli/pull/1499) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.10.0 (Mon Sep 28 2026)

#### 🚀 Enhancement

- Parse PNPM lock files and support PNPM workspaces [#1502](https://github.com/chromaui/chromatic-cli/pull/1502) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Parse PNPM 12 multi-document lockfiles [#1505](https://github.com/chromaui/chromatic-cli/pull/1505) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.9.6 (Mon Sep 28 2026)

#### 🐛 Bug Fix

- Run TurboSnap v1 when no files changed [#1508](https://github.com/chromaui/chromatic-cli/pull/1508) ([@codykaup](https://github.com/codykaup))
- Remove unused dependencies [#1503](https://github.com/chromaui/chromatic-cli/pull/1503) ([@codykaup](https://github.com/codykaup))
- Speed up CI installs and run checks in parallel [#1504](https://github.com/chromaui/chromatic-cli/pull/1504) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.9.5 (Tue Sep 22 2026)

#### 🐛 Bug Fix

- Follow committed symlinks when checking out baseline lockfiles [#1501](https://github.com/chromaui/chromatic-cli/pull/1501) ([@codykaup](https://github.com/codykaup))
- Advise users when TurboSnap v2 runs without dependencies [#1498](https://github.com/chromaui/chromatic-cli/pull/1498) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.9.4 (Thu Sep 17 2026)

#### 🐛 Bug Fix

- Add TurboSnap v2 context to Sentry and log Storybook resolution paths [#1496](https://github.com/chromaui/chromatic-cli/pull/1496) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.9.3 (Thu Sep 17 2026)

#### 🐛 Bug Fix

- Determine globals by their imports [#1489](https://github.com/chromaui/chromatic-cli/pull/1489) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.9.2 (Thu Sep 17 2026)

#### 🐛 Bug Fix

- Upgrade bundled Lodash to 4.18.1 [#1495](https://github.com/chromaui/chromatic-cli/pull/1495) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 1

- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v18.9.1 (Wed Sep 16 2026)

#### 🐛 Bug Fix

- Read Storybook version from config directory then fallback [#1491](https://github.com/chromaui/chromatic-cli/pull/1491) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.9.0 (Tue Sep 15 2026)

#### 🚀 Enhancement

- Always upload TurboSnap v2 hashes [#1490](https://github.com/chromaui/chromatic-cli/pull/1490) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.8.1 (Fri Sep 11 2026)

#### 🐛 Bug Fix

- Ignore `ENAMETOOLONG` errors [#1485](https://github.com/chromaui/chromatic-cli/pull/1485) ([@codykaup](https://github.com/codykaup))
- Strip webpack escape characters in file paths [#1484](https://github.com/chromaui/chromatic-cli/pull/1484) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.8.0 (Thu Sep 10 2026)

#### 🚀 Enhancement

- Set component owners if present [#1478](https://github.com/chromaui/chromatic-cli/pull/1478) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 1

- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v18.7.4 (Wed Sep 09 2026)

#### 🐛 Bug Fix

- Filter `.storybook/*.md` and `.storybook/*.txt` changes from TurboSnap v2 [#1482](https://github.com/chromaui/chromatic-cli/pull/1482) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.7.3 (Wed Sep 09 2026)

#### 🐛 Bug Fix

- Remove TurboSnap v2 Sentry fingerprinting [#1480](https://github.com/chromaui/chromatic-cli/pull/1480) ([@codykaup](https://github.com/codykaup))
- Expand E2E verbiage [#1474](https://github.com/chromaui/chromatic-cli/pull/1474) ([@codykaup](https://github.com/codykaup))
- fix: build failures not to reference Storybook when in Vitest run [#1473](https://github.com/chromaui/chromatic-cli/pull/1473) ([@AriPerkkio](https://github.com/AriPerkkio))
- fix: descriptive TurboSnap errors in Vitest runs [#1468](https://github.com/chromaui/chromatic-cli/pull/1468) ([@AriPerkkio](https://github.com/AriPerkkio) [@codykaup](https://github.com/codykaup))

#### Authors: 2

- Ari Perkkiö ([@AriPerkkio](https://github.com/AriPerkkio))
- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.7.2 (Mon Aug 31 2026)

#### 🐛 Bug Fix

- Add Sentry tags to TurboSnap v2 events [#1469](https://github.com/chromaui/chromatic-cli/pull/1469) ([@codykaup](https://github.com/codykaup))
- [TurboSnap v2] Filter data URLs [#1470](https://github.com/chromaui/chromatic-cli/pull/1470) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.7.1 (Fri Aug 28 2026)

#### 🐛 Bug Fix

- fix: `chromaui/action` to resolve correct E2E package when multiple are installed [#1465](https://github.com/chromaui/chromatic-cli/pull/1465) ([@AriPerkkio](https://github.com/AriPerkkio))

#### Authors: 1

- Ari Perkkiö ([@AriPerkkio](https://github.com/AriPerkkio))

---

# v18.7.0 (Fri Aug 28 2026)

#### 🚀 Enhancement

- TurboSnap v2 release (runs alongside v1) [#1463](https://github.com/chromaui/chromatic-cli/pull/1463) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.6.2 (Fri Aug 28 2026)

#### 🐛 Bug Fix

- Return capture counts on bypassed builds [#1467](https://github.com/chromaui/chromatic-cli/pull/1467) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.6.1 (Thu Aug 27 2026)

#### 🐛 Bug Fix

- [CHDX-1120] Align CLI snapshot terminology [#1461](https://github.com/chromaui/chromatic-cli/pull/1461) ([@domyen](https://github.com/domyen) [@winkerVSbecks](https://github.com/winkerVSbecks))

#### Authors: 2

- Dominic Nguyen ([@domyen](https://github.com/domyen))
- Varun Vachhar ([@winkerVSbecks](https://github.com/winkerVSbecks))

---

# v18.6.0 (Tue Aug 25 2026)

#### 🚀 Enhancement

- Support PNPM when installing dependencies [#1462](https://github.com/chromaui/chromatic-cli/pull/1462) ([@codykaup](https://github.com/codykaup))
- [TurboSnap v2] Add subcommand to generate v2 manifest [#1456](https://github.com/chromaui/chromatic-cli/pull/1456) ([@codykaup](https://github.com/codykaup))
- [TurboSnap v2] Add runner entrypoint [#1453](https://github.com/chromaui/chromatic-cli/pull/1453) ([@codykaup](https://github.com/codykaup))
- [TurboSnap v2] Upload TurboSnap manifest to Index [#1444](https://github.com/chromaui/chromatic-cli/pull/1444) ([@codykaup](https://github.com/codykaup))
- [TurboSnap v2] Build the full TurboSnap manifest [#1442](https://github.com/chromaui/chromatic-cli/pull/1442) ([@codykaup](https://github.com/codykaup))
- [TurboSnap v2] Add story detection [#1441](https://github.com/chromaui/chromatic-cli/pull/1441) ([@codykaup](https://github.com/codykaup))
- [TurboSnap v2] Add Storybook version detection [#1440](https://github.com/chromaui/chromatic-cli/pull/1440) ([@codykaup](https://github.com/codykaup))
- [TurboSnap v2] Add helpers to parse `preview-stats.json` [#1436](https://github.com/chromaui/chromatic-cli/pull/1436) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Ignore Claude worktrees [#1448](https://github.com/chromaui/chromatic-cli/pull/1448) ([@codykaup](https://github.com/codykaup))
- Remove `actions/checkout` version from logs [#1447](https://github.com/chromaui/chromatic-cli/pull/1447) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.5.0 (Wed Aug 19 2026)

#### 🚀 Enhancement

- Include more git info in diagnostics and debug logging for ancestor calculation [#1429](https://github.com/chromaui/chromatic-cli/pull/1429) ([@tmeasday](https://github.com/tmeasday))

#### Authors: 1

- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v18.4.0 (Tue Aug 18 2026)

#### 🚀 Enhancement

- Resolve `ctx.storybook` paths to absolute paths [#1433](https://github.com/chromaui/chromatic-cli/pull/1433) ([@codykaup](https://github.com/codykaup))
- Improve Storybook main config parsing [#1432](https://github.com/chromaui/chromatic-cli/pull/1432) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v18.3.0 (Tue Aug 18 2026)

#### 🚀 Enhancement

- Filter `.storybook/*.md` and `.storybook/*.txt` changes from TurboSnap [#1446](https://github.com/chromaui/chromatic-cli/pull/1446) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Grab correct version of `@storybook/angular-vite` [#1445](https://github.com/chromaui/chromatic-cli/pull/1445) ([@codykaup](https://github.com/codykaup))
- Support `DO_NOT_TRACK` & `CHROMATIC_DISABLE_TELEMETRY` [#1438](https://github.com/chromaui/chromatic-cli/pull/1438) ([@jmhobbs](https://github.com/jmhobbs))
- fix: pass Chromatic Project ID in `buildStorybook` [#1437](https://github.com/chromaui/chromatic-cli/pull/1437) ([@AriPerkkio](https://github.com/AriPerkkio))
- Fix CI release step [#1435](https://github.com/chromaui/chromatic-cli/pull/1435) ([@codykaup](https://github.com/codykaup))

#### Authors: 3

- Ari Perkkiö ([@AriPerkkio](https://github.com/AriPerkkio))
- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v18.2.0 (Tue Aug 11 2026)

#### 🚀 Enhancement

- Restore patch build functionality [#1428](https://github.com/chromaui/chromatic-cli/pull/1428) ([@jmhobbs](https://github.com/jmhobbs))

#### 🐛 Bug Fix

- Upgrade Yarn and set `npmMinimalAgeGate` to 7 days [#1427](https://github.com/chromaui/chromatic-cli/pull/1427) ([@jmhobbs](https://github.com/jmhobbs))
- Support more `.storybook/main` config structures [#1424](https://github.com/chromaui/chromatic-cli/pull/1424) ([@codykaup](https://github.com/codykaup))
- Bound `getFileHashes` peak memory by concurrency [#1426](https://github.com/chromaui/chromatic-cli/pull/1426) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v18.1.0 (Tue Jul 21 2026)

#### 🚀 Enhancement

- TurboSnap: Skipped -> Bypassed [#1419](https://github.com/chromaui/chromatic-cli/pull/1419) ([@codykaup](https://github.com/codykaup))
- Isolate TurboSnap version 1.0 [#1418](https://github.com/chromaui/chromatic-cli/pull/1418) ([@codykaup](https://github.com/codykaup))
- Reorganize TurboSnap to return results instead of mutating `ctx` [#1417](https://github.com/chromaui/chromatic-cli/pull/1417) ([@codykaup](https://github.com/codykaup))
- Setup smoke-test directory for tests [#1412](https://github.com/chromaui/chromatic-cli/pull/1412) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- :pencil2: Add a --help command-line parameter for publishAction. [#1415](https://github.com/chromaui/chromatic-cli/pull/1415) ([@jwir3](https://github.com/jwir3))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Scott Johnson ([@jwir3](https://github.com/jwir3))

---

# v18.0.1 (Thu Jul 02 2026)

#### 🐛 Bug Fix

- Fix silent error swallowing early in CLI invocation [#1413](https://github.com/chromaui/chromatic-cli/pull/1413) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 1

- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v18.0.0 (Wed Jul 01 2026)

#### 💥 Breaking Change

- Update CLI task list to render with Clack [#1390](https://github.com/chromaui/chromatic-cli/pull/1390) ([@justin-thurman](https://github.com/justin-thurman))

#### 🚀 Enhancement

- Implement logRenderer [#1378](https://github.com/chromaui/chromatic-cli/pull/1378) ([@justin-thurman](https://github.com/justin-thurman))

#### 🐛 Bug Fix

- Update upload task to log ancestor build details [#1411](https://github.com/chromaui/chromatic-cli/pull/1411) ([@justin-thurman](https://github.com/justin-thurman))
- Migrate `snapshot` to Clack [#1410](https://github.com/chromaui/chromatic-cli/pull/1410) ([@justin-thurman](https://github.com/justin-thurman))
- Migrate `verify` to Clack [#1409](https://github.com/chromaui/chromatic-cli/pull/1409) ([@justin-thurman](https://github.com/justin-thurman))
- Migrate `upload` task to Clack [#1404](https://github.com/chromaui/chromatic-cli/pull/1404) ([@justin-thurman](https://github.com/justin-thurman))
- Migrate `prepare` to Clack [#1402](https://github.com/chromaui/chromatic-cli/pull/1402) ([@justin-thurman](https://github.com/justin-thurman))
- Migrate `build` to Clack renderer [#1398](https://github.com/chromaui/chromatic-cli/pull/1398) ([@justin-thurman](https://github.com/justin-thurman))
- Add error class to carry exit code information to `runTask` [#1397](https://github.com/chromaui/chromatic-cli/pull/1397) ([@justin-thurman](https://github.com/justin-thurman))
- Implement a spinner renderer [#1396](https://github.com/chromaui/chromatic-cli/pull/1396) ([@justin-thurman](https://github.com/justin-thurman))
- Adds a progress bar renderer [#1395](https://github.com/chromaui/chromatic-cli/pull/1395) ([@justin-thurman](https://github.com/justin-thurman))
- Migrate `initialize` to Clack renderer [#1393](https://github.com/chromaui/chromatic-cli/pull/1393) ([@justin-thurman](https://github.com/justin-thurman))
- Migrate `storybookInfo` to Clack [#1392](https://github.com/chromaui/chromatic-cli/pull/1392) ([@justin-thurman](https://github.com/justin-thurman))
- Migrate `gitInfo` to Clack [#1389](https://github.com/chromaui/chromatic-cli/pull/1389) ([@justin-thurman](https://github.com/justin-thurman))
- Implement mid-task UI updates [#1388](https://github.com/chromaui/chromatic-cli/pull/1388) ([@justin-thurman](https://github.com/justin-thurman))
- Implement Clack-based storybook rendering [#1386](https://github.com/chromaui/chromatic-cli/pull/1386) ([@justin-thurman](https://github.com/justin-thurman))
- Fan out `auth` and `intro` output to Clack and file logging [#1384](https://github.com/chromaui/chromatic-cli/pull/1384) ([@justin-thurman](https://github.com/justin-thurman))
- Implement `broadcastRenderer` to fan out multiple `TaskRenderer`s [#1379](https://github.com/chromaui/chromatic-cli/pull/1379) ([@justin-thurman](https://github.com/justin-thurman))
- Implement Clack-based task rendering and tracer bullet the `auth` task [#1358](https://github.com/chromaui/chromatic-cli/pull/1358) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 1

- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v17.8.0 (Mon Jun 29 2026)

#### 🚀 Enhancement

- Include ancestor build details on a fully TurboSnapped build [#1406](https://github.com/chromaui/chromatic-cli/pull/1406) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v17.7.2 (Fri Jun 26 2026)

#### 🐛 Bug Fix

- Only upload metadata files with a valid S3 path [#1408](https://github.com/chromaui/chromatic-cli/pull/1408) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v17.7.1 (Thu Jun 25 2026)

#### 🐛 Bug Fix

- React Native: Parse build command from config file [#1405](https://github.com/chromaui/chromatic-cli/pull/1405) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v17.7.0 (Thu Jun 25 2026)

#### 🚀 Enhancement

- Skip upload, verify, and snapshot tasks when detecting no changes from TurboSnap [#1394](https://github.com/chromaui/chromatic-cli/pull/1394) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v17.6.0 (Wed Jun 24 2026)

#### 🚀 Enhancement

- Automatically upload metadata files on TurboSnap bails [#1400](https://github.com/chromaui/chromatic-cli/pull/1400) ([@codykaup](https://github.com/codykaup))
- Log untraced files and its matching glob [#1403](https://github.com/chromaui/chromatic-cli/pull/1403) ([@codykaup](https://github.com/codykaup))
- Show full trace path to bail file reason [#1401](https://github.com/chromaui/chromatic-cli/pull/1401) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v17.5.0 (Wed Jun 17 2026)

#### 🚀 Enhancement

- Add context around file adds/moves in `BaselineCheckoutFailedError` bails [#1391](https://github.com/chromaui/chromatic-cli/pull/1391) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v17.4.1 (Thu Jun 11 2026)

#### 🐛 Bug Fix

- fix: e2e build command ignores arguments when used with npm [#1385](https://github.com/chromaui/chromatic-cli/pull/1385) ([@sentience](https://github.com/sentience) [@AriPerkkio](https://github.com/AriPerkkio) [@jmhobbs](https://github.com/jmhobbs))

#### Authors: 3

- Ari Perkkiö ([@AriPerkkio](https://github.com/AriPerkkio))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))
- Kevin Yank ([@sentience](https://github.com/sentience))

---

# v17.4.0 (Tue Jun 09 2026)

#### 🚀 Enhancement

- Add additional bail details to `invalidChangedFiles` [#1355](https://github.com/chromaui/chromatic-cli/pull/1355) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Update Codecov to fix GPG issue [#1387](https://github.com/chromaui/chromatic-cli/pull/1387) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v17.3.0 (Fri Jun 05 2026)

#### 🚀 Enhancement

- :wrench: Add a configuration parameter that controls git timeout. [#1371](https://github.com/chromaui/chromatic-cli/pull/1371) ([@jwir3](https://github.com/jwir3))

#### 🐛 Bug Fix

- Remove unused `subdir` directory [#1381](https://github.com/chromaui/chromatic-cli/pull/1381) ([@codykaup](https://github.com/codykaup))
- Increase Sentry message length [#1380](https://github.com/chromaui/chromatic-cli/pull/1380) ([@codykaup](https://github.com/codykaup))
- Bump `typescript-eslint` to fix TypeScript warning [#1373](https://github.com/chromaui/chromatic-cli/pull/1373) ([@codykaup](https://github.com/codykaup))
- Drop `slash` dependency for internal helper [#1374](https://github.com/chromaui/chromatic-cli/pull/1374) ([@codykaup](https://github.com/codykaup))
- `react-native-build`: Don't overwrite artifacts without permission. [#1364](https://github.com/chromaui/chromatic-cli/pull/1364) ([@jmhobbs](https://github.com/jmhobbs))
- Set `patch` label for Dependabot PRs [#1370](https://github.com/chromaui/chromatic-cli/pull/1370) ([@codykaup](https://github.com/codykaup))
- Update Dependabot to skip test fixture dependencies [#1363](https://github.com/chromaui/chromatic-cli/pull/1363) ([@codykaup](https://github.com/codykaup))

#### Authors: 3

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))
- Scott Johnson ([@jwir3](https://github.com/jwir3))

---

# v17.2.0 (Mon Jun 01 2026)

#### 🚀 Enhancement

- Join individual bail subreasons into a single field [#1357](https://github.com/chromaui/chromatic-cli/pull/1357) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v17.1.0 (Wed May 27 2026)

#### 🚀 Enhancement

- Add additional bail details to `changedPackageFiles` [#1344](https://github.com/chromaui/chromatic-cli/pull/1344) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v17.0.1 (Tue May 26 2026)

#### 🐛 Bug Fix

- Delay check of `build-storybook` script validation [#1327](https://github.com/chromaui/chromatic-cli/pull/1327) ([@jmhobbs](https://github.com/jmhobbs))
- Force `es-toolkit` version to avoid bundle error in Yarn classic smoke test [#1347](https://github.com/chromaui/chromatic-cli/pull/1347) ([@codykaup](https://github.com/codykaup))
- Fix TurboSnap mis-categorizing static assets as Storybook config changes [#1340](https://github.com/chromaui/chromatic-cli/pull/1340) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v17.0.0 (Tue May 19 2026)

#### 💥 Breaking Change

- Drop support for Node 20 and define supported Node engines [#1334](https://github.com/chromaui/chromatic-cli/pull/1334) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Promotes `prepare`, `build`, and `verify` tasks to modules [#1331](https://github.com/chromaui/chromatic-cli/pull/1331) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v16.10.1 (Fri May 15 2026)

#### 🐛 Bug Fix

- Fix `getUncommittedHash` in Windows environments [#1332](https://github.com/chromaui/chromatic-cli/pull/1332) ([@codykaup](https://github.com/codykaup))
- Increase flaky test timeout [#1326](https://github.com/chromaui/chromatic-cli/pull/1326) ([@codykaup](https://github.com/codykaup))
- Refactor `initialize` task to use typed inputs and outputs [#1323](https://github.com/chromaui/chromatic-cli/pull/1323) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v16.10.0 (Mon May 11 2026)

#### 🚀 Enhancement

- Add `share()` to Node API [#1284](https://github.com/chromaui/chromatic-cli/pull/1284) ([@codykaup](https://github.com/codykaup) [@katiebayes](https://github.com/katiebayes))

#### 🐛 Bug Fix

- Migrate `gitInfo` task to typed inputs and outputs [#1314](https://github.com/chromaui/chromatic-cli/pull/1314) ([@justin-thurman](https://github.com/justin-thurman))
- Add config option for building multiple Android architectures [#1321](https://github.com/chromaui/chromatic-cli/pull/1321) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 4

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))
- Katie Bayes ([@katiebayes](https://github.com/katiebayes))

---

# v16.9.1 (Thu May 07 2026)

#### 🐛 Bug Fix

- Add additional environment variables to RN build [#1319](https://github.com/chromaui/chromatic-cli/pull/1319) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 1

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v16.9.0 (Wed May 06 2026)

#### 🚀 Enhancement

- Allow skip without a project token [#1310](https://github.com/chromaui/chromatic-cli/pull/1310) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v16.8.0 (Tue May 05 2026)

#### 🚀 Enhancement

- Add test for external storybook config changes and TS [#1316](https://github.com/chromaui/chromatic-cli/pull/1316) ([@tmeasday](https://github.com/tmeasday))

#### 🐛 Bug Fix

- Move `xcodebuild` to shared executor [#1318](https://github.com/chromaui/chromatic-cli/pull/1318) ([@jmhobbs](https://github.com/jmhobbs))
- Only build Android ABI for x86_64 [#1308](https://github.com/chromaui/chromatic-cli/pull/1308) ([@jmhobbs](https://github.com/jmhobbs))
- Add output environment variable to RN builds [#1307](https://github.com/chromaui/chromatic-cli/pull/1307) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 2

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))
- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v16.7.0 (Mon May 04 2026)

#### 🚀 Enhancement

- Add React Native build stage [#1297](https://github.com/chromaui/chromatic-cli/pull/1297) ([@jmhobbs](https://github.com/jmhobbs))
- Make Storybook metadata output generic [#1311](https://github.com/chromaui/chromatic-cli/pull/1311) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Migrate `setStorybookInfo` task to typed inputs and outputs [#1306](https://github.com/chromaui/chromatic-cli/pull/1306) ([@justin-thurman](https://github.com/justin-thurman))
- Scaffolding for removing `Context` from CLI task bodies [#1302](https://github.com/chromaui/chromatic-cli/pull/1302) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 3

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v16.6.3 (Wed Apr 29 2026)

#### 🐛 Bug Fix

- Retry file upload if file deduplication fails [#1296](https://github.com/chromaui/chromatic-cli/pull/1296) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v16.6.2 (Wed Apr 29 2026)

#### 🐛 Bug Fix

- Fix crash when checking for CLI updates [#1305](https://github.com/chromaui/chromatic-cli/pull/1305) ([@annaet](https://github.com/annaet) [@codykaup](https://github.com/codykaup))

#### Authors: 2

- Anna Thomas ([@annaet](https://github.com/annaet))
- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v16.6.1 (Tue Apr 28 2026)

#### 🐛 Bug Fix

- On React Native builds check for ABI compatibility before upload [#1295](https://github.com/chromaui/chromatic-cli/pull/1295) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 1

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v16.6.0 (Thu Apr 23 2026)

#### 🚀 Enhancement

- Send analytics for Storybook build failures [#1287](https://github.com/chromaui/chromatic-cli/pull/1287) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 1

- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v16.5.0 (Tue Apr 21 2026)

#### 🚀 Enhancement

- [WFL-208] Extract `refs` field from Storybook and pass when announcing build [#1283](https://github.com/chromaui/chromatic-cli/pull/1283) ([@ax-vasquez](https://github.com/ax-vasquez))
- Validate `@storybook/react-native` version [#1288](https://github.com/chromaui/chromatic-cli/pull/1288) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Add a React Native section to the config file [#1289](https://github.com/chromaui/chromatic-cli/pull/1289) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 3

- Armando Vasquez ([@ax-vasquez](https://github.com/ax-vasquez))
- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v16.4.0 (Tue Apr 21 2026)

#### 🚀 Enhancement

- Upgrade to Storybook 10 [#1268](https://github.com/chromaui/chromatic-cli/pull/1268) ([@jmhobbs](https://github.com/jmhobbs))
- React Native build command [#1274](https://github.com/chromaui/chromatic-cli/pull/1274) ([@jmhobbs](https://github.com/jmhobbs))

#### 🐛 Bug Fix

- Upgrade to `tsdown` [#1282](https://github.com/chromaui/chromatic-cli/pull/1282) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 1

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v16.3.0 (Tue Apr 14 2026)

#### 🚀 Enhancement

- feat: add `--vitest` flag for `@chromatic-com/vitest` integration [#1252](https://github.com/chromaui/chromatic-cli/pull/1252) ([@AriPerkkio](https://github.com/AriPerkkio))
- Show more information on invalid React Native builds [#1271](https://github.com/chromaui/chromatic-cli/pull/1271) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- Ari Perkkiö ([@AriPerkkio](https://github.com/AriPerkkio))
- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v16.2.0 (Thu Apr 09 2026)

#### 🚀 Enhancement

- Improve merge queue support [#1256](https://github.com/chromaui/chromatic-cli/pull/1256) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- test: improve chromatic-e2e related tests [#1273](https://github.com/chromaui/chromatic-cli/pull/1273) ([@AriPerkkio](https://github.com/AriPerkkio))
- test: update Vitest to v4 [#1266](https://github.com/chromaui/chromatic-cli/pull/1266) ([@AriPerkkio](https://github.com/AriPerkkio))
- Throw error on React Native projects using TurboSnap [#1267](https://github.com/chromaui/chromatic-cli/pull/1267) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- Ari Perkkiö ([@AriPerkkio](https://github.com/AriPerkkio))
- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v16.1.0 (Thu Apr 02 2026)

#### 🚀 Enhancement

- Best effort alternative to tree-kill that swallows errors [#1261](https://github.com/chromaui/chromatic-cli/pull/1261) ([@jmhobbs](https://github.com/jmhobbs) [@justin-thurman](https://github.com/justin-thurman))

#### 🐛 Bug Fix

- Merge pull request #1265 from chromaui/CAP-4242-unit-tests [#1265](https://github.com/chromaui/chromatic-cli/pull/1265) ([@justin-thurman](https://github.com/justin-thurman))
- Create workflow for action-canary release [#1255](https://github.com/chromaui/chromatic-cli/pull/1255) ([@jmhobbs](https://github.com/jmhobbs))
- Upgrade `eslint` version [#1253](https://github.com/chromaui/chromatic-cli/pull/1253) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 2

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v16.0.0 (Mon Mar 23 2026)

#### 💥 Breaking Change

- Drop support for Node 18 and update GitHub Action to Node 24 [#1251](https://github.com/chromaui/chromatic-cli/pull/1251) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v15.3.1 (Mon Mar 23 2026)

#### 🐛 Bug Fix

- Properly timeout process tree in shell commands [#1254](https://github.com/chromaui/chromatic-cli/pull/1254) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v15.3.0 (Mon Mar 16 2026)

#### 🚀 Enhancement

- Integrate manifest generation script [#1244](https://github.com/chromaui/chromatic-cli/pull/1244) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v15.2.0 (Mon Feb 23 2026)

#### 🚀 Enhancement

- :sparkle: Add input parameter chromaticSha. [#1241](https://github.com/chromaui/chromatic-cli/pull/1241) ([@jwir3](https://github.com/jwir3))

#### Authors: 1

- Scott Johnson ([@jwir3](https://github.com/jwir3))

---

# v15.1.1 (Tue Feb 17 2026)

#### 🐛 Bug Fix

- Add concurrency limits to TurboSnap checks to fix OOM errors with large monorepos [#1242](https://github.com/chromaui/chromatic-cli/pull/1242) ([@Brookke](https://github.com/Brookke) [@codykaup](https://github.com/codykaup))

#### Authors: 2

- Brooke Hatton ([@Brookke](https://github.com/Brookke))
- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v15.1.0 (Tue Feb 10 2026)

#### 🚀 Enhancement

- Add support for iOS React Native projects [#1229](https://github.com/chromaui/chromatic-cli/pull/1229) ([@codykaup](https://github.com/codykaup))
- Only upload `manifest.json`/`storybook.apk`/`storybook.app` [#1240](https://github.com/chromaui/chromatic-cli/pull/1240) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v15.0.0 (Mon Feb 02 2026)

#### 💥 Breaking Change

- Update storybook to `10.x` & upgrade dependencies [#1228](https://github.com/chromaui/chromatic-cli/pull/1228) ([@kasperpeulen](https://github.com/kasperpeulen) [@ndelangen](https://github.com/ndelangen) [@jwir3](https://github.com/jwir3))

#### 🐛 Bug Fix

- Revert "Merge pull request #1228 from chromaui/norbert/further-upgrades" [#1235](https://github.com/chromaui/chromatic-cli/pull/1235) ([@jwir3](https://github.com/jwir3))

#### Authors: 3

- Kasper Peulen ([@kasperpeulen](https://github.com/kasperpeulen))
- Norbert de Langen ([@ndelangen](https://github.com/ndelangen))
- Scott Johnson ([@jwir3](https://github.com/jwir3))

---

# v14.0.0 (Mon Feb 02 2026)

#### 💥 Breaking Change

- Update storybook to `10.x` & upgrade dependencies [#1228](https://github.com/chromaui/chromatic-cli/pull/1228) ([@kasperpeulen](https://github.com/kasperpeulen) [@ndelangen](https://github.com/ndelangen) [@jwir3](https://github.com/jwir3))

#### 🐛 Bug Fix

- Fix dependabot changelog output [#1227](https://github.com/chromaui/chromatic-cli/pull/1227) ([@codykaup](https://github.com/codykaup))

#### Authors: 4

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Kasper Peulen ([@kasperpeulen](https://github.com/kasperpeulen))
- Norbert de Langen ([@ndelangen](https://github.com/ndelangen))
- Scott Johnson ([@jwir3](https://github.com/jwir3))

---

# v13.3.5 (Mon Jan 05 2026)

#### 🐛 Bug Fix

- Adds support for React Native builds [#1224](https://github.com/chromaui/chromatic-cli/pull/1224) ([@justin-thurman](https://github.com/justin-thurman))
- Skip storybook build step for react native [#1225](https://github.com/chromaui/chromatic-cli/pull/1225) ([@justin-thurman](https://github.com/justin-thurman))
- Add React Native asset validation [#1223](https://github.com/chromaui/chromatic-cli/pull/1223) ([@justin-thurman](https://github.com/justin-thurman))
- Add react native app feature flag to CLI context [#1222](https://github.com/chromaui/chromatic-cli/pull/1222) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 1

- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v13.3.4 (Tue Nov 18 2025)

#### 🐛 Bug Fix

- Fix passing signal to Execa [#1220](https://github.com/chromaui/chromatic-cli/pull/1220) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v13.3.3 (Fri Oct 31 2025)

#### 🐛 Bug Fix

- Strip ' + N modules' when matching against untraced files [#1217](https://github.com/chromaui/chromatic-cli/pull/1217) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 1

- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v13.3.2 (Fri Oct 24 2025)

#### 🐛 Bug Fix

- Fix Node 24 security warning [#1215](https://github.com/chromaui/chromatic-cli/pull/1215) ([@codykaup](https://github.com/codykaup))
- Remove `corepack enable` from GitHub Actions [#1218](https://github.com/chromaui/chromatic-cli/pull/1218) ([@justin-thurman](https://github.com/justin-thurman))
- Setup permissions for NPM trusted publishing [#1216](https://github.com/chromaui/chromatic-cli/pull/1216) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v13.3.1 (Tue Oct 21 2025)

#### 🐛 Bug Fix

- Prevent log file from writes during metadata upload [#1214](https://github.com/chromaui/chromatic-cli/pull/1214) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v13.3.0 (Mon Sep 29 2025)

#### 🚀 Enhancement

- Use `--stats-json` with storybook version guard. [#1210](https://github.com/chromaui/chromatic-cli/pull/1210) ([@jmhobbs](https://github.com/jmhobbs))

#### 🐛 Bug Fix

- Trim down some Sentry error reporting [#1209](https://github.com/chromaui/chromatic-cli/pull/1209) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 1

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v13.2.1 (Fri Sep 26 2025)

#### 🐛 Bug Fix

- Remove unused references to view layer [#1207](https://github.com/chromaui/chromatic-cli/pull/1207) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 1

- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v13.2.0 (Fri Sep 19 2025)

#### 🚀 Enhancement

- Updated the mapping for the storybook entry with a recent change in storybook-rsbuild [#1206](https://github.com/chromaui/chromatic-cli/pull/1206) ([@ethriel3695](https://github.com/ethriel3695))

#### Authors: 1

- Reuben Ellis ([@ethriel3695](https://github.com/ethriel3695))

---

# v13.1.5 (Tue Sep 16 2025)

#### 🐛 Bug Fix

- Handle framework names that specify full viewlayer packages [#1204](https://github.com/chromaui/chromatic-cli/pull/1204) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 1

- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v13.1.4 (Fri Aug 29 2025)

#### 🐛 Bug Fix

- Feat:Fix outdated and incorrect links in the CLI [#1202](https://github.com/chromaui/chromatic-cli/pull/1202) ([@jonniebigodes](https://github.com/jonniebigodes))
- Show setup URL on build errors when onboarding. [#1201](https://github.com/chromaui/chromatic-cli/pull/1201) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 2

- [@jonniebigodes](https://github.com/jonniebigodes)
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v13.1.3 (Thu Jul 31 2025)

#### 🐛 Bug Fix

- Remove notify service message logs [#1199](https://github.com/chromaui/chromatic-cli/pull/1199) ([@codykaup](https://github.com/codykaup))
- Replace ad hoc test loggers with `TestLogger` [#1197](https://github.com/chromaui/chromatic-cli/pull/1197) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v13.1.2 (Thu Jul 03 2025)

#### 🐛 Bug Fix

- Copy package files with absolute paths [#1195](https://github.com/chromaui/chromatic-cli/pull/1195) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v13.1.1 (Thu Jul 03 2025)

#### 🐛 Bug Fix

- Skip notify service if there are no tests [#1196](https://github.com/chromaui/chromatic-cli/pull/1196) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v13.1.0 (Wed Jul 02 2025)

#### 🚀 Enhancement

- Get build progress updates through Chromatic notify service [#1191](https://github.com/chromaui/chromatic-cli/pull/1191) ([@justin-thurman](https://github.com/justin-thurman) [@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Dynamically generate `CHROMATIC_NOTIFY_SERVICE_URL` [#1194](https://github.com/chromaui/chromatic-cli/pull/1194) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v13.0.1 (Wed Jun 18 2025)

#### 🐛 Bug Fix

- Wrap env-ci usage and recover from errors. [#1190](https://github.com/chromaui/chromatic-cli/pull/1190) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 1

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v13.0.0 (Mon Jun 16 2025)

#### 💥 Breaking Change

- Remove some deprecated flags [#1188](https://github.com/chromaui/chromatic-cli/pull/1188) ([@jmhobbs](https://github.com/jmhobbs))

#### 🚀 Enhancement

- Log errors in env-ci call [#1189](https://github.com/chromaui/chromatic-cli/pull/1189) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 1

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v12.2.0 (Mon Jun 09 2025)

#### 🚀 Enhancement

- Set `STORYBOOK_INVOKED_BY` env var for SB telemetry [#1180](https://github.com/chromaui/chromatic-cli/pull/1180) ([@tmeasday](https://github.com/tmeasday))

#### Authors: 1

- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v12.1.1 (Fri Jun 06 2025)

#### 🐛 Bug Fix

- Remove requirement for an accepted build [#1187](https://github.com/chromaui/chromatic-cli/pull/1187) ([@tmeasday](https://github.com/tmeasday))

#### Authors: 1

- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v12.1.0 (Wed Jun 04 2025)

#### 🚀 Enhancement

- Split upload task to allow tracing changed files with dry run [#1185](https://github.com/chromaui/chromatic-cli/pull/1185) ([@justin-thurman](https://github.com/justin-thurman))

#### Authors: 1

- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v12.0.0 (Sat May 24 2025)

#### 💥 Breaking Change

- Revert "Revert "Add git command logging and pass `--no-relative` to `git diff`."" [#1184](https://github.com/chromaui/chromatic-cli/pull/1184) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v11.29.0 (Fri May 23 2025)

#### 🚀 Enhancement

- Export `createLogger` and make all arguments optional [#1182](https://github.com/chromaui/chromatic-cli/pull/1182) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v11.28.4 (Fri May 23 2025)

#### 🐛 Bug Fix

- Revert "Add git command logging and pass `--no-relative` to `git diff`." [#1183](https://github.com/chromaui/chromatic-cli/pull/1183) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v11.28.3 (Thu May 22 2025)

#### 🐛 Bug Fix

- Add git command logging and pass `--no-relative` to `git diff`. [#1181](https://github.com/chromaui/chromatic-cli/pull/1181) ([@tmeasday](https://github.com/tmeasday))

#### Authors: 1

- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v11.28.2 (Thu Apr 17 2025)

#### 🐛 Bug Fix

- Use pagination to get all tests in the build [#1175](https://github.com/chromaui/chromatic-cli/pull/1175) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.28.1 (Thu Apr 17 2025)

#### 🐛 Bug Fix

- Return additional build info on action rerun [#1174](https://github.com/chromaui/chromatic-cli/pull/1174) ([@justin-thurman](https://github.com/justin-thurman))
- :pencil2: Update help text to reflect actual state of exitOnceUploaded. [#1169](https://github.com/chromaui/chromatic-cli/pull/1169) ([@jwir3](https://github.com/jwir3))

#### Authors: 2

- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))
- Scott Johnson ([@jwir3](https://github.com/jwir3))

---

# v11.28.0 (Thu Apr 03 2025)

#### 🚀 Enhancement

- Remove unused `viewLayer` and `addons` from CLI metadata [#1167](https://github.com/chromaui/chromatic-cli/pull/1167) ([@justin-thurman](https://github.com/justin-thurman))
- Add `pnpm-lock.yaml` to list of lockfiles [#1164](https://github.com/chromaui/chromatic-cli/pull/1164) ([@codykaup](https://github.com/codykaup))
- Move TurboSnap to a local lib [#1162](https://github.com/chromaui/chromatic-cli/pull/1162) ([@codykaup](https://github.com/codykaup))
- Throw on multiple scanned projects from snyk [#1161](https://github.com/chromaui/chromatic-cli/pull/1161) ([@jmhobbs](https://github.com/jmhobbs))

#### 🐛 Bug Fix

- Preserve git history when publishing new GH action version [#1166](https://github.com/chromaui/chromatic-cli/pull/1166) ([@justin-thurman](https://github.com/justin-thurman))
- Improve TurboSnap tests [#1163](https://github.com/chromaui/chromatic-cli/pull/1163) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 3

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))
- Justin Thurman ([@justin-thurman](https://github.com/justin-thurman))

---

# v11.27.0 (Mon Mar 03 2025)

#### 🚀 Enhancement

- Add PNPM Support for TurboSnap [#1160](https://github.com/chromaui/chromatic-cli/pull/1160) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.26.1 (Wed Feb 26 2025)

#### 🐛 Bug Fix

- Fix moduleName resolution for Storybook files with import cycles. [#1157](https://github.com/chromaui/chromatic-cli/pull/1157) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 1

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.26.0 (Tue Feb 25 2025)

#### 🚀 Enhancement

- Upgrade to latest version of `snyk-nodejs-lockfile-parser` [#1158](https://github.com/chromaui/chromatic-cli/pull/1158) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Add new Vite builder entry for future SB versions [#1155](https://github.com/chromaui/chromatic-cli/pull/1155) ([@codykaup](https://github.com/codykaup))
- Add `outputDir` to action metadata [#1154](https://github.com/chromaui/chromatic-cli/pull/1154) ([@codykaup](https://github.com/codykaup))
- Set Apollo GraphQL client identification headers [#1151](https://github.com/chromaui/chromatic-cli/pull/1151) ([@jmhobbs](https://github.com/jmhobbs))
- Fix directory flags for trace command. [#1148](https://github.com/chromaui/chromatic-cli/pull/1148) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.25.2 (Thu Jan 30 2025)

#### 🐛 Bug Fix

- Add additional rspack builder entrypoint [#1147](https://github.com/chromaui/chromatic-cli/pull/1147) ([@jmhobbs](https://github.com/jmhobbs))
- Account for accessibility change counts in UI [#1145](https://github.com/chromaui/chromatic-cli/pull/1145) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 1

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.25.1 (Wed Jan 22 2025)

#### 🐛 Bug Fix

- Don't normalize package.json fields [#1143](https://github.com/chromaui/chromatic-cli/pull/1143) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.25.0 (Thu Jan 16 2025)

#### 🚀 Enhancement

- Log Turbosnap metrics to New Relic [#1141](https://github.com/chromaui/chromatic-cli/pull/1141) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Remove Turbosnap metrics logs [#1142](https://github.com/chromaui/chromatic-cli/pull/1142) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.24.0 (Tue Jan 14 2025)

#### 🚀 Enhancement

- Log Turbosnap metrics to New Relic [#1141](https://github.com/chromaui/chromatic-cli/pull/1141) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.23.0 (Mon Jan 13 2025)

#### 🚀 Enhancement

- Skip lock file parsing if it's larger than 10MB [#1140](https://github.com/chromaui/chromatic-cli/pull/1140) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.22.2 (Thu Jan 09 2025)

#### 🐛 Bug Fix

- Add rsbuild v0.1.7 support [#1138](https://github.com/chromaui/chromatic-cli/pull/1138) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.22.1 (Wed Jan 08 2025)

#### 🐛 Bug Fix

- Add `outputDir` to GitHub Action options [#1136](https://github.com/chromaui/chromatic-cli/pull/1136) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.22.0 (Fri Jan 03 2025)

#### 🚀 Enhancement

- Bail on preview file changes [#1133](https://github.com/chromaui/chromatic-cli/pull/1133) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.21.0 (Fri Jan 03 2025)

#### 🚀 Enhancement

- Set `storybookUrl` action output on rebuild early exit [#1134](https://github.com/chromaui/chromatic-cli/pull/1134) ([@jmhobbs](https://github.com/jmhobbs))
- Upload coverage reports to codecov [#1132](https://github.com/chromaui/chromatic-cli/pull/1132) ([@paulelliott](https://github.com/paulelliott))

#### Authors: 2

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))
- Paul Elliott ([@paulelliott](https://github.com/paulelliott))

---

# v11.20.2 (Wed Dec 11 2024)

#### 🐛 Bug Fix

- Errors in project metadata gathering causing build failures [#1131](https://github.com/chromaui/chromatic-cli/pull/1131) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 1

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.20.1 (Tue Dec 10 2024)

#### 🐛 Bug Fix

- Account for configs when checking `exitOnceUploaded` in action [#1130](https://github.com/chromaui/chromatic-cli/pull/1130) ([@codykaup](https://github.com/codykaup))
- Only publish `latest` action on push to main [#1129](https://github.com/chromaui/chromatic-cli/pull/1129) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.20.0 (Mon Dec 02 2024)

#### 🚀 Enhancement

- Send project metadata to the index [#1122](https://github.com/chromaui/chromatic-cli/pull/1122) ([@tmeasday](https://github.com/tmeasday))

#### Authors: 1

- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v11.19.0 (Mon Nov 25 2024)

#### 🚀 Enhancement

- :sparkles: Add properties to XML reporting based on status. [#1125](https://github.com/chromaui/chromatic-cli/pull/1125) ([@jwir3](https://github.com/jwir3))

#### Authors: 1

- Scott Johnson ([@jwir3](https://github.com/jwir3))

---

# v11.18.1 (Tue Nov 12 2024)

#### 🐛 Bug Fix

- Revert "Detect `context.projectMetadata.hasRouter` and send to the index" [#1121](https://github.com/chromaui/chromatic-cli/pull/1121) ([@tmeasday](https://github.com/tmeasday))

#### Authors: 1

- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v11.18.0 (Thu Nov 07 2024)

#### 🚀 Enhancement

- Detect `context.projectMetadata.hasRouter` and send to the index [#1112](https://github.com/chromaui/chromatic-cli/pull/1112) ([@tmeasday](https://github.com/tmeasday))

#### 🐛 Bug Fix

- :book: Add new issue template that references Chromatic support. [#1119](https://github.com/chromaui/chromatic-cli/pull/1119) ([@jwir3](https://github.com/jwir3))

#### Authors: 2

- Scott Johnson ([@jwir3](https://github.com/jwir3))
- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v11.17.0 (Thu Nov 07 2024)

#### 🚀 Enhancement

- :sparkles: Add support for JSON5 as a configuration file. [#1118](https://github.com/chromaui/chromatic-cli/pull/1118) ([@jwir3](https://github.com/jwir3))

#### Authors: 1

- Scott Johnson ([@jwir3](https://github.com/jwir3))

---

# v11.16.5 (Mon Nov 04 2024)

#### 🐛 Bug Fix

- Account for `rsbuild` stats JSON output and multiple locations [#1110](https://github.com/chromaui/chromatic-cli/pull/1110) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.16.4 (Mon Nov 04 2024)

#### 🐛 Bug Fix

- Ensure parent directory exists before writing log/diagnostics file [#1117](https://github.com/chromaui/chromatic-cli/pull/1117) ([@codykaup](https://github.com/codykaup))
- Fix `--diagnostics-file` parsing [#1116](https://github.com/chromaui/chromatic-cli/pull/1116) ([@codykaup](https://github.com/codykaup))
- Add steps for how to run builds against local CLI [#1113](https://github.com/chromaui/chromatic-cli/pull/1113) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.16.3 (Wed Oct 30 2024)

#### ⚠️ Pushed to `main`

- Revert "Add `ctx.projectMetadata.hasRouter`" ([@tmeasday](https://github.com/tmeasday))

#### Authors: 1

- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v11.16.2 (Wed Oct 30 2024)

#### ⚠️ Pushed to `main`

- Add `ctx.projectMetadata.hasRouter` ([@tmeasday](https://github.com/tmeasday))

#### Authors: 1

- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v11.16.1 (Fri Oct 25 2024)

#### 🐛 Bug Fix

- Handle ENOENT for bun as well as Node [#1108](https://github.com/chromaui/chromatic-cli/pull/1108) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 1

- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.16.0 (Fri Oct 25 2024)

#### 🚀 Enhancement

- Add support for `--build-command` for arbitrary build commands [#1109](https://github.com/chromaui/chromatic-cli/pull/1109) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.15.0 (Wed Oct 23 2024)

#### 🚀 Enhancement

- Add support for `logLevel` and `logPrefix` options, use local timestamp as default prefix [#1107](https://github.com/chromaui/chromatic-cli/pull/1107) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v11.14.0 (Mon Oct 21 2024)

#### 🚀 Enhancement

- Update task output to account for E2E [#1096](https://github.com/chromaui/chromatic-cli/pull/1096) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Switch to read-package-up from read-pkg-up [#1106](https://github.com/chromaui/chromatic-cli/pull/1106) ([@jmhobbs](https://github.com/jmhobbs))
- Only run `package-size` on pull request [#1105](https://github.com/chromaui/chromatic-cli/pull/1105) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.13.0 (Mon Oct 21 2024)

#### 🚀 Enhancement

- Add new check to test the CLI action in merge queue [#1098](https://github.com/chromaui/chromatic-cli/pull/1098) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Fix `.env` parsing [#1104](https://github.com/chromaui/chromatic-cli/pull/1104) ([@codykaup](https://github.com/codykaup))
- Better handling of undefined values in branches [#1101](https://github.com/chromaui/chromatic-cli/pull/1101) ([@jmhobbs](https://github.com/jmhobbs))
- Setup workflow for PR checks [#1102](https://github.com/chromaui/chromatic-cli/pull/1102) ([@codykaup](https://github.com/codykaup))
- Rename new action job name for merge queue UI [#1100](https://github.com/chromaui/chromatic-cli/pull/1100) ([@codykaup](https://github.com/codykaup))
- Add context to sentinel upload failures. [#1094](https://github.com/chromaui/chromatic-cli/pull/1094) ([@jmhobbs](https://github.com/jmhobbs) [@codykaup](https://github.com/codykaup))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.12.6 (Thu Oct 17 2024)

#### 🐛 Bug Fix

- Add nicer formatting to TS bail reasons. [#1095](https://github.com/chromaui/chromatic-cli/pull/1095) ([@jmhobbs](https://github.com/jmhobbs) [@codykaup](https://github.com/codykaup))
- Fix GITHUB_REF check on release [#1093](https://github.com/chromaui/chromatic-cli/pull/1093) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.12.5 (Wed Oct 09 2024)

#### 🐛 Bug Fix

- Manually update `package.json` and `CHANGELOG.md` v4 [#1092](https://github.com/chromaui/chromatic-cli/pull/1092) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.12.4 (Wed Oct 09 2024)

#### 🐛 Bug Fix

- Manually update `package.json` and `CHANGELOG.md` v3 [#1091](https://github.com/chromaui/chromatic-cli/pull/1091) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.12.3 (Wed Oct 09 2024)

#### 🐛 Bug Fix

- Manually update `package.json` and `CHANGELOG.md` v2 [#1090](https://github.com/chromaui/chromatic-cli/pull/1090) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.12.2 (Wed Oct 09 2024)

#### 🐛 Bug Fix

- Manually update `package.json` and `CHANGELOG.md` [#1089](https://github.com/chromaui/chromatic-cli/pull/1089) ([@codykaup](https://github.com/codykaup))

#### Authors: 1

- Cody Kaup ([@codykaup](https://github.com/codykaup))

---

# v11.12.1 (Wed Oct 09 2024)

#### 🐛 Bug Fix

- Move deployment to single script [#1088](https://github.com/chromaui/chromatic-cli/pull/1088) ([@codykaup](https://github.com/codykaup))
- Migrate linting and tests to GitHub Actions [#1085](https://github.com/chromaui/chromatic-cli/pull/1085) ([@codykaup](https://github.com/codykaup))
- Add Sentry Releases [#1084](https://github.com/chromaui/chromatic-cli/pull/1084) ([@jmhobbs](https://github.com/jmhobbs))
- Fix CLI version output [#1079](https://github.com/chromaui/chromatic-cli/pull/1079) ([@codykaup](https://github.com/codykaup))
- Account for `--exit-zero-on-changes=true` [#1083](https://github.com/chromaui/chromatic-cli/pull/1083) ([@codykaup](https://github.com/codykaup))
- Do not run Sentry in dev [#1082](https://github.com/chromaui/chromatic-cli/pull/1082) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.12.0 (Tue Oct 08 2024)

#### 🚀 Enhancement

- Show steps for initializing a new Git repo [#1081](https://github.com/chromaui/chromatic-cli/pull/1081) ([@codykaup](https://github.com/codykaup))
- Add basic sentry integration to cli [#1036](https://github.com/chromaui/chromatic-cli/pull/1036) ([@jmhobbs](https://github.com/jmhobbs))
- Enable `unicorn/prevent-abbreviations` ESLint rule [#1064](https://github.com/chromaui/chromatic-cli/pull/1064) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Add TypeScript checking to CI pipeline [#1078](https://github.com/chromaui/chromatic-cli/pull/1078) ([@codykaup](https://github.com/codykaup))
- Upgrade `subdir` deps [#1077](https://github.com/chromaui/chromatic-cli/pull/1077) ([@codykaup](https://github.com/codykaup))
- Ignore duplication in test files and ignore all __mocks__ [#1073](https://github.com/chromaui/chromatic-cli/pull/1073) ([@codykaup](https://github.com/codykaup))
- Bump the npm_and_yarn group across 2 directories with 5 updates [#1076](https://github.com/chromaui/chromatic-cli/pull/1076) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump terser from 5.31.0 to 5.34.1 in the npm_and_yarn group across 1 directory [#1075](https://github.com/chromaui/chromatic-cli/pull/1075) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump the npm_and_yarn group across 2 directories with 7 updates [#1074](https://github.com/chromaui/chromatic-cli/pull/1074) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Fix remaining TypeScript errors and unable `strict: true` [#1072](https://github.com/chromaui/chromatic-cli/pull/1072) ([@codykaup](https://github.com/codykaup))
- Add `Empathy` and `CLI` labels to issue templates [#1071](https://github.com/chromaui/chromatic-cli/pull/1071) ([@codykaup](https://github.com/codykaup))
- Add TypeScript config from internal repo and fix some errors [#1070](https://github.com/chromaui/chromatic-cli/pull/1070) ([@codykaup](https://github.com/codykaup))
- Annotate Sentry events [#1069](https://github.com/chromaui/chromatic-cli/pull/1069) ([@jmhobbs](https://github.com/jmhobbs))
- Filter ANSI escape codes for Sentry [#1068](https://github.com/chromaui/chromatic-cli/pull/1068) ([@jmhobbs](https://github.com/jmhobbs))
- Do not capture config/option exceptions [#1067](https://github.com/chromaui/chromatic-cli/pull/1067) ([@jmhobbs](https://github.com/jmhobbs))
- Enable `unicorn/filename-case` ESLint rule [#1062](https://github.com/chromaui/chromatic-cli/pull/1062) ([@codykaup](https://github.com/codykaup))
- Enable `eslint-plugin-jsdoc` ESLint rule [#1066](https://github.com/chromaui/chromatic-cli/pull/1066) ([@codykaup](https://github.com/codykaup))
- Enable `unicorn/prefer-module` ESLint rule [#10[61](https://github.com/chromaui/chromatic-cli/actions/runs/11220330320/job/31188257361#step:6:62)](https://github.com/chromaui/chromatic-cli/pull/1061) ([@codykaup](https://github.com/codykaup))

#### Authors: 3

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.11.0 (Mon Sep 30 2024)

#### 🚀 Enhancement

- Include `storybookUrl` and `webUrl` on skipped rebuild [#1060](https://github.com/chromaui/chromatic-cli/pull/1060) ([@codykaup](https://github.com/codykaup))
- Enable `@typescript-eslint/no-floating-promises` ESLint rule [#1065](https://github.com/chromaui/chromatic-cli/pull/1065) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Enable `unicorn/no-null` ESLint rule [#1057](https://github.com/chromaui/chromatic-cli/pull/1057) ([@codykaup](https://github.com/codykaup))
- Enable `unicorn/no-array-reduce` ESLint rule [#1056](https://github.com/chromaui/chromatic-cli/pull/1056) ([@codykaup](https://github.com/codykaup))
- Track package size over time. [#1059](https://github.com/chromaui/chromatic-cli/pull/1059) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.10.4 (Tue Sep 24 2024)

#### 🐛 Bug Fix

- Revert "Use --stats-json flag for SB 8.0.0+" [#1058](https://github.com/chromaui/chromatic-cli/pull/1058) ([@jmhobbs](https://github.com/jmhobbs))
- Enable `unicorn/prefer-spread` ESLint rule [#1052](https://github.com/chromaui/chromatic-cli/pull/1052) ([@codykaup](https://github.com/codykaup))
- Enable `unicorn/better-regex` ESLint rule [#1055](https://github.com/chromaui/chromatic-cli/pull/1055) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.10.3 (Mon Sep 23 2024)

#### 🐛 Bug Fix

- Use --stats-json flag for SB 8.0.0+ [#1049](https://github.com/chromaui/chromatic-cli/pull/1049) ([@jmhobbs](https://github.com/jmhobbs))
- Enable `unicorn/no-array-callback-reference` ESLint rule [#1051](https://github.com/chromaui/chromatic-cli/pull/1051) ([@codykaup](https://github.com/codykaup))
- Enable `unicorn/prefer-string-raw` ESLint rule [#1050](https://github.com/chromaui/chromatic-cli/pull/1050) ([@codykaup](https://github.com/codykaup))
- Enable `unicorn/no-anonymous-default-export` ESLint rule [#1047](https://github.com/chromaui/chromatic-cli/pull/1047) ([@codykaup](https://github.com/codykaup))
- Enable`unicorn/no-array-for-each` ESLint rule [#1048](https://github.com/chromaui/chromatic-cli/pull/1048) ([@codykaup](https://github.com/codykaup))
- GitHub action to add package size comment to PR [#1040](https://github.com/chromaui/chromatic-cli/pull/1040) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.10.2 (Fri Sep 13 2024)

#### 🐛 Bug Fix

- Revert "Use --stats-json flag for SB 8.0.0+" [#1046](https://github.com/chromaui/chromatic-cli/pull/1046) ([@maxcorbin](https://github.com/maxcorbin))
- Fix flaky verify timeout test [#1044](https://github.com/chromaui/chromatic-cli/pull/1044) ([@codykaup](https://github.com/codykaup))
- Fix flaky missing dependency test [#1043](https://github.com/chromaui/chromatic-cli/pull/1043) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Maxie ([@maxcorbin](https://github.com/maxcorbin))

---

# v11.10.1 (Thu Sep 12 2024)

#### 🐛 Bug Fix

- Use --stats-json flag for SB 8.0.0+ [#1035](https://github.com/chromaui/chromatic-cli/pull/1035) ([@jmhobbs](https://github.com/jmhobbs))
- Add basic `unicorn` setup to ESLint config [#1041](https://github.com/chromaui/chromatic-cli/pull/1041) ([@codykaup](https://github.com/codykaup))
- Update actions/upload-artifact to v4 [#1042](https://github.com/chromaui/chromatic-cli/pull/1042) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.10.0 (Thu Sep 12 2024)

#### 🚀 Enhancement

- Support storybook-rsbuild [#1032](https://github.com/chromaui/chromatic-cli/pull/1032) ([@joshwooding](https://github.com/joshwooding) [@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Remove pre-commit hook [#1039](https://github.com/chromaui/chromatic-cli/pull/1039) ([@codykaup](https://github.com/codykaup))
- Add initial ESLint config based on internal repo [#1037](https://github.com/chromaui/chromatic-cli/pull/1037) ([@codykaup](https://github.com/codykaup))
- Remove Chromatic staging CI step [#1038](https://github.com/chromaui/chromatic-cli/pull/1038) ([@codykaup](https://github.com/codykaup))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- Josh Wooding ([@joshwooding](https://github.com/joshwooding))

---

# v11.9.0 (Wed Sep 11 2024)

#### 🚀 Enhancement

- Fix initial TypeScript errors [#1033](https://github.com/chromaui/chromatic-cli/pull/1033) ([@codykaup](https://github.com/codykaup))

#### 🐛 Bug Fix

- Use the `--flag=value` format for Storybook build options [#1034](https://github.com/chromaui/chromatic-cli/pull/1034) ([@jmhobbs](https://github.com/jmhobbs))

#### Authors: 2

- Cody Kaup ([@codykaup](https://github.com/codykaup))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.8.0 (Tue Sep 10 2024)

#### 🚀 Enhancement

- Don't upload files from `.chromatic` directory [#1028](https://github.com/chromaui/chromatic-cli/pull/1028) ([@jmhobbs](https://github.com/jmhobbs) [@ghengeveld](https://github.com/ghengeveld))

#### Authors: 2

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- John Hobbs ([@jmhobbs](https://github.com/jmhobbs))

---

# v11.7.1 (Wed Aug 14 2024)

#### 🐛 Bug Fix

- Add  key to configuration to fix #1022 [#1023](https://github.com/chromaui/chromatic-cli/pull/1023) ([@winkerVSbecks](https://github.com/winkerVSbecks))

#### Authors: 1

- Varun Vachhar ([@winkerVSbecks](https://github.com/winkerVSbecks))

---

# v11.7.0 (Wed Jul 31 2024)

#### 🚀 Enhancement

- test setting outOfSync to false [#1018](https://github.com/chromaui/chromatic-cli/pull/1018) ([@ethriel3695](https://github.com/ethriel3695))

#### Authors: 1

- Reuben Ellis ([@ethriel3695](https://github.com/ethriel3695))

---

# v11.6.0 (Wed Jul 31 2024)

#### 🚀 Enhancement

- Added logic to account for parentheses at the beginning [#1016](https://github.com/chromaui/chromatic-cli/pull/1016) ([@ethriel3695](https://github.com/ethriel3695))

#### Authors: 1

- Reuben Ellis ([@ethriel3695](https://github.com/ethriel3695))

---

# v11.5.6 (Fri Jul 19 2024)

#### 🐛 Bug Fix

- Support non-local ancestor builds with `uncommittedHash` [#1015](https://github.com/chromaui/chromatic-cli/pull/1015) ([@skitterm](https://github.com/skitterm) [@tmeasday](https://github.com/tmeasday))

#### Authors: 2

- Steven Kitterman ([@skitterm](https://github.com/skitterm))
- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v11.5.5 (Mon Jul 08 2024)

#### 🐛 Bug Fix

- Add missing skipUpdateCheck option to config schema [#1011](https://github.com/chromaui/chromatic-cli/pull/1011) ([@ryan-case-ml](https://github.com/ryan-case-ml))

#### Authors: 1

- Ryan Case ([@ryan-case-ml](https://github.com/ryan-case-ml))

---

# v11.5.4 (Wed Jun 12 2024)

#### 🐛 Bug Fix

- Ensure GitHub Action runs in specified version of node [#1006](https://github.com/chromaui/chromatic-cli/pull/1006) ([@tevanoff](https://github.com/tevanoff))
- Recommended files and ignored paths for yarn 4 [#1005](https://github.com/chromaui/chromatic-cli/pull/1005) ([@tevanoff](https://github.com/tevanoff))

#### Authors: 1

- Todd Evanoff ([@tevanoff](https://github.com/tevanoff))

---

# v11.5.3 (Thu Jun 06 2024)

#### 🐛 Bug Fix

- Clean package.json before compiling into source [#1003](https://github.com/chromaui/chromatic-cli/pull/1003) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v11.5.2 (Thu Jun 06 2024)

#### 🐛 Bug Fix

- Chore: Update the RegEx filter to pull out empty strings [#1004](https://github.com/chromaui/chromatic-cli/pull/1004) ([@ethriel3695](https://github.com/ethriel3695))

#### Authors: 1

- Reuben Ellis ([@ethriel3695](https://github.com/ethriel3695))

---

# v11.5.1 (Mon Jun 03 2024)

#### 🐛 Bug Fix

- Add fallback type for Storybook 6 builder syntax [#1001](https://github.com/chromaui/chromatic-cli/pull/1001) ([@ethriel3695](https://github.com/ethriel3695) [@ghengeveld](https://github.com/ghengeveld))
- Only replace *local* builds with uncommitted changes [#994](https://github.com/chromaui/chromatic-cli/pull/994) ([@ghengeveld](https://github.com/ghengeveld))
- Clean package.json before publishing [#999](https://github.com/chromaui/chromatic-cli/pull/999) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 2

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Reuben Ellis ([@ethriel3695](https://github.com/ethriel3695))

---

# v11.5.0 (Fri May 31 2024)

#### 🚀 Enhancement

- Upgrade Storybook to 8.1 [#989](https://github.com/chromaui/chromatic-cli/pull/989) ([@ethriel3695](https://github.com/ethriel3695))

#### 🐛 Bug Fix

- Pass `SLACK_WEBHOOK_URL` to release script [#992](https://github.com/chromaui/chromatic-cli/pull/992) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 2

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Reuben Ellis ([@ethriel3695](https://github.com/ethriel3695))

---

# v11.4.1 (Mon May 27 2024)

#### 🐛 Bug Fix

- Pass `CI=1` environment variable to Storybook build command to disable prompts [#991](https://github.com/chromaui/chromatic-cli/pull/991) ([@ghengeveld](https://github.com/ghengeveld))
- Setup Slack plugin for auto to notify on new CLI releases [#990](https://github.com/chromaui/chromatic-cli/pull/990) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v11.4.0 (Tue May 21 2024)

#### 🚀 Enhancement

- Use replacement build for baseline build with uncommitted changes [#988](https://github.com/chromaui/chromatic-cli/pull/988) ([@ghengeveld](https://github.com/ghengeveld))

#### 🐛 Bug Fix

- Remove console log [#979](https://github.com/chromaui/chromatic-cli/pull/979) ([@tevanoff](https://github.com/tevanoff))

#### Authors: 2

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Todd Evanoff ([@tevanoff](https://github.com/tevanoff))

---

# v11.3.5 (Wed May 15 2024)

#### 🐛 Bug Fix

- Use double quotes around command arguments [#985](https://github.com/chromaui/chromatic-cli/pull/985) ([@tevanoff](https://github.com/tevanoff))

#### Authors: 1

- Todd Evanoff ([@tevanoff](https://github.com/tevanoff))

---

# v11.3.4 (Wed May 15 2024)

#### 🐛 Bug Fix

- Fix dependency tracing when running from a subdirectory [#982](https://github.com/chromaui/chromatic-cli/pull/982) ([@tevanoff](https://github.com/tevanoff))

#### Authors: 1

- Todd Evanoff ([@tevanoff](https://github.com/tevanoff))

---

# v11.3.3 (Wed May 15 2024)

#### 🐛 Bug Fix

- Fix type declaration for `isChromatic` import [#986](https://github.com/chromaui/chromatic-cli/pull/986) ([@quantizor](https://github.com/quantizor) [@ethriel3695](https://github.com/ethriel3695))
- Specify the ts import resolver in the eslint config [#965](https://github.com/chromaui/chromatic-cli/pull/965) ([@paulelliott](https://github.com/paulelliott) [@thafryer](https://github.com/thafryer))

#### Authors: 4

- Evan Jacobs ([@quantizor](https://github.com/quantizor))
- Jarel Fryer ([@thafryer](https://github.com/thafryer))
- Paul Elliott ([@paulelliott](https://github.com/paulelliott))
- Reuben Ellis ([@ethriel3695](https://github.com/ethriel3695))

---

# v11.3.2 (Wed May 08 2024)

#### 🐛 Bug Fix

- Use current working directory as default value for `storybookBaseDir` [#976](https://github.com/chromaui/chromatic-cli/pull/976) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v11.3.1 (Tue May 07 2024)

#### 🐛 Bug Fix

- Properly check `storybookBaseDir` against repository root rather than CWD [#974](https://github.com/chromaui/chromatic-cli/pull/974) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v11.3.0 (Fri Mar 29 2024)

#### 🚀 Enhancement

- Throw user-friendly error when config file fails to parse as JSON [#961](https://github.com/chromaui/chromatic-cli/pull/961) ([@ghengeveld](https://github.com/ghengeveld))

#### 🐛 Bug Fix

- Suppress issues caused by missing Git remote [#962](https://github.com/chromaui/chromatic-cli/pull/962) ([@ghengeveld](https://github.com/ghengeveld))
- Trim `v` prefix from shipIt's version to avoid double prefixing tags [#960](https://github.com/chromaui/chromatic-cli/pull/960) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v11.2.0 (Wed Mar 20 2024)

#### 🚀 Enhancement

- Allow passing both `buildScriptName` and `storybookBuildDir` [#934](https://github.com/chromaui/chromatic-cli/pull/934) (WOU@kmd.dk [@woutervanvliet](https://github.com/woutervanvliet) [@ghengeveld](https://github.com/ghengeveld))

#### Authors: 3

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Wouter van Vliet ([@woutervanvliet](https://github.com/woutervanvliet))
- Wouter van Vliet (WOU) (WOU@kmd.dk)

---

# v11.1.1 (Wed Mar 20 2024)

#### 🐛 Bug Fix

- Properly handle GitHub Action inputs that can have multiple values [#951](https://github.com/chromaui/chromatic-cli/pull/951) ([@tevanoff](https://github.com/tevanoff))
- Fix GitHub Action release script using data from Auto shipIt hook rather than from Git [#956](https://github.com/chromaui/chromatic-cli/pull/956) ([@ghengeveld](https://github.com/ghengeveld))
- Bump ip from 2.0.0 to 2.0.1 [#925](https://github.com/chromaui/chromatic-cli/pull/925) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@ghengeveld](https://github.com/ghengeveld))
- Bump vite from 4.4.9 to 4.5.2 [#895](https://github.com/chromaui/chromatic-cli/pull/895) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@ghengeveld](https://github.com/ghengeveld))
- Bump ip from 1.1.5 to 1.1.9 in /subdir [#926](https://github.com/chromaui/chromatic-cli/pull/926) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@ghengeveld](https://github.com/ghengeveld))
- Bump semver from 5.7.1 to 5.7.2 in /subdir [#786](https://github.com/chromaui/chromatic-cli/pull/786) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@thafryer](https://github.com/thafryer) [@ghengeveld](https://github.com/ghengeveld))

#### Authors: 4

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Jarel Fryer ([@thafryer](https://github.com/thafryer))
- Todd Evanoff ([@tevanoff](https://github.com/tevanoff))

---

# v11.1.0 (Tue Mar 19 2024)

#### 🚀 Enhancement

- Add `skipUpdateCheck` option [#928](https://github.com/chromaui/chromatic-cli/pull/928) ([@work933k](https://github.com/work933k) [@ghengeveld](https://github.com/ghengeveld))

#### 🐛 Bug Fix

- Report code coverage to Codacy [#950](https://github.com/chromaui/chromatic-cli/pull/950) ([@paulelliott](https://github.com/paulelliott))
- Fixes for various issues reported by Codacy [#947](https://github.com/chromaui/chromatic-cli/pull/947) ([@ghengeveld](https://github.com/ghengeveld))
- Restrict permissions in GitHub Action workflows [#946](https://github.com/chromaui/chromatic-cli/pull/946) ([@ghengeveld](https://github.com/ghengeveld))
- Tell SB8 users to pass `--stats-json` rather than `--webpack-stats-json` [#948](https://github.com/chromaui/chromatic-cli/pull/948) ([@tmeasday](https://github.com/tmeasday))

#### Authors: 4

- [@work933k](https://github.com/work933k)
- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Paul Elliott ([@paulelliott](https://github.com/paulelliott))
- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v11.0.8 (Mon Mar 11 2024)

#### 🐛 Bug Fix

- Fix e2e peer dep versions [#943](https://github.com/chromaui/chromatic-cli/pull/943) ([@tevanoff](https://github.com/tevanoff))

#### Authors: 1

- Todd Evanoff ([@tevanoff](https://github.com/tevanoff))

---

# v11.0.7 (Fri Mar 08 2024)

#### 🐛 Bug Fix

- Prevent non-string or null message in timestamp logging from causing exit code 254 during build. [#931](https://github.com/chromaui/chromatic-cli/pull/931) ([@BenjaminEllisSo](https://github.com/BenjaminEllisSo))

#### Authors: 1

- [@BenjaminEllisSo](https://github.com/BenjaminEllisSo)

---

# v11.0.6 (Thu Mar 07 2024)

#### 🐛 Bug Fix

- Expose E2E build errors [#940](https://github.com/chromaui/chromatic-cli/pull/940) ([@tevanoff](https://github.com/tevanoff))

#### Authors: 1

- Todd Evanoff ([@tevanoff](https://github.com/tevanoff))

---

# v11.0.5 (Thu Mar 07 2024)

#### 🐛 Bug Fix

- escape special characters in onlyStoryFiles filenames [#942](https://github.com/chromaui/chromatic-cli/pull/942) ([@JonathanKolnik](https://github.com/JonathanKolnik))

#### Authors: 1

- Jono Kolnik ([@JonathanKolnik](https://github.com/JonathanKolnik))

---

# v11.0.4 (Wed Mar 06 2024)

#### 🐛 Bug Fix

- Do not prompt to install chromatic script during E2E builds [#941](https://github.com/chromaui/chromatic-cli/pull/941) ([@tevanoff](https://github.com/tevanoff))

#### Authors: 1

- Todd Evanoff ([@tevanoff](https://github.com/tevanoff))

---

# v11.0.3 (Wed Mar 06 2024)

#### 🐛 Bug Fix

- Display full error message when storybookBaseDir is invalid [#932](https://github.com/chromaui/chromatic-cli/pull/932) ([@andrewortwein](https://github.com/andrewortwein))

#### Authors: 1

- Andrew Ortwein ([@andrewortwein](https://github.com/andrewortwein))

---

# v11.0.2 (Tue Mar 05 2024)

#### 🐛 Bug Fix

- Fix support for boolean value to `junitReport` option [#937](https://github.com/chromaui/chromatic-cli/pull/937) ([@thafryer](https://github.com/thafryer))

#### Authors: 1

- Jarel Fryer ([@thafryer](https://github.com/thafryer))

---

# v11.0.1 (Tue Mar 05 2024)

#### 🐛 Bug Fix

- Allow commit hash to not be known when finding merge queue PR number [#929](https://github.com/chromaui/chromatic-cli/pull/929) ([@adrianbruntonsagecom](https://github.com/adrianbruntonsagecom))

#### Authors: 1

- Adrian Brunton ([@adrianbruntonsagecom](https://github.com/adrianbruntonsagecom))

---

# v11.0.0 (Thu Feb 22 2024)

#### 💥 Breaking Change

- Add new invalid sb base dir error message and validator function [#921](https://github.com/chromaui/chromatic-cli/pull/921) ([@andrewortwein](https://github.com/andrewortwein) [@ethriel3695](https://github.com/ethriel3695))

#### Authors: 2

- Andrew Ortwein ([@andrewortwein](https://github.com/andrewortwein))
- Reuben Ellis ([@ethriel3695](https://github.com/ethriel3695))

---

# v10.9.6 (Fri Feb 16 2024)

#### 🐛 Bug Fix

- Avoid build verify timeout when waiting for upgrade builds [#922](https://github.com/chromaui/chromatic-cli/pull/922) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v10.9.5 (Wed Feb 14 2024)

#### 🐛 Bug Fix

- Fix Storybook published messaging [#920](https://github.com/chromaui/chromatic-cli/pull/920) ([@tevanoff](https://github.com/tevanoff))

#### Authors: 1

- Todd Evanoff ([@tevanoff](https://github.com/tevanoff))

---

# v10.9.4 (Mon Feb 12 2024)

#### 🐛 Bug Fix

- Allow `traceChanged` in Chromatic config spec [#916](https://github.com/chromaui/chromatic-cli/pull/916) ([@tevanoff](https://github.com/tevanoff))

#### Authors: 1

- Todd Evanoff ([@tevanoff](https://github.com/tevanoff))

---

# v10.9.3 (Fri Feb 09 2024)

#### 🐛 Bug Fix

- clean up debug log as it's too much noise [#919](https://github.com/chromaui/chromatic-cli/pull/919) ([@ethriel3695](https://github.com/ethriel3695))

#### Authors: 1

- Reuben Ellis ([@ethriel3695](https://github.com/ethriel3695))

---

# v10.9.2 (Thu Feb 08 2024)

#### 🐛 Bug Fix

- Directly execute build-archive-storybook if we can't resolve it [#917](https://github.com/chromaui/chromatic-cli/pull/917) ([@tmeasday](https://github.com/tmeasday))

#### Authors: 1

- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v10.9.1 (Thu Feb 08 2024)

#### 🐛 Bug Fix

- Add missing `fileHashing` option to GitHub Action [#918](https://github.com/chromaui/chromatic-cli/pull/918) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v10.9.0 (Wed Feb 07 2024)

#### 🚀 Enhancement

- Be smarter about comparing lock files [#912](https://github.com/chromaui/chromatic-cli/pull/912) ([@ghengeveld](https://github.com/ghengeveld) [@tmeasday](https://github.com/tmeasday))

#### Authors: 2

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v10.8.0 (Tue Feb 06 2024)

#### 🚀 Enhancement

- Expose `repositoryRootDir`, `configFile` and fix `diagnosticsFile` [#913](https://github.com/chromaui/chromatic-cli/pull/913) ([@ghengeveld](https://github.com/ghengeveld))
- Support `env`, `sessionId` and `log` options via Node API [#897](https://github.com/chromaui/chromatic-cli/pull/897) ([@work933k](https://github.com/work933k))
- Add timestamps to debug and file logging [#907](https://github.com/chromaui/chromatic-cli/pull/907) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 2

- [@work933k](https://github.com/work933k)
- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v10.7.1 (Fri Feb 02 2024)

#### 🐛 Bug Fix

- Add Fallback getGitInfo if we cannot find the origin URL [#910](https://github.com/chromaui/chromatic-cli/pull/910) ([@thafryer](https://github.com/thafryer))

#### Authors: 1

- Jarel Fryer ([@thafryer](https://github.com/thafryer))

---

# v10.7.0 (Fri Feb 02 2024)

#### 🚀 Enhancement

- Rename E2E peer dependencies [#909](https://github.com/chromaui/chromatic-cli/pull/909) ([@tevanoff](https://github.com/tevanoff))

#### Authors: 1

- Todd Evanoff ([@tevanoff](https://github.com/tevanoff))

---

# v10.6.1 (Fri Jan 26 2024)

#### 🐛 Bug Fix

- Remove after-release script [#906](https://github.com/chromaui/chromatic-cli/pull/906) ([@skitterm](https://github.com/skitterm))

#### Authors: 1

- Steven Kitterman ([@skitterm](https://github.com/skitterm))

---

# v10.6.0 (Fri Jan 26 2024)

#### 🚀 Enhancement

- CLI should throw error when using TurboSnap but missing a stats file. [#899](https://github.com/chromaui/chromatic-cli/pull/899) ([@thafryer](https://github.com/thafryer))

#### Authors: 1

- Jarel Fryer ([@thafryer](https://github.com/thafryer))

---

# v10.5.2 (Thu Jan 25 2024)

#### 🐛 Bug Fix

- Remove latest from the chromatic package in Init script [#902](https://github.com/chromaui/chromatic-cli/pull/902) ([@thafryer](https://github.com/thafryer))

#### Authors: 1

- Jarel Fryer ([@thafryer](https://github.com/thafryer))

---

# v10.5.1 (Thu Jan 25 2024)

#### 🐛 Bug Fix

- Add "package.json" to exports map [#900](https://github.com/chromaui/chromatic-cli/pull/900) ([@yannbf](https://github.com/yannbf))
- Improve logging around upload errors [#894](https://github.com/chromaui/chromatic-cli/pull/894) ([@ghengeveld](https://github.com/ghengeveld))
- Don't skip uploading of empty files, it works now [#901](https://github.com/chromaui/chromatic-cli/pull/901) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 2

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Yann Braga ([@yannbf](https://github.com/yannbf))

---

# v10.5.0 (Wed Jan 24 2024)

#### 🚀 Enhancement

- Add `--playwright` & `--cypress` flags [#882](https://github.com/chromaui/chromatic-cli/pull/882) ([@tmeasday](https://github.com/tmeasday))

#### Authors: 1

- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v10.4.0 (Tue Jan 23 2024)

#### 🚀 Enhancement

- Add new Init command for Project Setup [#880](https://github.com/chromaui/chromatic-cli/pull/880) ([@thafryer](https://github.com/thafryer))

#### Authors: 1

- Jarel Fryer ([@thafryer](https://github.com/thafryer))

---

# v10.3.1 (Wed Jan 17 2024)

#### 🐛 Bug Fix

- Fix potential zip upload error when deduping files on a very large Storybook [#892](https://github.com/chromaui/chromatic-cli/pull/892) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v10.3.0 (Tue Jan 16 2024)

#### 🚀 Enhancement

- Add missing `skip` option to configuration schema [#890](https://github.com/chromaui/chromatic-cli/pull/890) ([@ghengeveld](https://github.com/ghengeveld))
- Detect merge queue branch and retrieve real branch name from pull request [#884](https://github.com/chromaui/chromatic-cli/pull/884) ([@JonathanKolnik](https://github.com/JonathanKolnik) [@ghengeveld](https://github.com/ghengeveld))
- Deduplicate files to be uploaded using file hashing [#875](https://github.com/chromaui/chromatic-cli/pull/875) ([@ghengeveld](https://github.com/ghengeveld))
- Replace upload mechanism to use a batched mutation with a new API [#888](https://github.com/chromaui/chromatic-cli/pull/888) ([@ghengeveld](https://github.com/ghengeveld))

#### 🐛 Bug Fix

- Retrieve `sentinelUrls` from `uploadBuild` and wait for all of them before finishing upload task [#878](https://github.com/chromaui/chromatic-cli/pull/878) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 2

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Jono Kolnik ([@JonathanKolnik](https://github.com/JonathanKolnik))

---

# v10.2.2 (Fri Jan 12 2024)

#### 🐛 Bug Fix

- Add configFile option to GitHub Action [#885](https://github.com/chromaui/chromatic-cli/pull/885) ([@wisestuart](https://github.com/wisestuart))

#### Authors: 1

- Stuart Hammar ([@wisestuart](https://github.com/wisestuart))

---

# v10.2.1 (Wed Jan 10 2024)

#### 🐛 Bug Fix

- Revert "Replace `getUploadUrls` with `uploadBuild` mutation" [#883](https://github.com/chromaui/chromatic-cli/pull/883) ([@JonathanKolnik](https://github.com/JonathanKolnik))
- Run publish-action script as afterShipIt hook [#877](https://github.com/chromaui/chromatic-cli/pull/877) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 2

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Jono Kolnik ([@JonathanKolnik](https://github.com/JonathanKolnik))

---

# v10.2.0 (Thu Dec 21 2023)

#### 🚀 Enhancement

- Replace `getUploadUrls` with `uploadBuild` mutation [#876](https://github.com/chromaui/chromatic-cli/pull/876) ([@ghengeveld](https://github.com/ghengeveld))
- Implement file hashing for to-be-uploaded files [#870](https://github.com/chromaui/chromatic-cli/pull/870) ([@ghengeveld](https://github.com/ghengeveld))

#### 🐛 Bug Fix

- Allow overriding `NODE_ENV` with `STORYBOOK_NODE_ENV` [#879](https://github.com/chromaui/chromatic-cli/pull/879) ([@tmeasday](https://github.com/tmeasday))
- Use code splitting in tsup CJS output [#873](https://github.com/chromaui/chromatic-cli/pull/873) ([@tmeasday](https://github.com/tmeasday))

#### Authors: 2

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v10.1.0 (Thu Dec 07 2023)

#### 🚀 Enhancement

- Increase number of commits checked for squash merge [#866](https://github.com/chromaui/chromatic-cli/pull/866) ([@tmeasday](https://github.com/tmeasday) [@tevanoff](https://github.com/tevanoff))

#### Authors: 2

- Todd Evanoff ([@tevanoff](https://github.com/tevanoff))
- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v10.0.0 (Fri Dec 01 2023)

#### 💥 Breaking Change

- Force `NODE_ENV=production` for Storybook builds through the CLI [#865](https://github.com/chromaui/chromatic-cli/pull/865) ([@tmeasday](https://github.com/tmeasday))

#### 🐛 Bug Fix

- Support pinning GitHub Action to major or patch version [#863](https://github.com/chromaui/chromatic-cli/pull/863) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 2

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Tom Coleman ([@tmeasday](https://github.com/tmeasday))

---

# v9.1.0 (Fri Nov 17 2023)

#### 🚀 Enhancement

- Don't write `chromatic.log` by default, allow configuring log files [#855](https://github.com/chromaui/chromatic-cli/pull/855) ([@ghengeveld](https://github.com/ghengeveld))

#### 🐛 Bug Fix

- Redact `userToken` in diagnostics and fatal error output [#859](https://github.com/chromaui/chromatic-cli/pull/859) ([@ghengeveld](https://github.com/ghengeveld))
- Bump zod from 3.22.2 to 3.22.3 [#830](https://github.com/chromaui/chromatic-cli/pull/830) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@thafryer](https://github.com/thafryer))
- Bump word-wrap from 1.2.3 to 1.2.5 [#804](https://github.com/chromaui/chromatic-cli/pull/804) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@thafryer](https://github.com/thafryer))
- Bump get-func-name from 2.0.0 to 2.0.2 [#824](https://github.com/chromaui/chromatic-cli/pull/824) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@thafryer](https://github.com/thafryer))
- Bump @babel/traverse from 7.16.3 to 7.23.2 in /subdir [#838](https://github.com/chromaui/chromatic-cli/pull/838) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@thafryer](https://github.com/thafryer))
- Fix changelog for 9.0.0 and update auto config to prevent issue in the future [#854](https://github.com/chromaui/chromatic-cli/pull/854) ([@ghengeveld](https://github.com/ghengeveld))

#### ⚠️ Pushed to `main`

- Drop next-release label ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 3

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Jarel Fryer ([@thafryer](https://github.com/thafryer))

---

# v9.0.0 (Fri Nov 10 2023)

#### 🚀 Enhancement

- Support `projectId` + `userToken` as alternative to `projectToken` for auth [#852](https://github.com/chromaui/chromatic-cli/pull/852) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v8.0.0 (Thu Nov 09 2023)

#### 💥 Breaking Change

- Drop official support for Node 14/16 [#839](https://github.com/chromaui/chromatic-cli/pull/839) ([@ghengeveld](https://github.com/ghengeveld))

#### 🚀 Enhancement

- Merge Group (Queues) GitHub Action Event Support [#825](https://github.com/chromaui/chromatic-cli/pull/825) ([@mhemmings](https://github.com/mhemmings) [@thafryer](https://github.com/thafryer))

#### 🐛 Bug Fix

- Bump browserify-sign from 4.2.1 to 4.2.2 [#848](https://github.com/chromaui/chromatic-cli/pull/848) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump semver from 7.3.5 to 7.5.2 [#778](https://github.com/chromaui/chromatic-cli/pull/778) ([@dependabot[bot]](https://github.com/dependabot[bot]))
- Bump browserify-sign from 4.2.1 to 4.2.2 in /subdir [#849](https://github.com/chromaui/chromatic-cli/pull/849) ([@dependabot[bot]](https://github.com/dependabot[bot]) [@thafryer](https://github.com/thafryer))
- Configure auto with `prerelease` setting and update readme [#847](https://github.com/chromaui/chromatic-cli/pull/847) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 4

- [@dependabot[bot]](https://github.com/dependabot[bot])
- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Jarel Fryer ([@thafryer](https://github.com/thafryer))
- Mark Hemmings ([@mhemmings](https://github.com/mhemmings))

---

# v7.6.0 (Tue Oct 31 2023)

#### 🚀 Enhancement

- Merge Group (Queues) GitHub Action Event Support [#825](https://github.com/chromaui/chromatic-cli/pull/825) ([@mhemmings](https://github.com/mhemmings) [@thafryer](https://github.com/thafryer))

#### 🐛 Bug Fix

- Configure auto with `prerelease` setting and update readme [#847](https://github.com/chromaui/chromatic-cli/pull/847) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 3

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))
- Jarel Fryer ([@thafryer](https://github.com/thafryer))
- Mark Hemmings ([@mhemmings](https://github.com/mhemmings))

---

# v7.5.4 (Thu Oct 26 2023)

#### 🐛 Bug Fix

- Configure auto with `prerelease` setting and update readme [#847](https://github.com/chromaui/chromatic-cli/pull/847) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v7.5.3 (Thu Oct 26 2023)

#### 🐛 Bug Fix

- Fix config for Auto and add `next-release` tag to trigger a `next` release [#846](https://github.com/chromaui/chromatic-cli/pull/846) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v7.5.2 (Thu Oct 26 2023)

#### 🐛 Bug Fix

- Fix `ENOENT` when uploading stats file with `--upload-metadata` [#843](https://github.com/chromaui/chromatic-cli/pull/843) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v7.5.1 (Thu Oct 26 2023)

#### 🐛 Bug Fix

- Fix use of `LoggingRenderer` after bad merge [#845](https://github.com/chromaui/chromatic-cli/pull/845) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v7.5.0 (Tue Oct 24 2023)

#### 🚀 Enhancement

- Write to log file and add `--upload-metadata` to publish metadata files [#836](https://github.com/chromaui/chromatic-cli/pull/836) ([@ghengeveld](https://github.com/ghengeveld))

#### 🐛 Bug Fix

- Add workflow to require certain PR labels before merging [#841](https://github.com/chromaui/chromatic-cli/pull/841) ([@ghengeveld](https://github.com/ghengeveld))
- Fix reading `diagnostics` from undefined [#840](https://github.com/chromaui/chromatic-cli/pull/840) ([@ghengeveld](https://github.com/ghengeveld))
- Only release 'latest' GitHub Action from `main` branch [#837](https://github.com/chromaui/chromatic-cli/pull/837) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v7.4.0 (Fri Oct 13 2023)

#### 🚀 Enhancement

- Support untraced flag in dependency tracing fallback scenario (for pnpm) [#835](https://github.com/chromaui/chromatic-cli/pull/835) ([@ghengeveld](https://github.com/ghengeveld))

#### 🐛 Bug Fix

- Improvements to auto release workflow [#832](https://github.com/chromaui/chromatic-cli/pull/832) ([@chromatic-support](https://github.com/chromatic-support) [@ghengeveld](https://github.com/ghengeveld))

#### Authors: 2

- [@chromatic-support](https://github.com/chromatic-support)
- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v7.3.0 (Tue Oct 10 2023)

#### 🚀 Enhancement

- Pass runtime metadata in `announceBuild` [#826](https://github.com/chromaui/chromatic-cli/pull/826) ([@ghengeveld](https://github.com/ghengeveld))

#### 🐛 Bug Fix

- Gracefully handle gpg signature info in `git log` output [#833](https://github.com/chromaui/chromatic-cli/pull/833) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v7.2.3 (Fri Oct 06 2023)

#### 🐛 Bug Fix

- Fix dependency tracing for monorepos with no `package.json` at the repository root [#827](https://github.com/chromaui/chromatic-cli/pull/827) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v7.2.2 (Wed Oct 04 2023)

#### ⚠️ Pushed to `main`

- Clean up auto-generated changelog ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# v7.2.1 (Wed Oct 04 2023)

#### 🐛 Bug Fix

- Add `experimental_abortSignal` to Node API to allow canceling builds [#822](https://github.com/chromaui/chromatic-cli/pull/822) ([@ghengeveld](https://github.com/ghengeveld))
- Migrate from Jest to Vitest, update ESLint config and upgrade Execa [#821](https://github.com/chromaui/chromatic-cli/pull/821) ([@ghengeveld](https://github.com/ghengeveld))
- Replace release script with auto shipit [#828](https://github.com/chromaui/chromatic-cli/pull/828) ([@ghengeveld](https://github.com/ghengeveld))

#### Authors: 1

- Gert Hengeveld ([@ghengeveld](https://github.com/ghengeveld))

---

# 7.2.0 - 2023-09-19

- [814](https://github.com/chromaui/chromatic-cli/pull/814) Add support for a JSON configuration file
- [819](https://github.com/chromaui/chromatic-cli/pull/819) No longer log to loggly

# 7.1.0 - 2023-09-07

- [812](https://github.com/chromaui/chromatic-cli/pull/812) Allow running a build from a repo with only one commit when not in CI
- [810](https://github.com/chromaui/chromatic-cli/pull/810) Add `onTaskStart`, and a new typed field `ctx.task`
- [808](https://github.com/chromaui/chromatic-cli/pull/808) Add `onTaskError` option to report errors to node consumers
- [813](https://github.com/chromaui/chromatic-cli/pull/813) Rename `onTaskError` to `experimental_onTaskError`

# 7.0.0 - 2023-09-04

- [789](https://github.com/chromaui/chromatic-cli/pull/789) Use `@antfu/ni` to support `pnpm` for Storybook build
- [805](https://github.com/chromaui/chromatic-cli/pull/805) Add a `onTaskProgress` option and report progress on it

This is a potentially breaking change due to the introduction of [@antfu/ni](https://github.com/antfu/ni) to handle running the `storybook build` command in the **Build Storybook** step.

# 6.24.1 - 2023-08-25

- [803](https://github.com/chromaui/chromatic-cli/pull/803) Support Mode Name as Suffix for Build Progress Indicator

# 6.24.0 - 2023-08-24

- [801](https://github.com/chromaui/chromatic-cli/pull/801) Fix `Unexpected build status: PREPARED` error
- [802](https://github.com/chromaui/chromatic-cli/pull/802) Include all commit info in `GitInfo`

# 6.23.1 - 2023-08-24

- [800](https://github.com/chromaui/chromatic-cli/pull/800) Fix type signature for `runAll` and `runBuild`

# 6.23.0 - 2023-08-22

- [795](https://github.com/chromaui/chromatic-cli/pull/795) Add `--local` flag and pass to builds as `isLocalBuild`
- [796](https://github.com/chromaui/chromatic-cli/pull/796) Pass `gitUserEmailHash` up with new builds and use `localBuilds` filter in baseline calculations

# 6.22.0 - 2023-08-15

- [798](https://github.com/chromaui/chromatic-cli/pull/798) Calculate and record `uncommittedHash` when creating a build

# 6.21.0 - 2023-08-07

- [794](https://github.com/chromaui/chromatic-cli/pull/794) Add `getGitInfo` function exported by the Node API
- [780](https://github.com/chromaui/chromatic-cli/pull/780) Add support for `schedule` GitHub Action workflow trigger
- [793](https://github.com/chromaui/chromatic-cli/pull/793) Update snyk parser and added tests for yarn berry

# 6.20.0 - 2023-07-21

- [788](https://github.com/chromaui/chromatic-cli/pull/788) Track Build ID for Storybook Uploads

# 6.19.9 - 2023-06-22

- [734](https://github.com/chromaui/chromatic-cli/pull/734) Add support for `release` event to Github action.
- [750](https://github.com/chromaui/chromatic-cli/pull/750) Update CI to store tokens in environment variables
- [775](https://github.com/chromaui/chromatic-cli/pull/775) Increase timeout for Git command(s) execution

# 6.19.8 - 2023-06-16

- [765](https://github.com/chromaui/chromatic-cli/pull/765) Add some fields to package.json to help resolve types in entrypoints
- [773](https://github.com/chromaui/chromatic-cli/pull/773) Bump the Loggly Dependency

# 6.19.7 - 2023-06-14

- [770](https://github.com/chromaui/chromatic-cli/pull/770) Ensure we exit with a code at the end

# 6.19.6 - 2023-06-14

- [768](https://github.com/chromaui/chromatic-cli/pull/768) Add `isChromatic` exports

# 6.19.5 - 2023-06-14

- [763](https://github.com/chromaui/chromatic-cli/pull/763) Fix issue with onTaskComplete callback

# 6.19.5 - 2023-06-12

- [763](https://github.com/chromaui/chromatic-cli/pull/763) Fix issue with `onTaskComplete` callback

# 6.19.4 - 2023-06-12

- [764](https://github.com/chromaui/chromatic-cli/pull/764) Move all depenendencies to dev deps

# 6.19.2 - 2023-06-12

- [756](https://github.com/chromaui/chromatic-cli/pull/756) Added onTaskComplete callback option
- [755](https://github.com/chromaui/chromatic-cli/pull/755) Add a node entry point

# 6.18.2 - 2023-06-07

- [758](https://github.com/chromaui/chromatic-cli/pull/758) Add additional logging for turbosnap
- [753](https://github.com/chromaui/chromatic-cli/pull/753) Update getStorybookMetadata to safely record version even if fails to parse mainConfig

# 6.18.0 - 2023-05-03

- [737](https://github.com/chromaui/chromatic-cli/pull/737) Better discovery for TurboSnap trace-changed and related directories
- [747](https://github.com/chromaui/chromatic-cli/pull/747) Fix Storybook config detection by adding serverRequire to interpret files

# 6.17.4 - 2023-05-03

- [738](https://github.com/chromaui/chromatic-cli/pull/738) Get the builder name and version via the mainConfig for SB v7+
- [743](https://github.com/chromaui/chromatic-cli/pull/743) Bump Snyk lockfile parser dependency

# 6.17.3 - 2023-04-05

- [730](https://github.com/chromaui/chromatic-cli/pull/730) Disconnect preserveMissing from `--only-story-names` flag

# 6.17.2 - 2023-03-17

- [726](https://github.com/chromaui/chromatic-cli/pull/726) Increase timeout on Storybook Verification
- [725](https://github.com/chromaui/chromatic-cli/pull/725) Bump webpack from 5.72.1 to 5.76.0
- [711](https://github.com/chromaui/chromatic-cli/pull/711) Bump http-cache-semantics from 4.1.0 to 4.1.1

# 6.17.1 - 2023-02-24

- [718](https://github.com/chromaui/chromatic-cli/pull/718) Update `changedFiles` target to fix broken trace utility

# 6.17.0 - 2023-02-07

- [695](https://github.com/chromaui/chromatic-cli/pull/695) Omit `inputs` for `workflow_dispatch` event in GitHub Action
- [713](https://github.com/chromaui/chromatic-cli/pull/713) Add support for `issue_comment` event in GitHub Action

# 6.15.0 - 2023-01-23

- [710](https://github.com/chromaui/chromatic-cli/pull/710) Add `--repository-slug` flag to CLI, and `repositorySlug` + `branchName` options to GitHub Action

# 6.14.0 - 2022-12-19

- [683](https://github.com/chromaui/chromatic-cli/pull/683) Enhanced TurboSnap: Trace dependency changes instead of bailing out
- [694](https://github.com/chromaui/chromatic-cli/pull/694) Remove tunnel flags

# 6.13.1 - 2022-12-14

- [700](https://github.com/chromaui/chromatic-cli/pull/700) Revert "Don't bundle package.json but rely on meow's runtime value instead"

# 6.13.0 - 2022-12-13

- [676](https://github.com/chromaui/chromatic-cli/pull/676) Log message when TurboSnap is unavailable
- [671](https://github.com/chromaui/chromatic-cli/pull/671) Don't bundle package.json but rely on meow's runtime value instead
- [675](https://github.com/chromaui/chromatic-cli/pull/675) Output progress updates in non-interactive mode every 10 seconds

# 6.12.0 - 2022-12-09

- [685](https://github.com/chromaui/chromatic-cli/pull/685) Support custom DNS IP and DNS failover IP using custom DNS resolver
- [689](https://github.com/chromaui/chromatic-cli/pull/689) Improve the failure message when there's only one git commit

# 6.11.3 - 2022-10-31

- [670](https://github.com/chromaui/chromatic-cli/pull/670) Trace command errors for package manifest change
- [659](https://github.com/chromaui/chromatic-cli/pull/659) Add interactionTestFailuresCount to GitHub Action output
- [660](https://github.com/chromaui/chromatic-cli/pull/660) Update GitHub Action to Node 16
- [644](https://github.com/chromaui/chromatic-cli/pull/644) Bump node-fetch from 3.0.0 to 3.2.10
- [666](https://github.com/chromaui/chromatic-cli/pull/666) Bump @actions/core from ^1.5.0 to ^1.10.0

# 6.11.2 - 2022-10-26

- [667](https://github.com/chromaui/chromatic-cli/pull/667) Edit package file detection process for the untraced flag

# 6.11.1 - 2022-10-25

- [665](https://github.com/chromaui/chromatic-cli/pull/665) Added onlyStoryFiles to the github action

# 6.11.0 - 2022-10-24

- [648](https://github.com/chromaui/chromatic-cli/pull/648) TurboSnap not bailed if package manifest change isn't dependency-related

# 6.10.5 - 2022-10-20

- [661](https://github.com/chromaui/chromatic-cli/pull/661) Add `debug` as an option to the GH action

# 6.10.3 - 2022-10-19

- [651](https://github.com/chromaui/chromatic-cli/pull/651) Update buildHasErrors with interaction test failure specific messaging

# 6.10.2 - 2022-10-11

- [649](https://github.com/chromaui/chromatic-cli/pull/649) Fix TurboSnap for module names containing URL params in stats file
- [650](https://github.com/chromaui/chromatic-cli/pull/650) Ensure all GitHub Action outputs are exposed

# 6.10.1 - 2022-09-27

- [645](https://github.com/chromaui/chromatic-cli/pull/645) Check onlyStoryNames is non-empty

# 6.10.0 - 2022-09-23

- [620](https://github.com/chromaui/chromatic-cli/pull/620) Add various counts as GitHub Action outputs
- [643](https://github.com/chromaui/chromatic-cli/pull/643) Fix implied `--preserve-missing` for `--only-story-names`

# 6.9.0 - 2022-09-02

- [634](https://github.com/chromaui/chromatic-cli/pull/634) Add `--only-story-files` flag
- [565](https://github.com/chromaui/chromatic-cli/pull/565) Add tests for `--untraced` flag validation
- [636](https://github.com/chromaui/chromatic-cli/pull/636) Suggest using `--force-rebuild` when skipping rebuild

# 6.8.1 - 2022-09-01

- [635](https://github.com/chromaui/chromatic-cli/pull/635) Retry queries by default and allow even more retries for `FirstCommittedAtQuery`
- [607](https://github.com/chromaui/chromatic-cli/pull/607) Bump terser from 4.8.0 to 4.8.1
- [601](https://github.com/chromaui/chromatic-cli/pull/601) Bump moment from 2.29.1 to 2.29.4
- [594](https://github.com/chromaui/chromatic-cli/pull/594) Bump shell-quote from 1.7.2 to 1.7.3
- [553](https://github.com/chromaui/chromatic-cli/pull/553) Bump minimist from 1.2.5 to 1.2.6
- [631](https://github.com/chromaui/chromatic-cli/pull/631) Bump @actions/core from 1.5.0 to 1.9.1

# 6.8.0 - 2022-08-26

- [630](https://github.com/chromaui/chromatic-cli/pull/630) Rename `--only` to `--only-story-names` but keep it as a deprecated alias
- [629](https://github.com/chromaui/chromatic-cli/pull/629) Deprecate `--preserve-missing` and raise a warning if it's being used

### Use TurboSnap instead of `preserveMissing`

In order to support advanced use cases where only a subset of stories would be included in a Storybook, the `--preserve-missing` flag could be used to prevent excluded stories from being marked as "removed" in Chromatic. This behavior could lead to problematic situations regarding infrastructure upgrades and cause truly removed stories to never be removed from Chromatic. That's why we are sunsetting the "preserve missing" behavior. As of v6.8.0, using this flag will raise a warning message in the CLI. In a future major version, the flag will be removed completely, and continuing to use it with an older CLI version will start to fail your build.

To upgrade, you should remove the `--preserve-missing` flag from your CI and/or `package.json` scripts. If you use our GitHub Action, you should remove the `preserveMissing` input (`with: ...`) from your workflow config file. Furthermore, you should make sure that your `build-storybook` script builds _all_ stories, not just a subset. Check your `stories` configuration in `.storybook/main.js` so it doesn't omit any stories (e.g. based on an environment variable).

Most likely you were using `preserveMissing` to cut down on the number of snapshots taken by Chromatic. To achieve the same goal, you have three options:

- Recommended: Use [TurboSnap](https://www.chromatic.com/docs/turbosnap) to automatically only snapshot stories for which related source files have changed.
- Use [`--only-story-names`](https://www.chromatic.com/docs/cli#chromatic-options) to only snapshot stories matching a glob pattern by component/story name.
- (Soon) Use [`--only-story-files`](https://www.chromatic.com/docs/cli#chromatic-options) to only snapshot stories matching a glob pattern by story filename.

In each of these cases, any stories that aren't captured are "inherited" from their baseline.

# 6.7.4 - 2022-08-11

- [624](https://github.com/chromaui/chromatic-cli/pull/624) Read Webpack stats file as stream to support very large projects

# 6.7.3 - 2022-08-01

- [621](https://github.com/chromaui/chromatic-cli/pull/621) Add `addon-interactions` to list of supported addons

# 6.7.2 - 2022-07-28

- [615](https://github.com/chromaui/chromatic-cli/pull/615) Changed trim stats to stream and added test

# 6.7.1 - 2022-07-22

- [612](https://github.com/chromaui/chromatic-cli/pull/612) Add change count to buildPassed message if changes exist

# 6.7.0 - 2022-06-30

- [598](https://github.com/chromaui/chromatic-cli/pull/598) Enable bash mode for globs when matching branches with picomatch

# 6.6.4 - 2022-06-27

- [590](https://github.com/chromaui/chromatic-cli/pull/590) Better onboarding support
- [596](https://github.com/chromaui/chromatic-cli/pull/596) Handle redirects when using `--storybook-url`

# 6.6.3 - 2022-06-18

- [8be428f](https://github.com/chromaui/chromatic-cli/commit/8be428f4601f24921cf4bbeee889be853ed78bf7) Prevent split on undefined

# 6.6.2 - 2022-06-17

- [592](https://github.com/chromaui/chromatic-cli/pull/592) Filter out unsupported addons from Storybook metadata

# 6.6.1 - 2022-06-17

- [566](https://github.com/chromaui/chromatic-cli/pull/566) Handle commits that are missing from the repository (i.e. rebased) when doing TurboSnap
- [562](https://github.com/chromaui/chromatic-cli/pull/562) Implement async build creation process
- [585](https://github.com/chromaui/chromatic-cli/pull/585) Fix Storybook metadata retrieval

# 6.5.4 - 2022-04-7

- [554](https://github.com/chromaui/chromatic-cli/pull/554) Downcase the slug so we don't accidentally treat origin as fork

# 6.5.3 - 2022-03-14

- [536](https://github.com/chromaui/chromatic-cli/pull/536) Fix `slug` for GitHub's `workflow_dispatch` event
- [547](https://github.com/chromaui/chromatic-cli/pull/547) Fix line splitting on Windows for Git output
- [538](https://github.com/chromaui/chromatic-cli/pull/538) Bump url-parse from 1.5.3 to 1.5.10
- [545](https://github.com/chromaui/chromatic-cli/pull/545) Bump ansi-html from 0.0.7 to 0.0.8
- [528](https://github.com/chromaui/chromatic-cli/pull/528) Bump follow-redirects from 1.14.7 to 1.14.9

# 6.5.2 - 2022-03-11

- [527](https://github.com/chromaui/chromatic-cli/pull/527) [539](https://github.com/chromaui/chromatic-cli/pull/539) Fix TurboSnap support for Storybook in a subdirectory

# 6.5.1 - 2022-02-21

- Fix: Cannot read property 'startsWith' of null

# 6.5.0 - 2022-02-21

- [513](https://github.com/chromaui/chromatic-cli/pull/513) Add support for custom npm registry url
- [521](https://github.com/chromaui/chromatic-cli/pull/521) Add TurboSnap support for Vite
- [523](https://github.com/chromaui/chromatic-cli/pull/523) Fix TurboSnap support for Storybook 6.5 with `.cjs` extension
- [518](https://github.com/chromaui/chromatic-cli/pull/518) Fix `storybookUrl` output by removing `iframe.html` suffix

# 6.4.3 - 2022-01-31

- [505](https://github.com/chromaui/chromatic-cli/pull/505) Migrate to TypeScript

# 6.4.2 - 2022-01-28

- [510](https://github.com/chromaui/chromatic-cli/pull/510) Fix `pathname` support in proxy URL
- [0734f3a](https://github.com/chromaui/chromatic-cli/commit/e770baf117ff8fe5cb8ca0dc198302b890734f3a) Fix how paths are normalized for TurboSnap

# 6.4.1 - 2022-01-20

- [499](https://github.com/chromaui/chromatic-cli/pull/499) Fix handling of `CANCELLED` build status
- [501](https://github.com/chromaui/chromatic-cli/pull/501) Fix handling of missing `ref` and/or `sha` inputs on `workflow_dispatch` event #501
- [503](https://github.com/chromaui/chromatic-cli/pull/503) Reformat help text and move `allowConsoleErrors` to deprecated options
- [504](https://github.com/chromaui/chromatic-cli/pull/504) Fix consistent naming of flags for `trace` util

# 6.4.0 - 2022-01-18

- [495](https://github.com/chromaui/chromatic-cli/pull/495) TurboSnap: Add `--trace-changed` flag and `trace` utility
- [490](https://github.com/chromaui/chromatic-cli/pull/490) TurboSnap: Detect mismatching entry file and suggest a fix
- [502](https://github.com/chromaui/chromatic-cli/pull/502) Add `--force-rebuild` to prevent skipping on rebuild
- [500](https://github.com/chromaui/chromatic-cli/pull/500) Use commit author info instead of committer info
- [487](https://github.com/chromaui/chromatic-cli/pull/487) Improve how process exit code is set
- [488](https://github.com/chromaui/chromatic-cli/pull/488) Fix `--untraced` for package files
- [474](https://github.com/chromaui/chromatic-cli/pull/474) Fix commit status update for UI Review when using `--skip`

# 6.3.4 - 2022-01-10

- [492](https://github.com/chromaui/chromatic-cli/pull/492) Fix missing exit code on rebuild
- [491](https://github.com/chromaui/chromatic-cli/pull/491) Fix `storybookBaseDir` option in GitHub Action

# 6.3.3 - 2021-12-22

- Filter empty values in array flags and restore warnings

# 6.3.2 - 2021-12-22

- Disable warning about `--externals` requiring `--only-changed`

# 6.3.1 - 2021-12-22

- Disable warning about `--untraced` requiring `--only-changed`

# 6.3.0 - 2021-12-22

- [461](https://github.com/chromaui/chromatic-cli/pull/461) Add `--untraced` flag to avoid retesting stories that depend on certain files
- [479](https://github.com/chromaui/chromatic-cli/pull/479) Add `--diagnostics` flag to write process context data to a file
- [458](https://github.com/chromaui/chromatic-cli/pull/458) Track `bailReason`, improve TurboSnap messaging and throw on zero CSF globs
- [482](https://github.com/chromaui/chromatic-cli/pull/482) Fix commit details when using env var and warn if the commit is missing

# 6.2.3 - 2021-12-17

- Avoid optional chaining which breaks in Node 12 (GitHub Actions)

# 6.2.2 - 2021-12-17

- Fix error handling in GraphQL client to not retry mutation on HTTP error

# 6.2.1 - 2021-12-16

- [477](https://github.com/chromaui/chromatic-cli/pull/477) Retry createBuild based on error messages
- [468](https://github.com/chromaui/chromatic-cli/pull/468) Increase unpack wait timeout to 3 minutes
- [466](https://github.com/chromaui/chromatic-cli/pull/466) Add workingDirectory input handler for action
- [465](https://github.com/chromaui/chromatic-cli/pull/465) Remove the need to set a GitHub token

# 6.2.0 - 2021-12-07

- [459](https://github.com/chromaui/chromatic-cli/pull/459) Add --zip flag to upload files as zip archive
- [463](https://github.com/chromaui/chromatic-cli/pull/463) Fix tests of makeZipFile
- [447](https://github.com/chromaui/chromatic-cli/pull/447) Add support for passing the same flag multiple times

# 6.1.0 - 2021-11-29

- [455](https://github.com/chromaui/chromatic-cli/pull/455) Add `--storybook-base-dir` to support TurboSnap with a prebuilt Storybook originating from a subdirectory
- [456](https://github.com/chromaui/chromatic-cli/pull/456) Add `--dry-run` to skip publishing
- [444](https://github.com/chromaui/chromatic-cli/pull/444) Add support for proxy authentication
- [457](https://github.com/chromaui/chromatic-cli/pull/457) Throw error rather than bailing out of TurboSnap when tracing changed files fails

# 6.0.6 - 2021-11-10

- [449](https://github.com/chromaui/chromatic-cli/pull/449) Fix TurboSnap for unnamed modules in Webpack 5 stats file
- [442](https://github.com/chromaui/chromatic-cli/pull/442) Set exitCode to 0 when branch is skipped with skip flag

# 6.0.5 - 2021-10-27

- [440](https://github.com/chromaui/chromatic-cli/pull/440) Add TurboSnap support for 6.4 virtual story file locations
- [440](https://github.com/chromaui/chromatic-cli/pull/440) Fix TurboSnap for files that are chunked with preview files
- [436](https://github.com/chromaui/chromatic-cli/pull/436) Fix DEBUG env variable being set
- [424](https://github.com/chromaui/chromatic-cli/pull/424) Update GitHub Action to use Node 14
- [433](https://github.com/chromaui/chromatic-cli/pull/433) Add optional window arg to `isChromatic`

# 6.0.4 - 2021-10-13

- Fix issue with `node:path` import caused by `meow` v10.

# 6.0.3 - 2021-10-13

- Fix `--only-changed` to bail on changes to `package.json`, `package-lock.json` or `yarn.lock` located at the repository root.

# 6.0.0 - 2021-10-12

- [393](https://github.com/chromaui/chromatic-cli/pull/393) Bundle the bin & action so it's dependency-less
- [393](https://github.com/chromaui/chromatic-cli/pull/393) Add support for `workflow_run` event
- [393](https://github.com/chromaui/chromatic-cli/pull/393) Make lookup of storybook version optional
- Make `isChromatic` the package main entry point
- Remove the deprecated Storybook addon

Before:

```js
import isChromatic from 'chromatic/isChromatic';
```

After:

```js
import isChromatic from 'chromatic';
```

# 5.10.1 - 2021-09-21

- [404](https://github.com/chromaui/chromatic-cli/pull/404) Fix the version of node-fetch to `2.6.0` due to a bug in `2.6.3`

# 5.10.0 - 2021-09-17

- [311](https://github.com/chromaui/chromatic-cli/pull/311) Support `workflow_dispatch` event in GitHub Action
- [382](https://github.com/chromaui/chromatic-cli/pull/382) Support absolute paths in webpack stats
- [370](https://github.com/chromaui/chromatic-cli/pull/370) Ignore `--only-changed` on rebuild
- [381](https://github.com/chromaui/chromatic-cli/pull/381) Throw when specifying an invalid loglevel
- [392](https://github.com/chromaui/chromatic-cli/pull/392) Better path handling for TurboSnap
- [374](https://github.com/chromaui/chromatic-cli/pull/374) Fix handling of `NO_PROXY` environment variable
- [397](https://github.com/chromaui/chromatic-cli/pull/397) Fix runtime issues with HTTP_PROXY / NO_PROXY
- [380](https://github.com/chromaui/chromatic-cli/pull/380) Fix `isChromatic` for server-side rendering
- [401](https://github.com/chromaui/chromatic-cli/pull/401) Update BuildHasChanges message to be clearer

# 5.9.2 - 2021-06-15

- [366](https://github.com/chromaui/chromatic-cli/pull/366) Fix resolving webpack stats in subdirectory

# 5.9.1 - 2021-06-14

- [365](https://github.com/chromaui/chromatic-cli/pull/365) Fix cross-fork builds from GitHub Action

# 5.9.0 - 2021-06-02

- [347](https://github.com/chromaui/chromatic-cli/pull/347) Add support for proxy server
- [334](https://github.com/chromaui/chromatic-cli/pull/334) Check existence and validity of package.json
- [355](https://github.com/chromaui/chromatic-cli/pull/355) Ignore `--only-changed` on changes matching `--externals`

# 5.8.3 - 2021-05-21

- [350](https://github.com/chromaui/chromatic-cli/pull/350) Restore original `preferLocal` settings for Execa

# 5.8.2 - 2021-05-19

- [348](https://github.com/chromaui/chromatic-cli/pull/348) Restore original behavior to use npm_execpath

# 5.8.1 - 2021-05-18

- [345](https://github.com/chromaui/chromatic-cli/pull/345) Restore implying of `--preserve-missing` when using `--only`
- [344](https://github.com/chromaui/chromatic-cli/pull/344) Fix determining viewLayer when using transitive dependency
- [337](https://github.com/chromaui/chromatic-cli/pull/337) Fix chromatic script that can be added to package.json
- [331](https://github.com/chromaui/chromatic-cli/pull/331) Log `clientVersion` on fatal error

# 5.8.0 - 2021-04-29

- [319](https://github.com/chromaui/chromatic-cli/pull/319) Retrieve viewLayer and version from dependencies and support @web/dev-server-storybook
- [313](https://github.com/chromaui/chromatic-cli/pull/313) Use original baseline for rebuilds (new build for the same commit)
- [304](https://github.com/chromaui/chromatic-cli/pull/304) Support only testing components affected by recent git changes via `--only-changed`
- [305](https://github.com/chromaui/chromatic-cli/pull/305) Fix `npx chromatic` timing out on build-storybook

# 5.7.1 - 2021-02-02

- Better logging when Storybook validation fails

# 5.7.0 - 2021-03-11

- [283](https://github.com/chromaui/chromatic-cli/pull/283) Explicitly allow multiple project-tokens (last will be used)
- [301](https://github.com/chromaui/chromatic-cli/pull/301) Strip `origin/*` prefix from branch name
- [297](https://github.com/chromaui/chromatic-cli/pull/297) Add @storybook/vue3 support
- [296](https://github.com/chromaui/chromatic-cli/pull/296) Support Yarn 2 execpath
- [295](https://github.com/chromaui/chromatic-cli/pull/295) Gracefully handle `git config` command in Netlify
- [284](https://github.com/chromaui/chromatic-cli/pull/284) Fix `storybookUrl` in GitHub Action
- [287](https://github.com/chromaui/chromatic-cli/pull/287) Update CLI to use new `test` terminology and statuses
- [298](https://github.com/chromaui/chromatic-cli/pull/298) Document GitHub action outputs
- [306](https://github.com/chromaui/chromatic-cli/pull/306) Fix tunnel builds

# 5.6.3 - 2021-02-17

- [282](https://github.com/chromaui/chromatic-cli/pull/282) Revert meow upgrade (will upgrade again in next major release)

# 5.6.2 - 2021-02-10

- [269](https://github.com/chromaui/chromatic-cli/pull/269) Record CI service name on build
- [278](https://github.com/chromaui/chromatic-cli/pull/278) Fix 10-minute timeout in gh action

# 5.6.1 - 2021-01-22

- Update `@chromaui/localtunnel` dependency to patch Axios security vulnerability

# 5.6.0 - 2021-01-12

- [233](https://github.com/chromaui/chromatic-cli/pull/233) Add `--branch-name` flag to override branch name
- [193](https://github.com/chromaui/chromatic-cli/pull/193) Record the repository slug to support builds from forks
- [237](https://github.com/chromaui/chromatic-cli/pull/237) Avoid passing `--silent` when invoking npm through Node.js script
- [231](https://github.com/chromaui/chromatic-cli/pull/231) Fix overriding Storybook version through environment variable

# 5.5.0 - 2020-12-20

- [212](https://github.com/chromaui/chromatic-cli/pull/212) Add support for monorepo using a new `path` argument
- [218](https://github.com/chromaui/chromatic-cli/pull/218) isChromatic should always be a boolean
- Dependency upgrades

# 5.4.0 - 2020-11-16

- Throw error when running from shallow clone.
- Improve error messages for when build-storybook fails.
- Add support for `pull_request_target` and `pull_request_review` events to GitHub Action.

# 5.3.0 - 2020-10-29

- Retrieve branch name using more modern git commands, if available.
- Auto-detect buildScriptName from available scripts.
- Improve various log messages.

# 5.2.0 - 2020-09-14

- Keep track of baselines when doing squash or rebase merges.

# 5.1.0 - 2020-08-03

- If the build directory we defined is empty, try to detect the actual build output directory from the Storybook build log and warn about it.
- Show a user-friendly error message if we still don't find any Storybook files to publish.
- We now read package.json using `pkgUp`, so theoretically you can run `chromatic` from a subdirectory.
- Added the `--output-dir (-o)` flag to use instead of a temp dir.
- Added `buildScript` to the error json output so we won't have to ask for it in support every time.
- Added a global promise rejection handler, in case we accidently forget to catch them.
- Added a user-friendly error message when build-storybook fails.
- Fixed the `--debug` flag so it actually prints something.
- Fixed the `--only` flag.
- Fixed issue with `node-loggly-bulk` when using Yarn 2.

# 5.0.0 - 2020-06-19

- Completely overhauled the CLI, with improved UX and better error handling
- Removed JSDOM and its shims to avoid a whole category of issues with broken builds
- Added a version upgrade check that warns when a new major update is available
- Added --junit-report to generating build reports for integration with other tools
- Changed --only to accept a simple glob
- Moved documentation to the Chromatic website

# 4.0.3 - 2020-05-18

- Replace child_process.execSync with execa
- ADD mock for execCommand in JSDOM

# 4.0.2 - 2020-04-26

- REMOVE node_env development https://github.com/chromaui/chromatic-cli/pull/81
- ADD ability to create a patch build for pull requests
- ADD extra parameters to upload https://github.com/chromaui/chromatic-cli/pull/107
- IMPROVE readability of error message from build-storybook https://github.com/chromaui/chromatic-cli/pull/112
- IMPROVE user experience during onboarding
- RENAME appCode to projectToken https://github.com/chromaui/chromatic-cli/pull/109
- REMOVE adding a environment variable when adding script, use cli flag instead https://github.com/chromaui/chromatic-cli/pull/105

# 3.5.2 - 2020-02-18

- FIX version of JSDOM to 16.1 as 16.2 includes a conflicting custom element support https://github.com/chromaui/chromatic-cli/issues/95

# 3.5.1 - 2020-02-06

- FIX setting the `fromCI` flag from our github action https://github.com/chromaui/action/issues/14

# 3.5.0 - 2020-01-28

- CHANGE so the CLI stop on storybook runtime errors https://github.com/chromaui/chromatic-cli/issues/75
- ADD a flag (`--allow-console-errors`) to continue on storybook runtime errors https://github.com/chromaui/chromatic-cli/issues/75
- ADD early warning system for if the storybook output folder is empty https://github.com/chromaui/chromatic-cli/issues/78
- IMPROVE readability of the error when build-storybook fails https://github.com/chromaui/chromatic-cli/issues/73
- IMPROVE readability of the error when storybook runtime throws an error https://github.com/chromaui/chromatic-cli/issues/73
- FIX `Intl.PluralRules.supportedLocalesOf is not a function` error https://github.com/chromaui/chromatic-cli/issues/76

# 3.4.0 - 2019-12-25

- FIX pubish script

# 3.3.0 - 2019-12-25

- IMPROVE logging when git fails
- FIX script for windows
- ADD `--exit-once-uploaded` flag
- FIX escape chararacters in error messages

# 3.2.0 failed upload to npm

# 3.1.0 - 2019-11-04

- ADD jsdom shim for SVG elements
- ADD jsdom shim for fetch
- Bugfix jsdom shim for Intl

# 3.0.3 - 2019-10-15

- ADD compatibility with github action
- ADD test with github action
- ADD compatibility with github env vars for tracing git branch
- Bugfix running on windows by using cross-spawn

# 3.0.2 - 2019-10-09

- ADD licence file
- Bugfix compatibility with CHROMA_APP_CODE
- Bugfix report list of addons

# 3.0.1 - 2019-10-08

- ADD chroma bin

# 3.0.0 - 2019-10-03

- Bugfix indentation of messages in terminal
- REMOVE the need for the clientside addon
- unify the 2 related packages into a single repository

# 2.2.2 - 2019-08-25

- Bugfix for compatibility with localtunnel`

# 2.2.0 - 2019-08-23

- Add support for docs-mode (Storybook 5.2 feature).

- Add support for a new parameter: `pauseAnimationsAtEnd`. Read about it here: https://www.chromatic.com/docs/animations

- Retry requests to uploading storybooks in case of network problems.

# 2.1.1 - 2019-08-06

- Upgrade `axios` dependency for security update

# 2.1.0 - 2019-07-17

- Add a `--skip` flag to indicate a commit is not going to be built (and still tag the PR as passing).
- Allow `chromatic` story parameters to be functions of `({ id, kind name })` -- in particular e.g. `chromatic: { viewport: () => [/*something dynamic based on story info */]}`
- A fix for issues involving story listings differing between browsers.

# 2.0.0 - 2019-07-17

- We now default to building and uploading your storybook, rather than starting and tunneling it. This has many benefits including increased reliability and better support for Live View. You'll need to ensure you have a `build-storybook` script defined in `package.json` (as added by the Storybook CLI). To get the old behaviour, pass `-s` to the `chromatic test` command.

- We now support HTTPS storybooks (using the `--ssl` flag and friends).

- We polyfill `window.Intl` in our JSDOM environment.

- We polyfill `window.customElements` in our JSDOM environment.

# 1.4.0 - 2019-06-20

- Retry requests to the API server if one fails rather than bailing out on builds.

# 1.3.3 - 2019-04-19

- Fixed issue with uploaded builds and Storybook 5 URLs.

# 1.3.2 - 2019-04-02

- Added a new `diffThreshold` Storybook parameter you can use to control the anti-aliasing threshold we use for diffing if you find that certain images are tripping our diff.

- Fix an issue with handling rebased branches in unusual CI systems.

# 1.3.1 - 2019-03-21

- Add a dedicated endpoint for `isChromatic` so you don't need to load our full package to use it (which is useful if you want to use it inside your app, which we generally don't advise).

# 1.3.0 - 2019-02-28

- Change the default behaviour around starting the storybook; if we find something running on the port, we assume it's your storybook, instead of requiring you to pass `-S/--do-not-start`.

- Add a new flag `--preserve-missing` which means any stories that are missing from the last build will be assumed to be unchanged. Use this if you are doing tricky things around dynamically building your Storybook based on code changes.

# 1.2.6 - 2019-02-05

- Fix an issue with Angular/zone.js failing to patch our `MutationObserver` mock

# 1.2.5 - 2019-01-30

- Fix an issue with using `isChromatic()` inside Jest (storyshots).

- Some rendering timing fixes to better support Storybook version 5

# 1.2.4 - 2019-01-18

- Added an export `isChromatic()` to determine if code is running under test.

- Added JSDOM mocks for `CreateObjectUrl` and `MutationObserver`

- Added a parameter `{ chromatic: { disable: true } }` to skip a story in chromatic

- Added a parameter `{ chromatic: { noScroll: true } }` to avoid scrolling screenshots in (non-chrome) browsers.

# 1.2.3 - 2018-12-28

- Allow overwriting the polyfills we create in JSDOM mode. (This is a bugfix for some libraries that bundle their own polyfills).

# 1.2.2 - 2018-12-10

- Allow controlling package initialization timing via `import configure from 'storybook-chromatic/configure'; configure()`

- Add a flag `--ignore-last-build-on-branch=X` to not use the last build on a branch no matter what (which helps with rebasing, see: http://chromatic.com/docs/branching-and-baselines#rebasing).

# 1.2.1 - 2018-12-04

- Update logging dependency from `loggly` to `node-loggly-bulk` due to security vulnerabilities.
  NOTE: this package was only used by our CLI tool and so there is no need for concern, but this new version should avoid tripping security tools.

# 1.2.0 - 2018-10-29

- Pass `chromatic` parameters from Storybook@4, supporting:

  - Viewports: http://chromatic.com/docs/viewports
  - Delay: http://chromatic.com/docs/delay

- Better logging from the package to allow us to debug build problems.

- Fix regression for node v6

- Fix for supporting stories that use Canvas APIs in JSDOM

# 1.1.0 - 2018-10-15

- Fix to work on Windows CI

- Added a `--storybook-build-dir` parameter that allows you to upload a pre-built storybook.

# 1.0.2 - 2018-08-23

- Fix a bug with Live View and Storybook@3.4

# 1.0.1 - 2018-07-26

- We now set the `CHROMATIC_APP_CODE` variable for you, with explicit instructions to remove it (and set via CI) in less secure applications.

- Some small bugfixes to support unusual usages.

# 1.0.0 - 2018-07-02

- Renamed the package from `react-chromatic` to `storybook-chromatic`, to indicate support for all view layers that Storybook supports!

- Tweaked to focus soley on Storybook -- simply `import 'storybook-chromatic';` (no `/storybook-addon` required). Run tests with `chromatic test --app-code` (no `--storybook-addon` required).

- Changed some URL parameters for the test command:

  - `--port` renamed `--storybook-port`
  - `--url` renamed `--storybook-url`
  - `--app-path` removed (it's always `/iframe.html`, as per Storybook).
  - `--exec` added to run arbitrary commands as an alternative to `--script-name`
  - `--no-interactive` added to disable interactive mode (and we do so automatically when on CI)

- We no longer require you to have npm installed if you are using yarn.

- Small bug fixes for missing git repositories, various failure modes.

- We now track your Storybook version and view layer so we know when to ship/change features.

# As `react-chromatic`

# 0.8.4 - 2018-06-07

- Fix an issue for stories that use `navigator.mimeTypes`

# 0.8.3 - 2018-04-26

- Fix a bug where sometimes the package did not detect the checked out branch.

# 0.8.2 - 2018-04-18

- Better support for rebasing branches - we now always treat the last build on this branch as a baseline, even if strictly it is not a git ancestor of the current commit. This helps deal with the situation where you rebase a branch off main, and still want to use the previously approved snapshots.

- Improved support for CI systems, especially _Netlify_ and _Travis PR builds_. Travis PR builds are a special case, read more about how to handle them in Chromatic here: https://www.chromatic.com/docs/ci#travis

# 0.8.1 - 2018-03-28

- Fix a small bug in the git algorithm for old Chromatic projects.

# 0.8.0 - 2018-03-28

- Reworked the git baseline detection algorithm to use a different technique that should be more reliable across many different modes of usage.

- Gather stories from Storybook 3.4 without requiring direct installation.

- Added `--auto-accept-changes` to avoid approvals on certain branches

- Added `--only` flag to run a single story

# 0.7.11 - 2018-03-15

- Handle the case where the last few Chromatic builds were run against commits which are no longer in the repository (due to rebasing or squashing). This could cause the tool to crash or fail to find a baseline for a build.

- Add a `--url` argument to allow running tests against arbitrary running apps.

# 0.7.10 - 2018-02-22

- Small API change for querying build change counts.

# 0.7.9 - 2018-01-23

- Our test script now warns you if your Storybook logs any errors. This can sometimes help reveal subtle problems that are caused by the script evaluating your Storybook in JSDOM. If you have legitimate things logged to `console.error` this may cause noise---you should probably get rid of them.

# 0.7.8 - 2018-01-18

- We no longer write your app code to your `package.json` by default; instead we prefer you pass it via the `CHROMATIC_APP_CODE` environment variable. (You can still optionally use `--app-code=xyz` if you are comfortable with the security of your `package.json`).

- We now show the final part of your Story's kind as the component name in the Chromatic UI. So "Webapp/UserList" will appear in Chromatic as "UserList".

# 0.7.7 - 2017-12-21

- This version sends us a little more information about the environment the package runs in -- is it CI? which package version?

# 0.7.6 - 2017-12-19

- Fix an issue where we did not pass the context to stories in the right format.

# 0.7.5 - 2017-12-19

- We detect a running process on your app's port and don't try and start the app if so. Pass `--do-not-start` if you've already started the app.

# 0.7.3 - 2017-12-09

- We now upload your application bundle to our tunnel server directly from the package.
  This means that on slower uplinks, we no need to set arbitrary timeouts in our server process; instead we simply will not start your Chromatic build until we've verified the bundle has uploaded successfully.
