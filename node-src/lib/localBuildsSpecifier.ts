import { Deps, Git } from '../types';
import { emailHash } from './emailHash';

export function localBuildsSpecifier({ options }: Pick<Deps, 'options'>, git: Git) {
  if (options.isLocalBuild) return { localBuildEmailHash: emailHash(git.gitUserEmail || '') };

  // For global builds, we only want local builds from the committer (besides global builds)
  if (git.committerEmail) return { localBuildEmailHash: emailHash(git.committerEmail) };

  // If we don't know, we fall back to *no local builds at all*
  return { isLocalBuild: false };
}
