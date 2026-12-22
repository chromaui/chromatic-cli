/**
 * The values a branch-glob option takes, and whether each turns the option on for {@link BRANCH}.
 * Every reader of a branch-glob option is pinned against this one table, so a reshape that decides
 * these options in one place (option registry 5f) changes how each test reaches its reader, never
 * the table.
 */
export const BRANCH = 'main';

// Git settings for the pins' fixture repositories, so a user's signing or hooks can't stall them.
export const FIXTURE_GIT = [
  '-c',
  'user.name=t',
  '-c',
  'user.email=t@t',
  '-c',
  'commit.gpgsign=false',
  '-c',
  'core.hooksPath=/dev/null',
];

export const BRANCH_VALUES: [label: string, value: boolean | string, on: boolean][] = [
  ['true', true, true],
  ['false', false, false],
  ['a glob that matches the branch', 'ma*', true],
  ['a glob that matches another branch', 'release/*', false],
];

// The globs alone, for a reader that can only get a branch, such as doctor's --no-only-changed=<glob>.
export const BRANCH_GLOBS = BRANCH_VALUES.filter(([, value]) => typeof value === 'string');
