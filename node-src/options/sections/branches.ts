import { z } from 'zod';

import { MINIMUM_GIT_TIMEOUT_SECONDS } from '../../git';
import { booleanIfText, booleanOrGlob } from '../readers';
import { defineSection, notOn, optional, required } from '../rows';

export const BRANCHES = defineSection('Branches and CI:', {
  autoAcceptChanges: {
    flag: '--auto-accept-changes [branch]',
    fromFlag: booleanOrGlob,
    fromOverride: booleanIfText,
    help: 'If there are any changes to the build, automatically accept them. Only for [branch], if specified. Globs are supported via picomatch.',
    config: z.union([z.string(), z.boolean()]),
    fromConfig: booleanIfText,
    action: { description: 'Automatically accept all changes in chromatic: boolean or branchname' },
    value: required<boolean | string>(),
  },
  exitZeroOnChanges: {
    flag: '--exit-zero-on-changes [branch]',
    fromFlag: booleanOrGlob,
    fromOverride: booleanIfText,
    help: 'If all tests render successfully but visual changes are found, exit with code 0 rather than the usual exit code 1. Only for [branch], if specified. Globs are supported via picomatch.',
    config: z.union([z.string(), z.boolean()]),
    fromConfig: booleanIfText,
    action: {
      description: 'Positive exit of action even when there are changes: boolean or branchname',
    },
    actionDefault: ({ mergeQueue }) => !mergeQueue,
    value: required<boolean | string>(),
  },
  exitOnceUploaded: {
    flag: '--exit-once-uploaded [branch]',
    fromFlag: booleanOrGlob,
    fromOverride: booleanIfText,
    help: 'Exit with 0 once the built version has been published to Chromatic. Only for [branch], if specified. Globs are supported via picomatch.',
    config: z.union([z.string(), z.boolean()]),
    fromConfig: booleanIfText,
    action: {
      description:
        'Exit with 0 once the built version has been sent to chromatic: boolean or branchname',
    },
    value: required<boolean | string>(),
  },
  skip: {
    flag: '--skip [branch]',
    fromFlag: booleanOrGlob,
    fromOverride: booleanIfText,
    help: 'Skip Chromatic tests, but mark the commit as passing. Avoids blocking PRs due to required merge checks. Only for [branch], if specified. Globs are supported via picomatch.',
    config: z.union([z.string(), z.boolean()]),
    fromConfig: booleanIfText,
    action: { description: 'Skip Chromatic tests, but mark the commit as passing' },
    value: required<boolean | string>(),
  },
  ci: {
    flag: '--ci',
    help: "Mark this build as a CI build. Alternatively, set the 'CI' environment variable (present in most CI systems). This option implies --no-interactive.",
    config: notOn('the CI variable or the flag says where the build runs'),
    action: notOn('GitHub sets the CI variable'),
    value: notOn('becomes fromCI'),
  },
  branchName: {
    flag: '--branch-name <branch>',
    help: 'Override the branch name. Only meant to be used for unsupported CI integrations and fixing cross-fork PR comparisons. Also accepts <owner>:<branch> format.',
    fromFlag: notOn('resolveOptions splits <owner>:<branch> into branchName and ownerName'),
    config: notOn('a branch override is per run'),
    action: { description: 'Override the branch name' },
    value: required<string>(),
  },
  repositorySlug: {
    flag: '--repository-slug <slug>',
    help: 'Override the repository slug. Only meant to be used for unsupported CI integrations and fixing cross-fork PR comparisons. Format: <ownerName>/<repoName>.',
    config: notOn('a repository override is per run'),
    action: { description: 'Override the repository slug (e.g. ownerName/repositoryName)' },
    value: required<string | undefined>(),
  },
  patchBuild: {
    flag: '--patch-build <headbranch...basebranch>',
    help: 'Create a patch build to fix a missing PR comparison.',
    config: notOn('a patch build is per run'),
    action: notOn('not an Action input today'),
    value: notOn('becomes patchHeadRef and patchBaseRef'),
  },
  ignoreLastBuildOnBranch: {
    flag: '--ignore-last-build-on-branch <branch>',
    help: 'Do not use the last build on this branch as a baseline if it is no longer in history (i.e. branch was rebased). Globs are supported via picomatch.',
    config: z.string(),
    action: {
      description:
        'Do not use the last build on this branch as a baseline if it is no longer in history (i.e. branch was rebased)',
    },
    value: required<string | undefined>(),
  },
  forceRebuild: {
    flag: '--force-rebuild [branch]',
    fromFlag: booleanOrGlob,
    fromOverride: booleanIfText,
    help: 'Do not skip build when a rebuild is detected. Only for [branch], if specified. Globs are supported via picomatch.',
    config: notOn('a rebuild is forced per run'),
    action: { description: 'Do not skip build when a rebuild is detected' },
    value: required<boolean | string>(),
  },
  gitTimeout: {
    flag: notOn('set once per project, in the config file'),
    config: z.number().min(MINIMUM_GIT_TIMEOUT_SECONDS).optional(),
    fromConfig: (seconds: number) => seconds * 1000,
    action: notOn('set once per project, in the config file'),
    value: optional<number>(),
    comment:
      "Timeout for each git command, in milliseconds. The configuration file's `gitTimeout` is in seconds; the row's `fromConfig` converts it.",
  },
});
