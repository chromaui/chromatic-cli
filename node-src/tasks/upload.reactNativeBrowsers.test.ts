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
    // Each file the build has, with the content type the upload target gets for it.
    const bundle = [
      {
        filePath: 'storybook.apk',
        contentLength: 1000,
        contentType: 'application/vnd.android.package-archive',
      },
      {
        filePath: 'storybook.app/modules.json',
        contentLength: 500,
        contentType: 'application/octet-stream',
      },
      { filePath: 'manifest.json', contentLength: 100, contentType: 'application/json' },
    ];

    it.each([
      [
        'filters out storybook.app files when only android browser is specified',
        ['android'],
        ['storybook.apk', 'manifest.json'],
      ],
      [
        'filters out storybook.apk when only ios browser is specified',
        ['ios'],
        ['storybook.app/modules.json', 'manifest.json'],
      ],
      [
        'uploads all bundle files when both android and ios browsers are specified',
        ['android', 'ios'],
        ['storybook.apk', 'storybook.app/modules.json', 'manifest.json'],
      ],
      ['filters out all bundle files when browser list is empty', [], ['manifest.json']],
    ])('%s', async (_, browsers, uploaded) => {
      const uploadedFiles = bundle.filter(({ filePath }) => uploaded.includes(filePath));
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue({
        uploadBuild: {
          info: {
            sentinelUrls: [],
            targets: uploadedFiles.map(({ filePath, contentType }) => ({
              contentType,
              filePath,
              formAction: `https://s3.amazonaws.com/presigned?${filePath}`,
              formFields: {},
            })),
          },
          userErrors: [],
        },
      });

      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true });

      const fileInfo = {
        lengths: bundle.map(({ filePath, contentLength }) => ({
          knownAs: filePath,
          contentLength,
        })),
        paths: bundle.map(({ filePath }) => filePath),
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
        announcedBuild: { id: '1', browsers },
        isReactNativeApp: true,
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(
        expect.stringMatching(/UploadBuildMutation/),
        expect.objectContaining({
          files: uploadedFiles.map(({ filePath, contentLength }) => ({
            contentHash: undefined,
            contentLength,
            filePath,
          })),
        })
      );
    });
  });
});
