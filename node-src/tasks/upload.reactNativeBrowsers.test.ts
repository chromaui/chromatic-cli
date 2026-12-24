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
  });
});
