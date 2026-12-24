import { describe, expect, it, vi } from 'vitest';

import TestLogger from '../lib/testLogger';
import { createReadStreamMock, environment, http, runUpload } from './__fixtures__/uploadHarness';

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
