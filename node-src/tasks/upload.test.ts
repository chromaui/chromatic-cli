/* eslint-disable max-lines */
import * as Sentry from '@sentry/node';
import { createReadStream } from 'fs';
import { FormData } from 'node-fetch';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HTTPClientError } from '../io/httpClient';
import makeZipFile from '../lib/compress';
import TestLogger from '../lib/testLogger';
import { runSteps } from '../renderer/steps';
import buildFullyTurboSnapped from '../ui/messages/info/buildFullyTurboSnapped';
import { uploadStep } from './upload';

const applyUploadOutput = uploadStep.applyOutput;
const extractUploadInput = uploadStep.extractInput;
const uploadProject = uploadStep.run;

vi.mock('@sentry/node');
vi.mock('form-data');
vi.mock('fs');
vi.mock('../lib/compress');

vi.mock('../lib/fileReaderBlob', () => ({
  // eslint-disable-next-line @typescript-eslint/no-extraneous-class
  FileReaderBlob: class {
    constructor(_path: string, length: number, onProgress: (delta: number) => void) {
      onProgress(length / 2);
      onProgress(length / 2);
    }
  },
}));

const makeZipFileMock = vi.mocked(makeZipFile);
const createReadStreamMock = vi.mocked(createReadStream);

const environment = { CHROMATIC_RETRIES: 2, CHROMATIC_OUTPUT_INTERVAL: 0 };
const log = new TestLogger();
const http = { fetch: vi.fn() };

afterEach(() => {
  vi.restoreAllMocks();
});

