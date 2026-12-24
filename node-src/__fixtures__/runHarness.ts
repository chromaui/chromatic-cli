/**
 * The state and helpers `node-src/index.*.test.ts` files share: what the fake index last received,
 * the mocked functions tests steer, and the context a run starts from. Importing it registers the
 * hooks that reset them around each test. Import `./runMocks` first, so these see the mocks.
 */
import { execa as execaDefault } from 'execa';
import fetchDefault from 'node-fetch';
import { afterEach, beforeEach, vi } from 'vitest';

import type { RestorePoint, Sha } from '../git';
import * as git from '../git';
import getEnvironment from '../lib/getEnvironment';
import parseArguments from '../lib/parseArguments';
import TestLogger from '../lib/testLogger';
import { uploadFiles } from '../lib/uploadFiles';
import { Context } from '../types';

export let announcedBuild;
export let publishedBuild;
export let uploadedHashes;
export let mockBuildFeatures;

vi.useFakeTimers();

afterEach(() => {
  vi.clearAllTimers();
  vi.clearAllMocks();
});

beforeEach(() => {
  mockBuildFeatures = {
    features: { uiTests: true, uiReview: true },
    wasLimited: false,
  };
});

export const execa = vi.mocked(execaDefault);
export const fetch = vi.mocked(fetchDefault);
export const upload = vi.mocked(uploadFiles);

// The fake index's answer to each GraphQL operation, keyed by a name the query contains. The mock
// answers with the first one the query matches.
export const fakeIndexResponseByOperation: Record<
  string,
  (variables: Record<string, any>) => unknown
> = {
  CreateAppTokenMutation: () => ({ data: { appToken: 'token' } }),
  CreateCLITokenMutation: () => ({ data: { cliToken: 'token' } }),
  CLIAppInfo: () => ({ data: { app: { features: { isReactNativeApp: false } } } }),
  AnnounceBuildMutation: (variables) => {
    announcedBuild = variables.input;
    return {
      data: {
        announceBuild: {
          id: 'build-id',
          number: 1,
          status: 'ANNOUNCED',
          app: {
            turboSnapAvailability: 'APPLIED',
          },
        },
      },
    };
  },
  PublishBuildMutation: (variables) => {
    publishedBuild = {
      id: variables.id,
      ...variables.input,
      storybookUrl: 'https://5d67dc0374b2e300209c41e7-pfkaemtlit.chromatic.com/',
    };
    return {
      data: {
        publishBuild: {
          status: 'PUBLISHED',
          storybookUrl: 'https://5d67dc0374b2e300209c41e7-pfkaemtlit.chromatic.com/',
        },
      },
    };
  },
  StartedBuildQuery: () => ({
    data: {
      app: {
        build: {
          startedAt: Date.now(),
        },
      },
    },
  }),
  VerifyBuildQuery: () => ({
    data: {
      app: {
        build: {
          number: 1,
          status: 'IN_PROGRESS',
          specCount: 1,
          componentCount: 1,
          storybookUrl: 'https://5d67dc0374b2e300209c41e7-pfkaemtlit.chromatic.com/',
          webUrl: 'http://test.com',
          ...mockBuildFeatures,
          app: {
            account: {
              billingUrl: 'https://foo.bar',
              exceededThreshold: false,
              paymentRequired: false,
              setupUrl: 'https://setup.com',
            },
          },
          tests: [
            {
              spec: { name: 'name', component: { displayName: 'component' } },
              parameters: { viewport: 320, viewportIsDefault: false },
              mode: { name: '320px' },
            },
          ],
          startedAt: Date.now(),
        },
      },
    },
  }),
  SnapshotBuildQuery: () => ({
    data: {
      app: { build: { status: 'PENDING', changeCount: 1, completedAt: 12_345 } },
    },
  }),
  FirstCommittedAtQuery: () => ({ data: { app: { firstBuild: { committedAt: undefined } } } }),
  HasBuildsWithCommitsQuery: () => ({ data: { app: { hasBuildsWithCommits: [] } } }),
  BaselineCommitsQuery: () => ({
    data: {
      app: {
        baselineBuilds: [
          {
            id: 'build-id',
            number: 1,
            status: 'PASSED',
            commit: 'ba5e11', // A SHA, so the CLI diffs against it rather than looking for a replacement
            committedAt: 1234,
            completedAt: 12_345,
            changeCount: 1,
          },
        ],
      },
    },
  }),
  UploadBuildMutation: (variables) => uploadTargetsResponse('uploadBuild', variables),
  UploadMetadataMutation: (variables) => uploadTargetsResponse('uploadMetadata', variables),
  BuildUploadHashes: (variables) => {
    uploadedHashes = variables.input;
    return { data: { buildUploadHashes: { build: { turboSnapStatus: undefined } } } };
  },
  SkipBuildMutation: () => ({
    data: {
      skipBuild: true,
    },
  }),
  LastBuildQuery: () => ({
    data: {
      app: {
        isOnboarding: true,
      },
    },
  }),
};

