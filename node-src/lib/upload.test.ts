import * as Sentry from '@sentry/node';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { uploadFailed } from '../ui/messages/errors/uploadFailed';
import makeZipFile from './compress';
import TestLogger from './testLogger';
import { uploadBuild } from './upload';
import { uploadFiles } from './uploadFiles';
import { uploadZip } from './uploadZip';

vi.mock('@sentry/node');
vi.mock('./compress');
vi.mock('./uploadFiles');
vi.mock('./uploadZip');

afterEach(() => {
  vi.resetAllMocks();
});

const file = (targetPath: string, contentLength = 10) => ({
  contentHash: `hash-${targetPath}`,
  contentLength,
  localPath: `/static/${targetPath}`,
  targetPath,
});

const target = (filePath: string) => ({
  contentType: 'text/plain',
  fileKey: filePath,
  filePath,
  formAction: `https://s3.example/${filePath}`,
  formFields: {},
});

const batchResult = (info: Record<string, unknown> = {}, build?: Record<string, unknown>) => ({
  uploadBuild: { info: { sentinelUrls: [], targets: [], ...info }, build, userErrors: [] },
});

const contextWith = (runQuery: ReturnType<typeof vi.fn>, overrides: Record<string, any> = {}) =>
  ({
    log: new TestLogger(),
    client: { runQuery },
    http: {},
    env: {},
    options: {},
    announcedBuild: { id: 'build-id', number: 7, reportToken: 'report-token', browsers: [] },
    ...overrides,
  }) as any;