// The deps the render engine's `buildDeps` takes from ctx, plus the given reporter.
const depsFor = (ctx: any, report: any = vi.fn()) =>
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
const runUpload = async (ctx: any) => {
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
const zipBatchResult = (index: number, sentinelUrls: string[]) => ({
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

describe('uploadProject', () => {
  it('retrieves the upload locations and uploads the files', async () => {
    const client = { runQuery: vi.fn() };
    client.runQuery.mockReturnValue({
      uploadBuild: {
        info: {
          sentinelUrls: [],
          targets: [
            {
              contentType: 'text/html',
              filePath: 'iframe.html',
              formAction: 'https://s3.amazonaws.com/presigned?iframe.html',
              formFields: {},
            },
            {
              contentType: 'text/html',
              filePath: 'index.html',
              formAction: 'https://s3.amazonaws.com/presigned?index.html',
              formFields: {},
            },
          ],
        },
        userErrors: [],
      },
    });

    createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
    http.fetch.mockReturnValue({ ok: true });

    const fileInfo = {
      lengths: [
        { knownAs: 'iframe.html', contentLength: 42 },
        { knownAs: 'index.html', contentLength: 42 },
      ],
      paths: ['iframe.html', 'index.html'],
      total: 84,
    };
    const ctx = {
      client,
      env: environment,
      log,
      http,
      sourceDir: '/static/',
      options: {},
      fileInfo,
      announcedBuild: { id: '1' },
    } as any;
    await runUpload(ctx);

    expect(client.runQuery).toHaveBeenCalledWith(expect.stringMatching(/UploadBuildMutation/), {
      buildId: '1',
      files: [
        { contentHash: undefined, contentLength: 42, filePath: 'iframe.html' },
        { contentHash: undefined, contentLength: 42, filePath: 'index.html' },
      ],
      turboSnapStatus: 'UNUSED',
    });
    expect(http.fetch).toHaveBeenCalledWith(
      'https://s3.amazonaws.com/presigned?iframe.html',
      expect.objectContaining({ body: expect.any(FormData), method: 'POST' }),
      { retries: 0 }
    );
    expect(http.fetch).toHaveBeenCalledWith(
      'https://s3.amazonaws.com/presigned?index.html',
      expect.objectContaining({ body: expect.any(FormData), method: 'POST' }),
      { retries: 0 }
    );
    expect(ctx.uploadedBytes).toBe(84);
    expect(ctx.uploadedFiles).toBe(2);
  });

  it.each([
    [
      'without a response, it prints the upload error',
      new Error('socket hang up'),
      'Socket hang up',
    ],
    [
      'with a response, it guesses the file changed',
      Object.assign(new Error('got 403/Forbidden'), { response: {} }),
      'The file may have been modified during the upload process.',
    ],
  ])(
    'fails with the file that did not upload, keeping the upload error as the cause; %s',
    async (_, uploadError, printed) => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue({
        uploadBuild: {
          info: {
            sentinelUrls: [],
            targets: [
              {
                contentType: 'text/html',
                filePath: 'index.html',
                formAction: 'https://s3.amazonaws.com/presigned?index.html',
                formFields: {},
              },
            ],
          },
          userErrors: [],
        },
      });
      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      const failingHttp = { fetch: vi.fn().mockRejectedValue(uploadError) };
      const uploadLog = new TestLogger();

      const ctx = {
        client,
        env: { ...environment, CHROMATIC_RETRIES: 0 },
        log: uploadLog,
        http: failingHttp,
        sourceDir: '/static/',
        options: {},
        fileInfo: {
          lengths: [{ knownAs: 'index.html', contentLength: 42 }],
          paths: ['index.html'],
          total: 42,
        },
        announcedBuild: { id: '1' },
      } as any;

      await expect(runUpload(ctx)).rejects.toMatchObject({
        message: 'Failed to upload /static/index.html',
        cause: uploadError,
      });
      expect(uploadLog.errors[0]).toContain(printed);
    }
  );

  it('calls experimental_onTaskProgress with progress', async () => {
    const client = { runQuery: vi.fn() };
    client.runQuery.mockReturnValue({
      uploadBuild: {
        info: {
          sentinelUrls: [],
          targets: [
            {
              contentType: 'text/html',
              filePath: 'iframe.html',
              formAction: 'https://s3.amazonaws.com/presigned?iframe.html',
              formFields: {},
            },
            {
              contentType: 'text/html',
              filePath: 'index.html',
              formAction: 'https://s3.amazonaws.com/presigned?index.html',
              formFields: {},
            },
          ],
        },
        userErrors: [],
      },
    });

    createReadStreamMock.mockReturnValue({ pipe: vi.fn((x) => x) } as any);
    http.fetch.mockReturnValue({ ok: true });

    const fileInfo = {
      lengths: [
        { knownAs: 'iframe.html', contentLength: 42 },
        { knownAs: 'index.html', contentLength: 42 },
      ],
      paths: ['iframe.html', 'index.html'],
      total: 84,
    };
    const ctx = {
      client,
      env: environment,
      log,
      http,
      sourceDir: '/static/',
      options: { experimental_onTaskProgress: vi.fn() },
      fileInfo,
      announcedBuild: { id: '1' },
    } as any;
    await runUpload(ctx);

    expect(ctx.options.experimental_onTaskProgress).toHaveBeenCalledTimes(4);
    expect(ctx.options.experimental_onTaskProgress).toHaveBeenCalledWith(expect.any(Object), {
      progress: 21,
      total: 84,
      unit: 'bytes',
    });
    expect(ctx.options.experimental_onTaskProgress).toHaveBeenCalledWith(expect.any(Object), {
      progress: 42,
      total: 84,
      unit: 'bytes',
    });
    expect(ctx.options.experimental_onTaskProgress).toHaveBeenCalledWith(expect.any(Object), {
      progress: 63,
      total: 84,
      unit: 'bytes',
    });
    expect(ctx.options.experimental_onTaskProgress).toHaveBeenCalledWith(expect.any(Object), {
      progress: 84,
      total: 84,
      unit: 'bytes',
    });
  });

  it('batches calls to uploadBuild mutation', async () => {
    const client = { runQuery: vi.fn() };
    client.runQuery.mockReturnValueOnce({
      uploadBuild: {
        info: {
          sentinelUrls: [],
          targets: Array.from({ length: 1000 }, (_, index) => ({
            contentType: 'application/javascript',
            filePath: `${index}.js`,
            formAction: `https://s3.amazonaws.com/presigned?${index}.js`,
            formFields: {},
          })),
        },
        userErrors: [],
      },
    });
    client.runQuery.mockReturnValueOnce({
      uploadBuild: {
        info: {
          sentinelUrls: [],
          targets: [
            {
              contentType: 'application/javascript',
              filePath: `1000.js`,
              formAction: `https://s3.amazonaws.com/presigned?1000.js`,
              formFields: {},
            },
          ],
        },
        userErrors: [],
      },
    });

    createReadStreamMock.mockReturnValue({ pipe: vi.fn((x) => x) } as any);
    http.fetch.mockReturnValue({ ok: true });

    const fileInfo = {
      lengths: Array.from({ length: 1001 }, (_, index) => ({
        knownAs: `${index}.js`,
        contentLength: index,
      })),
      paths: Array.from({ length: 1001 }, (_, index) => `${index}.js`),
      total: Array.from({ length: 1001 }, (_, index) => index).reduce((a, v) => a + v),
    };
    const ctx = {
      client,
      env: environment,
      log,
      http,
      sourceDir: '/static/',
      options: {},
      fileInfo,
      announcedBuild: { id: '1' },
    } as any;
    await runUpload(ctx);

    expect(client.runQuery).toHaveBeenCalledTimes(2);
    expect(client.runQuery).toHaveBeenCalledWith(expect.stringMatching(/UploadBuildMutation/), {
      buildId: '1',
      files: Array.from({ length: 1000 }, (_, index) => ({
        contentHash: undefined,
        contentLength: index,
        filePath: `${index}.js`,
      })),
      turboSnapStatus: 'UNUSED',
    });
    expect(client.runQuery).toHaveBeenCalledWith(expect.stringMatching(/UploadBuildMutation/), {
      buildId: '1',
      files: [{ contentHash: undefined, contentLength: 1000, filePath: `1000.js` }], // 0-based index makes this file #1001
      turboSnapStatus: 'UNUSED',
    });

    expect(http.fetch).toHaveBeenCalledWith(
      'https://s3.amazonaws.com/presigned?0.js',
      expect.objectContaining({ body: expect.any(FormData), method: 'POST' }),
      expect.objectContaining({ retries: 0 })
    );
    expect(http.fetch).toHaveBeenCalledWith(
      'https://s3.amazonaws.com/presigned?1.js',
      expect.objectContaining({ body: expect.any(FormData), method: 'POST' }),
      expect.objectContaining({ retries: 0 })
    );
    expect(http.fetch).toHaveBeenCalledWith(
      'https://s3.amazonaws.com/presigned?999.js',
      expect.objectContaining({ body: expect.any(FormData), method: 'POST' }),
      expect.objectContaining({ retries: 0 })
    );
    expect(http.fetch).toHaveBeenCalledWith(
      'https://s3.amazonaws.com/presigned?1000.js',
      expect.objectContaining({ body: expect.any(FormData), method: 'POST' }),
      expect.objectContaining({ retries: 0 })
    );
    expect(ctx.uploadedBytes).toBe(500_500);
    expect(ctx.uploadedFiles).toBe(1001);
  });

  describe('TurboSnap', () => {
    const targetsResponse = {
      uploadBuild: {
        info: {
          sentinelUrls: [],
          targets: [
            {
              contentType: 'text/html',
              filePath: 'index.html',
              formAction: 'https://s3.amazonaws.com/presigned?index.html',
              formFields: {},
            },
          ],
        },
        userErrors: [],
      },
    };

    const fileInfo = {
      lengths: [{ knownAs: 'index.html', contentLength: 42 }],
      paths: ['index.html'],
      total: 42,
    };

    it('sends the onlyStoryFiles list and an APPLIED status when TurboSnap ran', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue(targetsResponse);
      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true });

      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1' },
        turboSnap: {},
        onlyStoryFiles: ['src/Button.stories.js'],
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(expect.stringMatching(/UploadBuildMutation/), {
        buildId: '1',
        files: [{ contentHash: undefined, contentLength: 42, filePath: 'index.html' }],
        onlyStoryFiles: ['src/Button.stories.js'],
        turboSnapStatus: 'APPLIED',
      });
    });

    it('does not send onlyStoryFiles when TurboSnap did not run', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue(targetsResponse);
      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true });

      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        // onlyStoryFiles passed via the --only-story-files flag rather than computed by TurboSnap
        options: { onlyStoryFiles: ['src/Button.stories.js'] },
        fileInfo,
        announcedBuild: { id: '1' },
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(expect.stringMatching(/UploadBuildMutation/), {
        buildId: '1',
        files: [{ contentHash: undefined, contentLength: 42, filePath: 'index.html' }],
        turboSnapStatus: 'UNUSED',
      });
    });

    it('halts the pipeline without uploading when the build is SKIPPED, carrying the queried build fields', async () => {
      // In the case of a bypassed build, we query for all the information counts to return to the CLI/Action caller.
      const skippedBuild = {
        webUrl: 'https://www.chromatic.com/build?appId=abc&number=96',
        specCount: 5,
        componentCount: 3,
        testCount: 5,
        changeCount: 0,
        errorCount: 0,
        actualTestCount: 0,
        interactionTestFailuresCount: 0,
        actualCaptureCount: 0,
        inheritedCaptureCount: 12,
      };
      const client = { runQuery: vi.fn() };
      client.runQuery
        .mockResolvedValueOnce({
          uploadBuild: { build: { id: '2', status: 'SKIPPED' }, userErrors: [] },
        })
        .mockResolvedValueOnce({ prepareBuild: true })
        .mockResolvedValueOnce({ app: { build: skippedBuild } });

      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1', number: 42, reportToken: 'report-token' },
        onlyStoryFiles: [],
      } as any;
      const result = await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(
        expect.stringMatching(/SkippedBuildQuery/),
        { number: 42 },
        { headers: { Authorization: 'Bearer report-token' } }
      );
      expect(result).toEqual({
        kind: 'partial',
        output: expect.objectContaining({ skippedByTurboSnap: true, skippedBuild }),
      });
      expect(http.fetch).not.toHaveBeenCalled();
    });

    it('still halts the pipeline with an undefined skippedBuild when the query throws', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery
        .mockResolvedValueOnce({
          uploadBuild: { build: { id: '2', status: 'SKIPPED' }, userErrors: [] },
        })
        .mockResolvedValueOnce({ prepareBuild: true })
        .mockRejectedValueOnce(new Error('skipped build query failed'));

      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1', number: 42, reportToken: 'report-token' },
        onlyStoryFiles: [],
      } as any;
      const result = await runUpload(ctx);

      expect(result).toEqual({
        kind: 'partial',
        output: expect.objectContaining({ skippedByTurboSnap: true, skippedBuild: undefined }),
      });
      expect(vi.mocked(Sentry.captureException)).toHaveBeenCalled();
      expect(http.fetch).not.toHaveBeenCalled(); // we're not checking for sentinel files
    });

    // A 2.0 bail can still be bypassed with the 1.0 list, so only an applied 2.0 gets the credit.
    it.each([
      { bailed: false, enabled: 'TurboSnap 2.0 enabled' },
      { bailed: true, enabled: 'TurboSnap enabled' },
    ])('logs that $enabled bypassed the build when SKIPPED', async ({ bailed, enabled }) => {
      const skipLogger = new TestLogger();
      const ancestorBuild = {
        status: 'PASSED',
        webUrl: 'https://www.chromatic.com/build?appId=abc&number=95',
        snapshotCount: 54,
      };
      const client = { runQuery: vi.fn() };
      client.runQuery.mockResolvedValue({
        uploadBuild: {
          build: { id: '2', status: 'SKIPPED', ancestorBuilds: [ancestorBuild] },
          userErrors: [],
        },
      });

      const ctx = {
        client,
        env: environment,
        log: skipLogger,
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1' },
        onlyStoryFiles: [],
        turboSnapOutcome: { mechanism: 'v2', bailed },
      } as any;
      await uploadProject(depsFor(ctx), extractUploadInput(ctx));

      const [bypassed] = vi.mocked(skipLogger.info).mock.calls[0];
      expect(bypassed.split('\n').map((line: string) => line.trim())).toEqual([
        `✔ ${enabled}`,
        'Bypassed 54 snapshots because no frontend files were changed.',
      ]);
      expect(skipLogger.info).toHaveBeenCalledWith(buildFullyTurboSnapped({ ancestorBuild }));
    });

    it('prepares the skipped build so stats carry over from its ancestor', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockResolvedValue({
        uploadBuild: { build: { id: '2', status: 'SKIPPED' }, userErrors: [] },
      });

      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        // Use a different build ID so we know it uses the ID from the `uploadBuild` mutation
        announcedBuild: { id: '1' },
        onlyStoryFiles: [],
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(
        expect.stringMatching(/PrepareBuild/),
        { buildId: '2', runtimeSpecs: [], skipped: true },
        { retries: 3 }
      );
    });

    it('still skips and reports to Sentry when preparing the skipped build fails', async () => {
      const error = new Error('prepare failed');
      const skipLogger = new TestLogger();
      const client = { runQuery: vi.fn() };
      client.runQuery
        .mockResolvedValueOnce({
          uploadBuild: { build: { id: '2', status: 'SKIPPED' }, userErrors: [] },
        })
        .mockRejectedValueOnce(error);

      const ctx = {
        client,
        env: environment,
        log: skipLogger,
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1' },
        onlyStoryFiles: [],
      } as any;
      const result = await runUpload(ctx);

      expect(result).toMatchObject({ kind: 'partial', output: { skippedByTurboSnap: true } });
      expect(skipLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to prepare skipped build 2'),
        error
      );
      expect(vi.mocked(Sentry.captureException)).toHaveBeenCalledWith(error);
      expect(http.fetch).not.toHaveBeenCalled();
    });

    it('does not prepare the build when it is not skipped', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue(targetsResponse);
      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true });

      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1' },
        onlyStoryFiles: [],
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).not.toHaveBeenCalledWith(
        expect.stringMatching(/PrepareBuild/),
        expect.anything(),
        expect.anything()
      );
    });
  });

  describe('with file hashes', () => {
    it('retrieves file upload locations and uploads only returned targets', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue({
        uploadBuild: {
          info: {
            sentinelUrls: [],
            targets: [
              {
                contentType: 'text/html',
                filePath: 'index.html',
                formAction: 'https://s3.amazonaws.com/presigned?index.html',
                formFields: {},
              },
            ],
          },
          userErrors: [],
        },
      });

      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true });

      const fileInfo = {
        lengths: [
          { knownAs: 'iframe.html', contentLength: 42 },
          { knownAs: 'index.html', contentLength: 42 },
        ],
        hashes: { 'iframe.html': 'iframe', 'index.html': 'index' },
        paths: ['iframe.html', 'index.html'],
        total: 84,
      };
      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        options: { zip: false },
        fileInfo,
        announcedBuild: { id: '1' },
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(expect.stringMatching(/UploadBuildMutation/), {
        buildId: '1',
        files: [
          { contentHash: 'iframe', contentLength: 42, filePath: 'iframe.html' },
          { contentHash: 'index', contentLength: 42, filePath: 'index.html' },
        ],
        zip: false,
        turboSnapStatus: 'UNUSED',
      });
      expect(http.fetch).not.toHaveBeenCalledWith(
        'https://s3.amazonaws.com/presigned?iframe.html',
        expect.anything(),
        expect.anything()
      );
      expect(http.fetch).toHaveBeenCalledWith(
        'https://s3.amazonaws.com/presigned?index.html',
        expect.objectContaining({ body: expect.any(FormData), method: 'POST' }),
        { retries: 0 }
      );
      expect(ctx.uploadedBytes).toBe(42);
      expect(ctx.uploadedFiles).toBe(1);
    });
  });

  describe('with zip', () => {
    it('retrieves the upload location, adds the files to an archive and uploads it', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue({
        uploadBuild: {
          info: {
            sentinelUrls: ['https://asdqwe.chromatic.com/sentinel.txt'],
            targets: [
              {
                contentType: 'text/html',
                filePath: 'iframe.html',
                formAction: 'https://s3.amazonaws.com/presigned?iframe.html',
                formFields: {},
              },
              {
                contentType: 'text/html',
                filePath: 'index.html',
                formAction: 'https://s3.amazonaws.com/presigned?index.html',
                formFields: {},
              },
            ],
            zipTarget: {
              contentType: 'application/zip',
              filePath: 'storybook.zip',
              formAction: 'https://s3.amazonaws.com/presigned?storybook.zip',
              formFields: {},
              sentinelUrl: 'https://asdqwe.chromatic.com/sentinel.txt',
            },
          },
          userErrors: [],
        },
      });

      makeZipFileMock.mockReturnValue(Promise.resolve({ path: 'storybook.zip', size: 80 }));
      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true, text: () => Promise.resolve('OK') });

      const fileInfo = {
        lengths: [
          { knownAs: 'iframe.html', contentLength: 42 },
          { knownAs: 'index.html', contentLength: 42 },
        ],
        paths: ['iframe.html', 'index.html'],
        total: 84,
      };
      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        options: { zip: true },
        fileInfo,
        announcedBuild: { id: '1' },
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(expect.stringMatching(/UploadBuildMutation/), {
        buildId: '1',
        files: [
          { contentHash: undefined, contentLength: 42, filePath: 'iframe.html' },
          { contentHash: undefined, contentLength: 42, filePath: 'index.html' },
        ],
        zip: true,
        turboSnapStatus: 'UNUSED',
      });
      expect(http.fetch).toHaveBeenCalledWith(
        'https://s3.amazonaws.com/presigned?storybook.zip',
        expect.objectContaining({ body: expect.any(FormData), method: 'POST' }),
        { retries: 0 }
      );
      expect(http.fetch).not.toHaveBeenCalledWith(
        'https://s3.amazonaws.com/presigned?iframe.html',
        expect.anything(),
        expect.anything()
      );
      expect(http.fetch).not.toHaveBeenCalledWith(
        'https://s3.amazonaws.com/presigned?iframe.html',
        expect.anything(),
        expect.anything()
      );
      // An uploaded zip still has to be unpacked before the build can go on.
      expect(http.fetch).toHaveBeenCalledWith(
        'https://asdqwe.chromatic.com/sentinel.txt',
        expect.anything(),
        expect.anything()
      );
      expect(ctx.uploadedBytes).toBe(80);
      expect(ctx.uploadedFiles).toBe(2);
    });

    it('handles zipTarget being undefined', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValueOnce({
        uploadBuild: {
          info: {
            sentinelUrls: [],
            targets: Array.from({ length: 1000 }, (_, target) => ({
              contentType: 'application/javascript',
              filePath: `${target}.js`,
              formAction: `https://s3.amazonaws.com/presigned?${target}.js`,
              formFields: {},
            })),
            zipTarget: {
              contentType: 'application/zip',
              filePath: 'storybook.zip',
              formAction: 'https://s3.amazonaws.com/presigned?storybook.zip',
              formFields: {},
            },
          },
          userErrors: [],
        },
      });
      client.runQuery.mockReturnValueOnce({
        uploadBuild: {
          info: {
            sentinelUrls: [],
            targets: [
              {
                contentType: 'application/javascript',
                filePath: `1000.js`,
                formAction: `https://s3.amazonaws.com/presigned?1000.js`,
                formFields: {},
              },
            ],
            zipTarget: undefined,
          },
          userErrors: [],
        },
      });

      makeZipFileMock.mockReturnValue(Promise.resolve({ path: 'storybook.zip', size: 80 }));
      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true, text: () => Promise.resolve('OK') });

      const fileInfo = {
        lengths: Array.from({ length: 1001 }, (_, index) => ({
          knownAs: `${index}.js`,
          contentLength: index,
        })),
        paths: Array.from({ length: 1001 }, (_, index) => `${index}.js`),
        total: Array.from({ length: 1001 }, (_, index) => index).reduce((a, v) => a + v),
      };
      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        options: { zip: true },
        fileInfo,
        announcedBuild: { id: '1' },
      } as any;
      await runUpload(ctx);

      expect(http.fetch).toHaveBeenCalledWith(
        'https://s3.amazonaws.com/presigned?storybook.zip',
        expect.objectContaining({ body: expect.any(FormData), method: 'POST' }),
        { retries: 0 }
      );
      expect(http.fetch).not.toHaveBeenCalledWith(
        'https://s3.amazonaws.com/presigned?0.js',
        expect.anything(),
        expect.anything()
      );
      expect(http.fetch).not.toHaveBeenCalledWith(
        'https://s3.amazonaws.com/presigned?1000.js',
        expect.anything(),
        expect.anything()
      );
    });

    it('stops waiting on the zip sentinel when the zip upload falls back to files', async () => {
      vi.useFakeTimers();
      const sentinelBase = 'https://chromatic-builds.s3.amazonaws.com/app-upload/.chromatic';
      const copySentinel = `${sentinelBase}/files-copied.1.txt?sig=1`;
      // Each batch signs its own zip sentinel URL. The names are arbitrary, so matching the file
      // name instead of the URL the index gives fails.
      const zipSentinels = [
        `${sentinelBase}/unpacked-a.txt?sig=1`,
        `${sentinelBase}/unpacked-b.txt?sig=2`,
      ];
      const client = { runQuery: vi.fn() };
      // Answers every call, so a retry of the whole upload shows up as extra calls.
      client.runQuery.mockImplementation(async (_query, { files }) =>
        files[0].filePath === '0.js'
          ? zipBatchResult(0, [copySentinel, zipSentinels[0]])
          : zipBatchResult(1000, [zipSentinels[1]])
      );

      makeZipFileMock.mockReturnValue(Promise.resolve({ path: 'storybook.zip', size: 80 }));
      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockImplementation(async (url: string) => {
        if (url.endsWith('storybook.zip')) throw new Error('Request Entity Too Large');
        // No zip was uploaded, so nothing writes its sentinel.
        if (zipSentinels.includes(url)) {
          throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
        }
        return { ok: true, text: () => Promise.resolve('OK') };
      });

      const ctx = {
        client,
        env: { ...environment, CHROMATIC_RETRIES: 0 },
        log: new TestLogger(),
        http,
        sourceDir: '/static/',
        options: { zip: true },
        fileInfo: {
          lengths: Array.from({ length: 1001 }, (_, index) => ({
            knownAs: `${index}.js`,
            contentLength: 42,
          })),
          paths: Array.from({ length: 1001 }, (_, index) => `${index}.js`),
        },
        announcedBuild: { id: '1' },
      } as any;
      const result = runUpload(ctx).finally(() => vi.useRealTimers());
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

      expect(await result).toMatchObject({ kind: 'continue' });
      expect(client.runQuery).toHaveBeenCalledTimes(2);
      // The mock answers whatever the query asks for, so check that it asks for the URL.
      expect(client.runQuery.mock.calls[0][0]).toMatch(/zipTarget \{[^}]*\bsentinelUrl\b/);
      const fetched = http.fetch.mock.calls.map(([url]) => url);
      expect(fetched.filter((url) => zipSentinels.includes(url))).toEqual([]);
      expect(fetched).toContain(copySentinel);
      expect(fetched).toContain('https://s3.amazonaws.com/presigned?1000.js');
      expect(ctx.uploadedFiles).toBe(2);
    });
  });

  describe('React Native bundle filtering', () => {
    it('filters out storybook.app files when only android browser is specified', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue({
        uploadBuild: {
          info: {
            sentinelUrls: [],
            targets: [
              {
                contentType: 'application/vnd.android.package-archive',
                filePath: 'storybook.apk',
                formAction: 'https://s3.amazonaws.com/presigned?storybook.apk',
                formFields: {},
              },
              {
                contentType: 'application/json',
                filePath: 'manifest.json',
                formAction: 'https://s3.amazonaws.com/presigned?manifest.json',
                formFields: {},
              },
            ],
          },
          userErrors: [],
        },
      });

      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true });

      const fileInfo = {
        lengths: [
          { knownAs: 'storybook.apk', contentLength: 1000 },
          { knownAs: 'storybook.app/modules.json', contentLength: 500 },
          { knownAs: 'manifest.json', contentLength: 100 },
        ],
        paths: ['storybook.apk', 'storybook.app/modules.json', 'manifest.json'],
        total: 1600,
      };
      const ctx = {
        client,
        env: environment,
        log: new TestLogger(),
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1', browsers: ['android'] },
        isReactNativeApp: true,
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(
        expect.stringMatching(/UploadBuildMutation/),
        expect.objectContaining({
          files: [
            { contentHash: undefined, contentLength: 1000, filePath: 'storybook.apk' },
            { contentHash: undefined, contentLength: 100, filePath: 'manifest.json' },
          ],
        })
      );
    });

    it('filters out storybook.apk when only ios browser is specified', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue({
        uploadBuild: {
          info: {
            sentinelUrls: [],
            targets: [
              {
                contentType: 'application/octet-stream',
                filePath: 'storybook.app/modules.json',
                formAction: 'https://s3.amazonaws.com/presigned?storybook.app/modules.json',
                formFields: {},
              },
              {
                contentType: 'application/json',
                filePath: 'manifest.json',
                formAction: 'https://s3.amazonaws.com/presigned?manifest.json',
                formFields: {},
              },
            ],
          },
          userErrors: [],
        },
      });

      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true });

      const fileInfo = {
        lengths: [
          { knownAs: 'storybook.apk', contentLength: 1000 },
          { knownAs: 'storybook.app/modules.json', contentLength: 500 },
          { knownAs: 'manifest.json', contentLength: 100 },
        ],
        paths: ['storybook.apk', 'storybook.app/modules.json', 'manifest.json'],
        total: 1600,
      };
      const ctx = {
        client,
        env: environment,
        log: new TestLogger(),
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1', browsers: ['ios'] },
        isReactNativeApp: true,
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(
        expect.stringMatching(/UploadBuildMutation/),
        expect.objectContaining({
          files: [
            { contentHash: undefined, contentLength: 500, filePath: 'storybook.app/modules.json' },
            { contentHash: undefined, contentLength: 100, filePath: 'manifest.json' },
          ],
        })
      );
    });

    it('uploads all bundle files when both android and ios browsers are specified', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue({
        uploadBuild: {
          info: {
            sentinelUrls: [],
            targets: [
              {
                contentType: 'application/vnd.android.package-archive',
                filePath: 'storybook.apk',
                formAction: 'https://s3.amazonaws.com/presigned?storybook.apk',
                formFields: {},
              },
              {
                contentType: 'application/octet-stream',
                filePath: 'storybook.app/modules.json',
                formAction: 'https://s3.amazonaws.com/presigned?storybook.app/modules.json',
                formFields: {},
              },
              {
                contentType: 'application/json',
                filePath: 'manifest.json',
                formAction: 'https://s3.amazonaws.com/presigned?manifest.json',
                formFields: {},
              },
            ],
          },
          userErrors: [],
        },
      });

      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true });

      const fileInfo = {
        lengths: [
          { knownAs: 'storybook.apk', contentLength: 1000 },
          { knownAs: 'storybook.app/modules.json', contentLength: 500 },
          { knownAs: 'manifest.json', contentLength: 100 },
        ],
        paths: ['storybook.apk', 'storybook.app/modules.json', 'manifest.json'],
        total: 1600,
      };
      const ctx = {
        client,
        env: environment,
        log: new TestLogger(),
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1', browsers: ['android', 'ios'] },
        isReactNativeApp: true,
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(
        expect.stringMatching(/UploadBuildMutation/),
        expect.objectContaining({
          files: [
            { contentHash: undefined, contentLength: 1000, filePath: 'storybook.apk' },
            { contentHash: undefined, contentLength: 500, filePath: 'storybook.app/modules.json' },
            { contentHash: undefined, contentLength: 100, filePath: 'manifest.json' },
          ],
        })
      );
    });

    it('does not filter bundle files for non-React Native apps', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue({
        uploadBuild: {
          info: {
            sentinelUrls: [],
            targets: [
              {
                contentType: 'text/html',
                filePath: 'iframe.html',
                formAction: 'https://s3.amazonaws.com/presigned?iframe.html',
                formFields: {},
              },
              {
                contentType: 'text/html',
                filePath: 'index.html',
                formAction: 'https://s3.amazonaws.com/presigned?index.html',
                formFields: {},
              },
            ],
          },
          userErrors: [],
        },
      });

      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true });

      const fileInfo = {
        lengths: [
          { knownAs: 'iframe.html', contentLength: 42 },
          { knownAs: 'index.html', contentLength: 42 },
        ],
        paths: ['iframe.html', 'index.html'],
        total: 84,
      };
      const ctx = {
        client,
        env: environment,
        log: new TestLogger(),
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1' },
        isReactNativeApp: false,
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(
        expect.stringMatching(/UploadBuildMutation/),
        expect.objectContaining({
          files: [
            { contentHash: undefined, contentLength: 42, filePath: 'iframe.html' },
            { contentHash: undefined, contentLength: 42, filePath: 'index.html' },
          ],
        })
      );
    });

    it('filters out all bundle files when browser list is empty', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue({
        uploadBuild: {
          info: {
            sentinelUrls: [],
            targets: [
              {
                contentType: 'application/json',
                filePath: 'manifest.json',
                formAction: 'https://s3.amazonaws.com/presigned?manifest.json',
                formFields: {},
              },
            ],
          },
          userErrors: [],
        },
      });

      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true });

      const fileInfo = {
        lengths: [
          { knownAs: 'storybook.apk', contentLength: 1000 },
          { knownAs: 'storybook.app/modules.json', contentLength: 500 },
          { knownAs: 'manifest.json', contentLength: 100 },
        ],
        paths: ['storybook.apk', 'storybook.app/modules.json', 'manifest.json'],
        total: 1600,
      };
      const ctx = {
        client,
        env: environment,
        log: new TestLogger(),
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1', browsers: [] },
        isReactNativeApp: true,
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(
        expect.stringMatching(/UploadBuildMutation/),
        expect.objectContaining({
          files: [{ contentHash: undefined, contentLength: 100, filePath: 'manifest.json' }],
        })
      );
    });

    it('filters out files that are not storybook.apk/storybook.app/manifest.json', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue({
        uploadBuild: {
          info: {
            sentinelUrls: [],
            targets: [
              {
                contentType: 'application/vnd.android.package-archive',
                filePath: 'storybook.apk',
                formAction: 'https://s3.amazonaws.com/presigned?storybook.apk',
                formFields: {},
              },
              {
                contentType: 'application/octet-stream',
                filePath: 'storybook.app/modules.json',
                formAction: 'https://s3.amazonaws.com/presigned?storybook.app/modules.json',
                formFields: {},
              },
              {
                contentType: 'application/json',
                filePath: 'manifest.json',
                formAction: 'https://s3.amazonaws.com/presigned?manifest.json',
                formFields: {},
              },
            ],
          },
          userErrors: [],
        },
      });

      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true });

      const fileInfo = {
        lengths: [
          { knownAs: 'storybook.apk', contentLength: 1000 },
          { knownAs: 'sample.apk', contentLength: 1000 },
          { knownAs: 'storybook.app/modules.json', contentLength: 500 },
          { knownAs: 'sample.app/modules.json', contentLength: 500 },
          { knownAs: 'manifest.json', contentLength: 100 },
          { knownAs: 'iframe.html', contentLength: 100 },
        ],
        paths: [
          'storybook.apk',
          'sample.apk',
          'storybook.app/modules.json',
          'sample.app/modules.json',
          'manifest.json',
          'iframe.html',
        ],
        total: 3200,
      };
      const ctx = {
        client,
        env: environment,
        log: new TestLogger(),
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1', browsers: ['android', 'ios'] },
        isReactNativeApp: true,
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(
        expect.stringMatching(/UploadBuildMutation/),
        expect.objectContaining({
          files: [
            { contentHash: undefined, contentLength: 1000, filePath: 'storybook.apk' },
            { contentHash: undefined, contentLength: 500, filePath: 'storybook.app/modules.json' },
            { contentHash: undefined, contentLength: 100, filePath: 'manifest.json' },
          ],
        })
      );
    });
  });

  describe('deduplication fallback', () => {
    it('retries without hashes when sentinel wait fails, sending all files', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue({
        uploadBuild: {
          info: {
            sentinelUrls: ['https://asdqwe.chromatic.com/sentinel.txt'],
            targets: [
              {
                contentType: 'text/html',
                filePath: 'iframe.html',
                formAction: 'https://s3.amazonaws.com/presigned?iframe.html',
                formFields: {},
              },
              {
                contentType: 'text/html',
                filePath: 'index.html',
                formAction: 'https://s3.amazonaws.com/presigned?index.html',
                formFields: {},
              },
            ],
          },
          userErrors: [],
        },
      });

      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      // First sentinel check fails, second succeeds (after fallback re-upload)
      http.fetch
        .mockReturnValueOnce({ ok: true }) // iframe.html upload (first attempt)
        .mockReturnValueOnce({ ok: true }) // index.html upload (first attempt)
        .mockReturnValueOnce({ text: () => Promise.resolve('ERROR') }) // sentinel fails (not OK)
        .mockReturnValue({ ok: true, text: () => Promise.resolve('OK') }); // fallback uploads + sentinel

      const fileInfo = {
        lengths: [
          { knownAs: 'iframe.html', contentLength: 42 },
          { knownAs: 'index.html', contentLength: 42 },
        ],
        paths: ['iframe.html', 'index.html'],
        hashes: { 'iframe.html': 'hash1', 'index.html': 'hash2' },
        total: 84,
      };
      const ctx = {
        client,
        env: environment,
        log: new TestLogger(),
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1' },
      } as any;
      await runUpload(ctx);

      // First attempt uses hashes
      expect(client.runQuery).toHaveBeenNthCalledWith(
        1,
        expect.stringMatching(/UploadBuildMutation/),
        {
          buildId: '1',
          files: [
            { contentHash: 'hash1', contentLength: 42, filePath: 'iframe.html' },
            { contentHash: 'hash2', contentLength: 42, filePath: 'index.html' },
          ],
          turboSnapStatus: 'UNUSED',
        }
      );

      // Fallback attempt removes file deduplication hashes, causing all files to be re-uploaded
      expect(client.runQuery).toHaveBeenNthCalledWith(
        2,
        expect.stringMatching(/UploadBuildMutation/),
        {
          buildId: '1',
          files: [
            { contentHash: undefined, contentLength: 42, filePath: 'iframe.html' },
            { contentHash: undefined, contentLength: 42, filePath: 'index.html' },
          ],
          turboSnapStatus: 'UNUSED',
        }
      );

      expect(client.runQuery).toHaveBeenCalledTimes(2);
    });

    it('resets uploadedBytes and uploadedFiles before fallback retry', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue({
        uploadBuild: {
          info: {
            sentinelUrls: ['https://asdqwe.chromatic.com/sentinel.txt'],
            targets: [
              {
                contentType: 'text/html',
                filePath: 'iframe.html',
                formAction: 'https://s3.amazonaws.com/presigned?iframe.html',
                formFields: {},
              },
            ],
          },
          userErrors: [],
        },
      });

      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch
        .mockReturnValueOnce({ ok: true }) // iframe.html upload (first attempt)
        .mockReturnValueOnce({ text: () => Promise.resolve('ERROR') }) // sentinel fails (not OK)
        .mockReturnValue({ ok: true, text: () => Promise.resolve('OK') }); // fallback upload + sentinel

      const fileInfo = {
        lengths: [{ knownAs: 'iframe.html', contentLength: 42 }],
        paths: ['iframe.html'],
        hashes: { 'iframe.html': 'hash1' },
        total: 42,
      };
      const ctx = {
        client,
        env: environment,
        log: new TestLogger(),
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1' },
      } as any;
      await runUpload(ctx);

      // After fallback completes, counts reflect the retry upload only
      expect(ctx.uploadedFiles).toBe(1);
      expect(ctx.uploadedBytes).toBe(42);
    });

    it('fails as a user error without retrying when the index rejects the files', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue({
        uploadBuild: {
          userErrors: [
            {
              __typename: 'MaxFileCountExceededError',
              message: 'Too many files',
              maxFileCount: 1,
              fileCount: 2,
            },
          ],
        },
      });

      const ctx = {
        client,
        env: environment,
        log: new TestLogger(),
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo: {
          lengths: [
            { knownAs: 'iframe.html', contentLength: 42 },
            { knownAs: 'index.html', contentLength: 42 },
          ],
          paths: ['iframe.html', 'index.html'],
          hashes: { 'iframe.html': 'hash1', 'index.html': 'hash2' },
          total: 84,
        },
        announcedBuild: { id: '1' },
      } as any;

      await expect(runUpload(ctx)).rejects.toMatchObject({
        name: 'TaskFailure',
        exitCode: 255,
        userError: true,
      });
      expect(client.runQuery).toHaveBeenCalledTimes(1);
      expect(ctx.log.errors).toEqual([
        expect.stringContaining('Attempted to upload too many files'),
      ]);
      expect(ctx.log.warnings).toEqual([]);
    });
  });
});

