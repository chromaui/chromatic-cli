import * as Sentry from '@sentry/node';
import { copyFileSync, stat, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { dir } from 'tmp-promise';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HTTPClientError } from '../io/httpClient';
import TestLogger from './testLogger';
import { uploadFiles } from './uploadFiles';
import { uploadMetadataFiles } from './uploadMetadataFiles';

vi.mock('@sentry/node', () => ({
  captureException: vi.fn(),
}));

vi.mock('fs', () => ({
  copyFileSync: vi.fn(),
  stat: vi.fn().mockImplementation((_path, callback) => callback(null, { size: 100 })),
  writeFileSync: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('tmp-promise', async (importOriginal) => {
  const actual = await importOriginal<typeof import('tmp-promise')>();
  return { ...actual, dir: vi.fn(actual.dir) };
});

vi.mock('./getStorybookMetadata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./getStorybookMetadata')>();
  return {
    ...actual,
    findStorybookConfigFile: vi.fn(() => Promise.resolve(false)),
  };
});

vi.mock('./uploadFiles', () => ({
  uploadFiles: vi.fn().mockResolvedValue(undefined),
}));

describe('uploadMetadataFiles', () => {
  const log = new TestLogger();
  const baseContext = {
    log,
    options: {},
  } as any;

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should skip upload if no build announced', async () => {
    await uploadMetadataFiles(baseContext);
    expect(uploadFiles).not.toHaveBeenCalled();
  });

  it('should skip if there are no metadata files to upload', async () => {
    await uploadMetadataFiles({ ...baseContext, announcedBuild: { id: '1' } });
    expect(uploadFiles).not.toHaveBeenCalled();
  });

  it('should upload metadata files', async () => {
    const mockLogFileTarget = {
      contentLength: 100,
      filePath: 'chromatic.log',
      formAction: 'https://s3.amazonaws.com',
      formFields: {},
      localPath: 'chromatic.log',
    };

    const ctx = {
      ...baseContext,
      options: {
        logFile: mockLogFileTarget.localPath,
      },
      announcedBuild: { id: '1' },
      build: { storybookUrl: 'https://sample-storybook.dev-chromatic.com' },
      client: {
        runQuery: vi.fn().mockResolvedValue({
          uploadMetadata: {
            info: {
              targets: [mockLogFileTarget],
            },
            userErrors: [],
          },
        }),
      },
    };

    await uploadMetadataFiles(ctx);

    expect(uploadFiles).toHaveBeenCalledWith(ctx, expect.arrayContaining([mockLogFileTarget]));

    // Ensure that the log pause is called before calculating the file size and after upload.
    const logPauseCallOrder = ctx.log.pause.mock.invocationCallOrder[0];
    const uploadFilesCallOrder = vi.mocked(uploadFiles).mock.invocationCallOrder[0];
    const logResumeCallOrder = ctx.log.resume.mock.invocationCallOrder[0];

    expect(logPauseCallOrder).toBeLessThan(uploadFilesCallOrder);
    expect(logResumeCallOrder).toBeGreaterThan(uploadFilesCallOrder);
  });

  it('declares and uploads only the first file when two metadata files share a target path', async () => {
    vi.mocked(stat).mockImplementation(((filePath: string, callback: any) =>
      callback(null, { size: filePath === 'second/build.log' ? 999 : 100 })) as any);
    const target = { filePath: '.chromatic/build.log', formAction: 'https://s3', formFields: {} };
    const ctx = {
      ...baseContext,
      options: { logFile: 'first/build.log', storybookLogFile: 'second/build.log' },
      announcedBuild: { id: '1' },
      build: { storybookUrl: 'https://sample-storybook.dev-chromatic.com' },
      client: {
        runQuery: vi.fn().mockResolvedValue({
          uploadMetadata: { info: { targets: [target] }, userErrors: [] },
        }),
      },
    };

    await uploadMetadataFiles(ctx);

    const declared = ctx.client.runQuery.mock.calls[0][1].files;
    expect(declared.filter((file: any) => file.filePath === target.filePath)).toEqual([
      expect.objectContaining({ contentLength: 100 }),
    ]);

    const [[, logCopy]] = vi.mocked(copyFileSync).mock.calls;
    expect(copyFileSync).toHaveBeenCalledWith('first/build.log', expect.any(String));
    expect(uploadFiles).toHaveBeenCalledWith(ctx, [
      expect.objectContaining({ ...target, localPath: logCopy }),
    ]);
  });

  it.each(['journal-é.log', '记录-😀.log'])(
    'declares the index page by its size in bytes for a log named %s',
    async (logFile) => {
      vi.mocked(stat).mockImplementation((_path, callback: any) => callback(null, { size: 100 }));
      const runQuery = vi.fn().mockResolvedValue({
        uploadMetadata: { info: { targets: [] }, userErrors: [] },
      });
      const ctx = {
        ...baseContext,
        options: { logFile },
        announcedBuild: { id: '1' },
        build: { storybookUrl: 'https://sample-storybook.dev-chromatic.com' },
        client: { runQuery },
      };

      await uploadMetadataFiles(ctx);

      const [[, html]] = vi.mocked(writeFileSync).mock.calls as [unknown, string][];
      expect(Buffer.byteLength(html)).toBeGreaterThan(html.length);
      expect(runQuery.mock.calls[0][1].files).toContainEqual({
        contentLength: Buffer.byteLength(html),
        filePath: '.chromatic/index.html',
      });
    }
  );

  it('uploads the TurboSnap Manifest from the internal build directory', async () => {
    const runQuery = vi.fn().mockResolvedValue({
      uploadMetadata: { info: { targets: [] }, userErrors: [] },
    });
    const ctx = {
      ...baseContext,
      sourceDir: '/repo/storybook-static',
      announcedBuild: { id: '1' },
      build: { storybookUrl: 'https://sample-storybook.dev-chromatic.com' },
      client: { runQuery },
    };

    await uploadMetadataFiles(ctx);

    expect(runQuery).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        files: expect.arrayContaining([
          {
            contentLength: 100,
            filePath: '.chromatic/turbosnap-manifest.json',
          },
        ]),
      })
    );
  });

  it('omits the TurboSnap Manifest when the build did not write one', async () => {
    vi.mocked(stat).mockImplementation((filePath, callback: any) =>
      String(filePath).endsWith('turbosnap-manifest.json')
        ? callback(new Error('ENOENT'), undefined)
        : callback(null, { size: 100 })
    );
    const runQuery = vi.fn().mockResolvedValue({
      uploadMetadata: { info: { targets: [] }, userErrors: [] },
    });
    const ctx = {
      ...baseContext,
      options: { logFile: 'chromatic.log' },
      sourceDir: '/repo/storybook-static',
      announcedBuild: { id: '1' },
      build: { storybookUrl: 'https://sample-storybook.dev-chromatic.com' },
      client: { runQuery },
    };

    await uploadMetadataFiles(ctx);

    const { files } = runQuery.mock.calls[0][1];
    expect(files).toContainEqual(expect.objectContaining({ filePath: '.chromatic/chromatic.log' }));
    expect(files).not.toContainEqual(
      expect.objectContaining({ filePath: '.chromatic/turbosnap-manifest.json' })
    );
  });

  it('does not throw when the upload fails, reporting to Sentry and resuming the log', async () => {
    vi.mocked(uploadFiles).mockRejectedValueOnce(new Error('network boom'));

    const target = {
      contentLength: 100,
      filePath: 'chromatic.log',
      formAction: 'https://s3.amazonaws.com',
      formFields: {},
      localPath: 'chromatic.log',
    };
    const ctx = {
      ...baseContext,
      options: { logFile: target.localPath },
      announcedBuild: { id: '1' },
      build: { storybookUrl: 'https://sample-storybook.dev-chromatic.com' },
      client: {
        runQuery: vi.fn().mockResolvedValue({
          uploadMetadata: { info: { targets: [target] }, userErrors: [] },
        }),
      },
    };

    await expect(uploadMetadataFiles(ctx)).resolves.toBeUndefined();

    expect(Sentry.captureException).toHaveBeenCalledWith(expect.any(Error), {});
    expect(ctx.log.resume).toHaveBeenCalled();
  });

  it.each([
    ['HTTP 400', new HTTPClientError({ status: 400, statusText: 'Bad Request' } as any)],
    ['ECONNRESET', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })],
  ])(
    'reports every file that fails, grouping manifest failures as %s',
    async (kind, manifestCause) => {
      const logCause = new Error('log upload failed');
      const causes: Partial<Record<string, Error>> = {
        'chromatic.log': logCause,
        'turbosnap-manifest.json': manifestCause,
      };
      const filePaths = [
        '.chromatic/chromatic-diagnostics.json',
        '.chromatic/chromatic.log',
        '.chromatic/index.html',
        '.chromatic/turbosnap-manifest.json',
      ];
      // An earlier test makes the manifest missing; this one needs every file to exist.
      vi.mocked(stat).mockImplementation((_path, callback: any) => callback(null, { size: 100 }));
      for (const _ of filePaths) {
        vi.mocked(uploadFiles).mockImplementationOnce(async (_ctx, [target]) => {
          const cause = causes[path.basename(target.localPath)];
          if (cause) throw new Error(target.localPath, { cause });
        });
      }
      const ctx = {
        ...baseContext,
        options: { logFile: 'chromatic.log', diagnosticsFile: 'chromatic-diagnostics.json' },
        sourceDir: '/repo/storybook-static',
        announcedBuild: { id: '1' },
        build: { storybookUrl: 'https://sample-storybook.dev-chromatic.com' },
        client: {
          runQuery: vi.fn().mockResolvedValue({
            uploadMetadata: {
              info: {
                targets: filePaths.map((filePath) => ({ filePath, formAction: 'https://s3' })),
              },
              userErrors: [],
            },
          }),
        },
      };

      await uploadMetadataFiles(ctx);

      expect(uploadFiles).toHaveBeenCalledTimes(filePaths.length);
      expect(vi.mocked(Sentry.captureException).mock.calls).toEqual([
        [
          expect.objectContaining({
            message: expect.stringMatching(/chromatic\.log$/),
            cause: logCause,
          }),
          {},
        ],
        [
          expect.objectContaining({
            message: '/repo/storybook-static/.chromatic/turbosnap-manifest.json',
            cause: manifestCause,
          }),
          { fingerprint: ['turbosnap-manifest-upload', kind] },
        ],
      ]);
    }
  );

  it('uploads the log as it was sized, even when it grows before the upload', async () => {
    const actualFs = await vi.importActual<typeof import('fs')>('fs');
    vi.mocked(stat).mockImplementation(actualFs.stat);
    vi.mocked(copyFileSync).mockImplementation(actualFs.copyFileSync);
    const testDirectory = actualFs.mkdtempSync(path.join(os.tmpdir(), 'chromatic-test-'));
    const logFile = path.join(testDirectory, 'chromatic.log');
    actualFs.writeFileSync(logFile, 'sized\n');
    const uploaded: { localPath: string; contentLength: number; content: string }[] = [];
    vi.mocked(uploadFiles).mockImplementation(async (_ctx, [target]) => {
      if (target.targetPath === '.chromatic/chromatic.log') {
        const { contentLength, localPath } = target;
        const content = actualFs.readFileSync(localPath, 'utf8');
        uploaded.push({ localPath, contentLength, content });
      }
    });
    const ctx = {
      ...baseContext,
      options: { logFile },
      announcedBuild: { id: '1' },
      build: { storybookUrl: 'https://sample-storybook.dev-chromatic.com' },
      client: {
        // A log write that was already on its way lands after the log was sized.
        runQuery: vi.fn(async (_query, { files }) => {
          actualFs.appendFileSync(logFile, 'landed late\n');
          return {
            uploadMetadata: {
              info: { targets: files.map(({ filePath }) => ({ filePath, formFields: {} })) },
              userErrors: [],
            },
          };
        }),
      },
    };

    try {
      await uploadMetadataFiles(ctx);
    } finally {
      vi.mocked(stat).mockImplementation((_path, callback: any) => callback(null, { size: 100 }));
      vi.mocked(copyFileSync).mockReset();
      vi.mocked(uploadFiles).mockResolvedValue(undefined);
      actualFs.rmSync(testDirectory, { recursive: true, force: true });
    }

    expect(uploaded).toEqual([
      { localPath: expect.any(String), contentLength: 6, content: 'sized\n' },
    ]);
    // The copy is removed once the upload is done.
    expect(actualFs.existsSync(uploaded[0].localPath)).toBe(false);
  });

  it.each([
    ['reports', 'EACCES', 1],
    ['reports', 'EBUSY', 1],
    ['reports', undefined, 1],
    ['does not report', 'ENOENT', 0],
  ])(
    'leaves out a log it cannot copy, uploads the other files, and %s error code %s',
    async (_, code, reports) => {
      const copyError = Object.assign(new Error(`${code}: copyfile failed`), { code });
      vi.mocked(copyFileSync).mockImplementationOnce(() => {
        throw copyError;
      });
      const runQuery = vi.fn(async (_query, { files }) => ({
        uploadMetadata: {
          info: { targets: files.map(({ filePath }) => ({ filePath, formFields: {} })) },
          userErrors: [],
        },
      }));
      const ctx = {
        ...baseContext,
        options: { logFile: 'chromatic.log', diagnosticsFile: 'chromatic-diagnostics.json' },
        announcedBuild: { id: '1' },
        build: { storybookUrl: 'https://sample-storybook.dev-chromatic.com' },
        client: { runQuery },
      };

      await expect(uploadMetadataFiles(ctx)).resolves.toBeUndefined();

      // Uploading the live log instead would bring back the size mismatch.
      const filePaths = runQuery.mock.calls[0][1].files.map(({ filePath }) => filePath);
      expect(filePaths).not.toContain('.chromatic/chromatic.log');
      expect(filePaths).toContain('.chromatic/chromatic-diagnostics.json');
      // A log that silently stops being uploaded would look like the fix working.
      expect(log.debug).toHaveBeenCalledWith(
        'Failed to copy chromatic.log for the metadata upload',
        copyError
      );
      expect(vi.mocked(Sentry.captureException).mock.calls).toEqual(reports ? [[copyError]] : []);
    }
  );

  it('does not throw when it cannot create the directory for the log copy', async () => {
    const error = new Error('EACCES: permission denied, mkdtemp');
    vi.mocked(dir).mockRejectedValueOnce(error);
    const ctx = {
      ...baseContext,
      options: { logFile: 'chromatic.log' },
      announcedBuild: { id: '1' },
      build: { storybookUrl: 'https://sample-storybook.dev-chromatic.com' },
      client: { runQuery: vi.fn() },
    };

    await expect(uploadMetadataFiles(ctx)).resolves.toBeUndefined();

    expect(Sentry.captureException).toHaveBeenCalledWith(error);
    expect(uploadFiles).not.toHaveBeenCalled();
  });
});
