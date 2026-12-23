import { BuildHasChangesNotOnboarding } from '../messages/errors/buildHasChanges.stories';
import { BuildPassed, FirstBuildPassed } from '../messages/info/buildSummaryE2E.stories';
import { StorybookPrepared } from '../messages/info/storybookPublishedE2E.stories';
import frames from './uploadBuild.frames?clack';

// An interactive run holds log messages until the last step finishes, then prints each one after a
// blank line below the frame, so the finished runs end with the messages their build logs.
export default {
  title: 'CLI/Workflows/UploadBuildE2E',
  decorators: [(storyFunction: () => string[]) => storyFunction().join('\n\n')],
};

export const Authenticating = () => [frames.AuthenticatingE2E];
export const RetrievingGitInfo = () => [frames.RetrievingGitInfoE2E];
export const RetrievingStorybookInfo = () => [frames.RetrievingStorybookInfoE2E];
export const Initializing = () => [frames.InitializingE2E];
export const Building = () => [frames.BuildingE2E];
export const Uploading = () => [frames.UploadingE2E];
export const Verifying = () => [frames.VerifyingE2E];
export const Snapshotting = () => [frames.SnapshottingE2E];
export const Passed = () => [frames.PassedE2E, StorybookPrepared(), BuildPassed()];
export const ChangesFound = () => [
  frames.ChangesFoundE2E,
  StorybookPrepared(),
  BuildHasChangesNotOnboarding(),
];
export const FirstBuild = () => [frames.FirstBuildE2E, StorybookPrepared(), FirstBuildPassed()];
export const Published = () => [frames.PublishedE2E, StorybookPrepared()];