describe('sentinel handling', () => {
  it.each([
    ['a dropped connection', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })],
    [
      'an S3 500',
      Object.assign(new Error('got 500'), {
        response: { status: 500, text: () => Promise.resolve('') },
      }),
    ],
    [
      'an S3 503',
      Object.assign(new Error('got 503'), {
        response: { status: 503, text: () => Promise.resolve('') },
      }),
    ],
  ])('polls the sentinel again after %s instead of uploading again', async (_, error) => {
    vi.useFakeTimers();
    const sentinelUrl = 'https://asdqwe.chromatic.com/sentinel.txt';
    const client = { runQuery: vi.fn() };
    client.runQuery.mockReturnValue({
      uploadBuild: {
        info: {
          sentinelUrls: [sentinelUrl],
          targets: [
            {
              contentType: 'text/html',
              filePath: 'index.html',
              formAction: 'https://s3.amazonaws.com/presigned?index.html',
              formFields: {},
            },
          ],
        },
        userErrors: [],
      },
    });
    createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
    let polls = 0;
    const fetch = vi.fn(async (url: string) => {
      if (url !== sentinelUrl) return { ok: true };
      polls += 1;
      if (polls === 1) throw error;
      return { ok: true, text: () => Promise.resolve('OK') };
    });

    const ctx = {
      client,
      env: environment,
      log: new TestLogger(),
      http: { fetch },
      sourceDir: '/static/',
      options: {},
      fileInfo: { lengths: [{ knownAs: 'index.html', contentLength: 42 }], paths: ['index.html'] },
      announcedBuild: { id: '1' },
    } as any;
    const upload = runUpload(ctx);
    await vi.advanceTimersByTimeAsync(5000);
    await upload;
    vi.useRealTimers();

    expect(polls).toBe(2);
    expect(client.runQuery).toHaveBeenCalledTimes(1);
    expect(ctx.log.warnings).toEqual([]);
  });

  it('fails with a plain Error, not an HTTP error, when every sentinel poll gets a 503', async () => {
    vi.useFakeTimers();
    const sentinelUrl = 'https://asdqwe.chromatic.com/sentinel.txt';
    const client = { runQuery: vi.fn() };
    client.runQuery.mockReturnValue({
      uploadBuild: {
        info: {
          sentinelUrls: [sentinelUrl],
          targets: [
            {
              contentType: 'text/html',
              filePath: 'index.html',
              formAction: 'https://s3.amazonaws.com/presigned?index.html',
              formFields: {},
            },
          ],
        },
        userErrors: [],
      },
    });
    createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
    const fetch = vi.fn(async (url: string) => {
      if (url !== sentinelUrl) return { ok: true };
      throw new HTTPClientError({ url, status: 503, statusText: 'Slow Down' } as any);
    });

    const ctx = {
      client,
      env: environment,
      log: new TestLogger(),
      http: { fetch },
      sourceDir: '/static/',
      options: {},
      fileInfo: { lengths: [{ knownAs: 'index.html', contentLength: 42 }], paths: ['index.html'] },
      announcedBuild: { id: '1' },
    } as any;
    const upload = runUpload(ctx).catch((error) => error);
    await vi.advanceTimersByTimeAsync(400_000);
    const error = await upload;
    vi.useRealTimers();

    // An HTTPClientError would end the run as a fetch error (exit 201) instead of 255 as before.
    expect(error).not.toBeInstanceOf(HTTPClientError);
    expect(error.message).toBe(`HTTPClient failed to fetch ${sentinelUrl}, got 503/Slow Down`);
  });

  it('dedupes sentinel URLs before awaiting them', async () => {
    const sentinelUrls = [
      'https://chromatic-builds.s3.us-west-2.amazonaws.com/59c59bd0183bd100364e1d57-pbxunskvpo/.chromatic/files-copied.txt?foo',
      'https://chromatic-builds.s3.us-west-2.amazonaws.com/59c59bd0183bd100364e1d57-pbxunskvpo/.chromatic/zip-unpacked.txt?bar',
      'https://chromatic-builds.s3.us-west-2.amazonaws.com/59c59bd0183bd100364e1d57-pbxunskvpo/.chromatic/zip-unpacked.txt?baz',
      'https://chromatic-builds.s3.us-west-2.amazonaws.com/59c59bd0183bd100364e1d57-pbxunskvpo/.chromatic/files-copied.txt?baz',
    ];
    const client = { runQuery: vi.fn() };
    client.runQuery.mockReturnValue({
      uploadBuild: {
        info: {
          sentinelUrls,
          targets: [
            {
              contentType: 'text/html',
              filePath: 'index.html',
              formAction: 'https://s3.amazonaws.com/presigned?index.html',
              formFields: {},
            },
          ],
        },
        userErrors: [],
      },
    });

    createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
    http.fetch.mockReturnValue({ ok: true, text: () => Promise.resolve('OK') });

    const ctx = {
      client,
      env: environment,
      log,
      http,
      sourceDir: '/static/',
      options: {},
      fileInfo: { lengths: [{ knownAs: 'index.html', contentLength: 42 }], paths: ['index.html'] },
      announcedBuild: { id: '1' },
    } as any;
    await runUpload(ctx);

    // Last one wins
    expect(http.fetch).not.toHaveBeenCalledWith(
      sentinelUrls[0],
      expect.any(Object),
      expect.any(Object)
    );
    expect(http.fetch).not.toHaveBeenCalledWith(
      sentinelUrls[1],
      expect.any(Object),
      expect.any(Object)
    );
    expect(http.fetch).toHaveBeenCalledWith(
      sentinelUrls[2],
      expect.any(Object),
      expect.any(Object)
    );
    expect(http.fetch).toHaveBeenCalledWith(
      sentinelUrls[3],
      expect.any(Object),
      expect.any(Object)
    );
  });
});

describe('upload step', () => {
  it('does not log the pending title after a TurboSnap-skipped build', async () => {
    const ctx = { env: {}, log: new TestLogger(), options: {} } as any;

    const turboSnapped = {
      ...uploadStep,
      run: async (deps: any) => {
        deps.log.info('This build was skipped');
        return { kind: 'partial', output: {} } as const;
      },
    };

    await runSteps(ctx, [turboSnapped]);

    const lines = vi.mocked(ctx.log.info).mock.calls.map(([line]) => line);
    expect(lines.slice(lines.indexOf('This build was skipped'))).toEqual([
      'This build was skipped',
      'Publish skipped',
    ]);
    expect(ctx.skip).toBe(true);
  });
});
