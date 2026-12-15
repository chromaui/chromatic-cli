import { describe, expect, it, vi } from 'vitest';

import TestLogger from './testLogger';
import { uploadFiles } from './uploadFiles';

const target = {
  contentLength: 1,
  contentType: 'text/plain',
  fileKey: 'chromatic.log',
  filePath: 'chromatic.log',
  formAction: 'https://s3',
  formFields: {},
  localPath: 'package.json',
  targetPath: '.chromatic/chromatic.log',
};

describe('uploadFiles', () => {
  it('logs the network error behind a retried upload', async () => {
    const uploadError = Object.assign(new Error('socket hang up'), {
      name: 'FetchError',
      code: 'ECONNRESET',
    });
    const ctx = {
      log: new TestLogger(),
      http: { fetch: vi.fn().mockRejectedValueOnce(uploadError).mockResolvedValue({}) },
      env: { CHROMATIC_RETRIES: 1 },
      options: {},
    } as any;

    vi.useFakeTimers();
    const upload = uploadFiles(ctx, [target]);
    await vi.runAllTimersAsync(); // skip the delay before the retry
    await upload;
    vi.useRealTimers();

    // The log file writes strings as they are and anything else as JSON.
    const retryLine = ctx.log.debug.mock.calls
      .map((args: any[]) =>
        args
          .map((argument) => (typeof argument === 'string' ? argument : JSON.stringify(argument)))
          .join(' ')
      )
      .find((line: string) => line.startsWith('Retrying upload'));
    expect(retryLine).toContain('package.json');
    expect(retryLine).toContain('ECONNRESET');
    expect(retryLine).toContain('socket hang up');
  });

  it('rejects with the failed file as the message and the upload error as the cause', async () => {
    const uploadError = new Error('socket hang up');
    const ctx = {
      log: new TestLogger(),
      http: { fetch: vi.fn().mockRejectedValue(uploadError) },
      env: { CHROMATIC_RETRIES: 0 },
      options: {},
    } as any;

    await expect(uploadFiles(ctx, [target])).rejects.toMatchObject({
      message: 'package.json',
      cause: uploadError,
    });
  });
});
