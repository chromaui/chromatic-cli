import { BuildHasChangesNotOnboarding } from '../messages/errors/buildHasChanges.stories';
import { BuildPassed, FirstBuildPassed } from '../messages/info/buildSummary.stories';
import { StorybookPrepared } from '../messages/info/storybookPublished.stories';
import frames from './uploadBuild.frames?clack';

// An interactive run holds log messages until the last step finishes, then prints each one after a
// blank line below the frame, so the finished runs end with the messages their build logs.
export default {
  title: 'CLI/Workflows/UploadBuild',
  decorators: [(storyFunction: () => string[]) => storyFunction().join('\n\n')],
};

export const Authenticating = () => [frames.Authenticating];
export const RetrievingGitInfo = () => [frames.RetrievingGitInfo];
export const RetrievingStorybookInfo = () => [frames.RetrievingStorybookInfo];
export const Initializing = () => [frames.Initializing];
export const Building = () => [frames.Building];
export const Uploading = () => [frames.Uploading];
export const Verifying = () => [frames.Verifying];
export const Snapshotting = () => [frames.Snapshotting];
export const Passed = () => [frames.Passed, StorybookPrepared(), BuildPassed()];
export const ChangesFound = () => [
  frames.ChangesFound,
  StorybookPrepared(),
  BuildHasChangesNotOnboarding(),
];
export const FirstBuild = () => [frames.FirstBuild, StorybookPrepared(), FirstBuildPassed()];
export const Published = () => [frames.Published, StorybookPrepared()];
