/**
 * The helpers `node-src/tasks/upload.*.test.ts` files share to run the upload step against a mocked
 * client and S3. Importing it registers the hook that restores mocks and timers after each test. A
 * test file mocks `fs` and `../lib/compress` itself, so the mocked functions here are those mocks.
 */
import { createReadStream } from 'fs';
import { afterEach, vi } from 'vitest';

import makeZipFile from '../../lib/compress';
import TestLogger from '../../lib/testLogger';
import { uploadStep } from '../upload';

const applyUploadOutput = uploadStep.applyOutput;
const extractUploadInput = uploadStep.extractInput;
const uploadProject = uploadStep.run;

export const makeZipFileMock = vi.mocked(makeZipFile);
export const createReadStreamMock = vi.mocked(createReadStream);

export const environment = { CHROMATIC_RETRIES: 2, CHROMATIC_OUTPUT_INTERVAL: 0 };
export const log = new TestLogger();
export const http = { fetch: vi.fn() };

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// The deps the render engine's `buildDeps` takes from ctx, plus the given reporter.
export const depsFor = (ctx: any, report: any = vi.fn()) =>
  ({
    log: ctx.log,
    client: ctx.client,
    http: ctx.http,
    env: ctx.env,
    options: ctx.options,
    report,
  }) as any;

// Drive uploadProject the way the render engine would: build input from ctx, fan progress reports
// out to experimental_onTaskProgress (as makeReporter does), and fold a continue result back onto
// ctx via applyUploadOutput.
export const runUpload = async (ctx: any) => {
  const report = vi.fn((update: { progress?: unknown }) => {
    if (update.progress) {
      ctx.options.experimental_onTaskProgress?.({ ...ctx }, update.progress);
    }
  });
  const result = await uploadProject(depsFor(ctx, report), extractUploadInput(ctx));
  if (result.kind === 'continue') {
    applyUploadOutput(ctx, result.output);
  }
  return result;
};

// One uploadBuild batch with one file to upload and a zip target whose sentinel is the batch's last.
export const zipBatchResult = (index: number, sentinelUrls: string[]) => ({
  uploadBuild: {
    info: {
      sentinelUrls,
      targets: [
        {
          contentType: 'application/javascript',
          filePath: `${index}.js`,
          formAction: `https://s3.amazonaws.com/presigned?${index}.js`,
          formFields: {},
        },
      ],
      zipTarget: {
        contentType: 'application/zip',
        filePath: 'storybook.zip',
        formAction: 'https://s3.amazonaws.com/presigned?storybook.zip',
        formFields: {},
        sentinelUrl: sentinelUrls.at(-1),
      },
    },
    userErrors: [],
  },
});
