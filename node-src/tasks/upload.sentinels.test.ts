import { describe, expect, it, vi } from 'vitest';

import { HTTPClientError } from '../io/httpClient';
import TestLogger from '../lib/testLogger';
import {
  createReadStreamMock,
  environment,
  http,
  log,
  runUpload,
} from './__fixtures__/uploadHarness';

vi.mock('@sentry/node');
vi.mock('form-data');
vi.mock('fs');
vi.mock('../lib/compress');

vi.mock('../lib/fileReaderBlob', () => ({
  // The upload code calls it with `new`, so it needs a function, which an arrow function isn't.
  FileReaderBlob: vi.fn(function (
    _path: string,
    length: number,
    onProgress: (delta: number) => void
  ) {
    onProgress(length / 2);
    onProgress(length / 2);
  }),
}));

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
