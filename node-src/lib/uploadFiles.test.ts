import { afterEach, describe, expect, it, Mock, vi } from 'vitest';

import HTTPClient from '../io/httpClient';
import { Context } from '../types';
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

const createContext = (fetch: Mock, retries: number) => ({
  log: new TestLogger(),
  http: { fetch } as Partial<HTTPClient> as HTTPClient,
  env: { CHROMATIC_RETRIES: retries } as Context['env'],
  options: {} as Context['options'],
});

afterEach(() => {
  vi.useRealTimers();
});

describe('uploadFiles', () => {
  it('logs the network error behind a retried upload', async () => {
    const uploadError = Object.assign(new Error('socket hang up'), {
      name: 'FetchError',
      code: 'ECONNRESET',
    });
    const ctx = createContext(vi.fn().mockRejectedValueOnce(uploadError).mockResolvedValue({}), 1);

    vi.useFakeTimers();
    const upload = uploadFiles(ctx, [target]);
    await vi.runAllTimersAsync(); // skip the delay before the retry
    await upload;

    expect(ctx.log.debug).toHaveBeenCalledWith('Retrying upload for package.json', {
      name: 'FetchError',
      code: 'ECONNRESET',
      message: 'socket hang up',
    });
  });

  it('rejects with the failed file as the message and the upload error as the cause', async () => {
    const uploadError = new Error('socket hang up');
    const ctx = createContext(vi.fn().mockRejectedValue(uploadError), 0);

    await expect(uploadFiles(ctx, [target])).rejects.toMatchObject({
      message: 'package.json',
      cause: uploadError,
    });
  });
});
