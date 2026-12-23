import path from 'path';

import dependentOption from '../ui/messages/errors/dependentOption';
import duplicatePatchBuild from '../ui/messages/errors/duplicatePatchBuild';
import incompatibleOptions from '../ui/messages/errors/incompatibleOptions';
import invalidOnlyStoryNames from '../ui/messages/errors/invalidOnlyStoryNames';
import invalidOwnerName from '../ui/messages/errors/invalidOwnerName';
import invalidPatchBuild from '../ui/messages/errors/invalidPatchBuild';
import invalidReportPath from '../ui/messages/errors/invalidReportPath';
import invalidRepositorySlug from '../ui/messages/errors/invalidRepositorySlug';
import invalidSingularOptions from '../ui/messages/errors/invalidSingularOptions';
import type { Flags, Options } from './types.generated';

const SINGULAR_OPTIONS = {
  storybookBuildDir: '--storybook-build-dir',
  playwright: '--playwright',
  cypress: '--cypress',
  vitest: '--vitest',
};

/**
 * The rules about which options go together, checked in this order, so the first one broken is
 * the error a run stops with.
 *
 * @param options The resolved options.
 * @param flags The flags, for the ones only a flag sets, such as `--patch-build`.
 *
 * @throws {Error} With the message the CLI prints for the first rule the options break.
 */
export function validateOptions(options: Partial<Options>, flags: Flags) {
  validateRepositoryFlags(flags);
  validatePatchBuild(options, flags);
  validateStorySelection(options);
  validateTurboSnapTurnedOff(options);
  validateBuildCommandAndJunitReport(options);
}

function validateRepositoryFlags(flags: Flags) {
  const [, branchOwner] = (flags.branchName || '').split(':').reverse();
  const [repositoryOwner, repositoryName, ...rest] = flags.repositorySlug?.split('/') || [];

  if (repositoryOwner && (!repositoryName || rest.length > 0)) {
    throw new Error(invalidRepositorySlug());
  }

  if (branchOwner && repositoryOwner && branchOwner !== repositoryOwner) {
    throw new Error(invalidOwnerName(branchOwner, repositoryOwner));
  }
}

function validatePatchBuild(options: Partial<Options>, flags: Flags) {
  if (flags.patchBuild) {
    if (!options.patchHeadRef || !options.patchBaseRef) {
      throw new Error(invalidPatchBuild());
    }
    if (options.patchHeadRef === options.patchBaseRef) {
      throw new Error(duplicatePatchBuild());
    }
  }
}

function validateStorySelection(options: Partial<Options>) {
  if (options.onlyStoryNames?.some((glob) => !/[\w*]\/[\w*]/.test(glob))) {
    throw new Error(invalidOnlyStoryNames());
  }

  const foundSingularOptions = Object.keys(SINGULAR_OPTIONS).filter(
    (name) => !!options[name as keyof typeof SINGULAR_OPTIONS]
  );
  if (foundSingularOptions.length > 1) {
    throw new Error(
      invalidSingularOptions(
        foundSingularOptions.map((key) => SINGULAR_OPTIONS[key as keyof typeof SINGULAR_OPTIONS])
      )
    );
  }

  if (options.onlyChanged && options.onlyStoryFiles) {
    throw new Error(invalidSingularOptions(['--only-changed', '--only-story-files']));
  }
  if (options.onlyChanged && options.onlyStoryNames) {
    throw new Error(invalidSingularOptions(['--only-changed', '--only-story-names']));
  }
  if (options.onlyStoryNames && options.onlyStoryFiles) {
    throw new Error(invalidSingularOptions(['--only-story-files', '--only-story-names']));
  }
}

function validateTurboSnapTurnedOff(options: Partial<Options>) {
  // Only an onlyChanged of false conflicts with these. Unset, TurboSnap is on by default for most
  // builds (see resolveOnlyChanged), and a branch glob turns it on for some branches.
  if (options.onlyChanged === false) {
    if (options.untraced) {
      throw new Error(incompatibleOptions(['--untraced', '--no-only-changed']));
    }
    if (options.externals) {
      throw new Error(incompatibleOptions(['--externals', '--no-only-changed']));
    }
    if (options.traceChanged) {
      throw new Error(incompatibleOptions(['--trace-changed', '--no-only-changed']));
    }
  }
}

function validateBuildCommandAndJunitReport(options: Partial<Options>) {
  if (options.junitReport && options.exitOnceUploaded) {
    throw new Error(incompatibleOptions(['--junit-report', '--exit-once-uploaded']));
  }

  if (options.buildScriptName && options.buildCommand) {
    throw new Error(incompatibleOptions(['--build-script-name', '--build-command']));
  }

  // --build-command can put the built Storybook anywhere. Rather than reading through the value,
  // we require `--output-dir` to avoid the issue.
  if (options.buildCommand && !options.outputDir) {
    throw new Error(dependentOption('--build-command', '--output-dir'));
  }

  if (typeof options.junitReport === 'string' && path.extname(options.junitReport) !== '.xml') {
    throw new Error(invalidReportPath());
  }
}
