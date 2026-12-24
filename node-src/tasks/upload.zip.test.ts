import { FormData } from 'node-fetch';
import { describe, expect, it, vi } from 'vitest';

import TestLogger from '../lib/testLogger';
import {
  createReadStreamMock,
  environment,
  http,
  log,
  makeZipFileMock,
  runUpload,
  zipBatchResult,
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

describe('uploadProject', () => {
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
});