describe('uploadBuild', () => {
  it('sends a BAILED TurboSnap status when TurboSnap bailed', async () => {
    const runQuery = vi.fn().mockResolvedValue(batchResult());
    const ctx = contextWith(runQuery, { turboSnap: { bailReason: { rebuild: true } } });

    await uploadBuild(ctx, [file('a.js')]);

    expect(runQuery.mock.calls[0][1]).toMatchObject({ turboSnapStatus: 'BAILED' });
  });

  it('logs each rejection in order and fails as a user error without more queries', async () => {
    const runQuery = vi.fn().mockResolvedValue({
      uploadBuild: {
        userErrors: [
          {
            __typename: 'MaxFileSizeExceededError',
            message: 'too big',
            maxFileSize: 5,
            filePaths: ['big.js'],
          },
          { __typename: 'UserError', message: 'Something the user did' },
          {
            __typename: 'MaxFileCountExceededError',
            message: 'too many',
            maxFileCount: 1,
            fileCount: 2,
          },
        ],
      },
    });
    const ctx = contextWith(runQuery);

    await expect(uploadBuild(ctx, [file('a.js'), file('b.js')])).rejects.toMatchObject({
      name: 'TaskFailure',
      message: 'Upload rejected due to user error',
      exitCode: 255,
      userError: true,
    });
    expect(runQuery).toHaveBeenCalledTimes(1);
    expect(ctx.log.errors).toEqual([
      expect.stringContaining('big.js'),
      'Something the user did',
      expect.stringContaining('Attempted to upload too many files'),
    ]);
  });

  it('stops at a batch the index skips, keeping the sentinels of the batches before it', async () => {
    const ancestorBuild = { status: 'PASSED', webUrl: 'https://example/build', snapshotCount: 3 };
    const runQuery = vi
      .fn()
      .mockResolvedValueOnce(batchResult({ sentinelUrls: ['https://s3.example/first.txt'] }))
      .mockResolvedValueOnce(
        batchResult({}, { id: 'skipped-id', status: 'SKIPPED', ancestorBuilds: [ancestorBuild] })
      )
      .mockResolvedValueOnce({ prepareBuild: true })
      .mockResolvedValueOnce({ app: { build: { testCount: 4 } } });
    const ctx = contextWith(runQuery);
    const files = Array.from({ length: 1001 }, (_, index) => file(`${index}.js`));

    const result = await uploadBuild(ctx, files);

    expect(result).toEqual({
      sentinelUrls: ['https://s3.example/first.txt'],
      uploadedBytes: 0,
      uploadedFiles: 0,
      skippedByTurboSnap: true,
      ancestorBuild,
      skippedBuild: { testCount: 4 },
    });
    expect(runQuery).toHaveBeenCalledTimes(4);
    expect(runQuery.mock.calls[2].slice(1)).toEqual([
      { buildId: 'skipped-id', runtimeSpecs: [], skipped: true },
      { retries: 3 },
    ]);
    expect(runQuery.mock.calls[3].slice(1)).toEqual([
      { number: 7 },
      { headers: { Authorization: 'Bearer report-token' } },
    ]);
    expect(ctx.log.debug.mock.calls.map(([message]) => message)).toEqual([
      'Running uploadBuild batch 1 / 2',
      'Running uploadBuild batch 2 / 2',
      'Build skipped-id skipped via TurboSnap, not uploading build files',
    ]);
    expect(uploadFiles).not.toHaveBeenCalled();
  });

  it('logs and reports a failed skipped-build query, and still skips', async () => {
    const error = new Error('query failed');
    const runQuery = vi
      .fn()
      .mockResolvedValueOnce(batchResult({}, { id: 'skipped-id', status: 'SKIPPED' }))
      .mockResolvedValueOnce({ prepareBuild: true })
      .mockRejectedValueOnce(error);
    const ctx = contextWith(runQuery);

    const result = await uploadBuild(ctx, [file('a.js')]);

    expect(result).toEqual({
      sentinelUrls: [],
      uploadedBytes: 0,
      uploadedFiles: 0,
      skippedByTurboSnap: true,
      ancestorBuild: undefined,
      skippedBuild: undefined,
    });
    expect(ctx.log.error).toHaveBeenCalledWith(
      'Failed to query fields for skipped build skipped-id, continuing',
      error
    );
    expect(Sentry.captureException).toHaveBeenCalledWith(error);
  });

  it('uploads nothing when the index returns no targets', async () => {
    const runQuery = vi
      .fn()
      .mockResolvedValue(batchResult({ sentinelUrls: ['https://s3.example/copied.txt'] }));
    const ctx = contextWith(runQuery);

    const result = await uploadBuild(ctx, [file('a.js')]);

    expect(result).toEqual({
      sentinelUrls: ['https://s3.example/copied.txt'],
      uploadedBytes: 0,
      uploadedFiles: 0,
    });
    expect(ctx.log.debug).toHaveBeenLastCalledWith('No new files to upload, continuing');
    expect(uploadFiles).not.toHaveBeenCalled();
    expect(uploadZip).not.toHaveBeenCalled();
  });

  it.each([
    { lengths: [60, 40], zipSize: 25, rate: '75%' },
    { lengths: [0, 0], zipSize: 22, rate: '0%' },
  ])('uploads the zip and logs a $rate compression', async ({ lengths, zipSize, rate }) => {
    const runQuery = vi.fn().mockResolvedValue(
      batchResult({
        targets: [target('a.js'), target('b.js')],
        zipTarget: { ...target('storybook.zip'), sentinelUrl: 'https://s3.example/zip.txt' },
      })
    );
    vi.mocked(makeZipFile).mockResolvedValue({ path: '/tmp/storybook.zip', size: zipSize });
    vi.mocked(uploadZip).mockImplementation(async (_ctx, _target, onProgress) => onProgress(5));
    const onProgress = vi.fn();
    const ctx = contextWith(runQuery);

    const result = await uploadBuild(ctx, [file('a.js', lengths[0]), file('b.js', lengths[1])], {
      onProgress,
    });

    expect(result).toEqual({ sentinelUrls: [], uploadedBytes: zipSize, uploadedFiles: 2 });
    expect(ctx.log.debug).toHaveBeenCalledWith(`Compression reduced upload size by ${rate}`);
    expect(vi.mocked(uploadZip).mock.calls[0][1]).toMatchObject({
      filePath: 'storybook.zip',
      contentLength: zipSize,
      localPath: '/tmp/storybook.zip',
    });
    expect(onProgress).toHaveBeenCalledWith(5, zipSize);
    expect(uploadFiles).not.toHaveBeenCalled();
  });

  it.each([
    { level: 'info', debug: false },
    { level: 'debug', debug: true },
  ])(
    'logs the file that failed to upload at $level level and passes it to onError',
    async ({ level, debug }) => {
      const runQuery = vi.fn().mockResolvedValue(batchResult({ targets: [target('a.js')] }));
      const cause = new Error('connect ECONNREFUSED');
      const error = Object.assign(new Error('/static/a.js'), { cause });
      vi.mocked(uploadFiles).mockRejectedValue(error);
      const onError = vi.fn();
      const ctx = contextWith(runQuery);
      ctx.log.getLevel.mockReturnValue(level);

      const result = await uploadBuild(ctx, [file('a.js')], { onError });

      const failedTarget = { ...file('a.js'), ...target('a.js') };
      expect(ctx.log.errors).toEqual([uploadFailed({ target: failedTarget, cause }, debug)]);
      expect(onError).toHaveBeenCalledWith(error, '/static/a.js');
      expect(result).toEqual({ sentinelUrls: [], uploadedBytes: 0, uploadedFiles: 0 });
    }
  );

  it('passes an upload error that names no file to onError without logging it', async () => {
    const runQuery = vi.fn().mockResolvedValue(batchResult({ targets: [target('a.js')] }));
    const error = new Error('Aborted');
    vi.mocked(uploadFiles).mockRejectedValue(error);
    const onError = vi.fn();
    const ctx = contextWith(runQuery);

    await uploadBuild(ctx, [file('a.js')], { onError });

    expect(ctx.log.errors).toEqual([]);
    expect(onError).toHaveBeenCalledWith(error, undefined);
  });

  it('requests only the manifest for a React Native build announced without browsers', async () => {
    const runQuery = vi.fn().mockResolvedValue(batchResult());
    const ctx = contextWith(runQuery, {
      isReactNativeApp: true,
      announcedBuild: { id: 'build-id' },
    });

    await uploadBuild(ctx, [file('manifest.json'), file('storybook.apk')]);

    expect(runQuery.mock.calls[0][1].files).toEqual([
      { contentHash: 'hash-manifest.json', contentLength: 10, filePath: 'manifest.json' },
    ]);
  });
});