function uploadTargetsResponse(
  key: 'uploadBuild' | 'uploadMetadata',
  variables: Record<string, any>
) {
  const contentTypes = {
    html: 'text/html',
    js: 'text/javascript',
    json: 'application/json',
    log: 'text/plain',
    ts: 'text/typescript',
    tsx: 'text/typescript',
  };
  // With --zip, the index also hands out a zip target and adds its sentinel to the list.
  const zipSentinelUrl = 'https://s3.amazonaws.com/upload/.chromatic/unpacked.txt?sig';
  return {
    data: {
      [key]: {
        info: {
          sentinelUrls: variables.zip ? [zipSentinelUrl] : [],
          targets: variables.files.map(({ filePath }) => ({
            contentType: contentTypes[filePath.split('.').at(-1)],
            fileKey: '',
            filePath,
            formAction: 'https://s3.amazonaws.com',
            formFields: {},
          })),
          ...(variables.zip && {
            zipTarget: {
              contentType: 'application/zip',
              fileKey: '',
              filePath: 'storybook.zip',
              formAction: 'https://s3.amazonaws.com/zip',
              formFields: {},
              sentinelUrl: zipSentinelUrl,
            },
          }),
        },
        userErrors: [],
      },
    },
  };
}

export const getCommit = vi.mocked(git.getCommit);
export const getBranch = vi.mocked(git.getBranch);
export const getSlug = vi.mocked(git.getSlug);
const isClean = vi.mocked(git.isWorkspaceClean);
const isUpToDate = vi.mocked(git.isUpToDate);
const findMergeBase = vi.mocked(git.findMergeBase);
export const checkoutMergeBase = vi.mocked(git.checkoutMergeBase);
export const restoreWorkspace = vi.mocked(git.restoreWorkspace);

let processEnvironment;
beforeEach(() => {
  processEnvironment = process.env;
  process.env = {
    DISABLE_LOGGING: 'true',
    CHROMATIC_PROJECT_TOKEN: undefined,
  };
  uploadedHashes = undefined;
  execa.mockReset();
  execa.mockResolvedValue({ all: '1.2.3' } as any);
  getCommit.mockResolvedValue({
    commit: 'commit',
    committedAt: 1234,
    committerEmail: 'test@test.com',
    committerName: 'tester',
  });
  getBranch.mockResolvedValue('branch');
  getSlug.mockResolvedValue('user/repo');
  isClean.mockResolvedValue(true);
  isUpToDate.mockResolvedValue(true);
  findMergeBase.mockResolvedValue('mergebasesha' as Sha);
  checkoutMergeBase.mockResolvedValue({ branch: 'feature' } as RestorePoint);
  restoreWorkspace.mockResolvedValue();
});
afterEach(() => {
  process.env = processEnvironment;
});

export const getContext = (argv: string[]): Context & { testLogger: TestLogger } => {
  const testLogger = new TestLogger();
  const parsed = parseArguments(argv);
  return {
    env: getEnvironment(),
    log: testLogger,
    testLogger,
    sessionId: ':sessionId',
    packageJson: {
      scripts: {
        storybook: 'start-storybook -p 1337',
        otherStorybook: 'start-storybook -p 7070',
        notStorybook: 'lint',
        'build-storybook': 'build-storybook',
        otherBuildStorybook: 'build-storybook',
      },
    },
    packagePath: '',
    statsPath: 'preview-stats.json',
    options: {},
    ...parsed,
    // parseArguments returns the one package.json object every test shares, so a test that sets
    // `ctx.pkg.version` would leak that version into later tests in its file.
    pkg: { ...parsed.pkg },
  } as any;
};
