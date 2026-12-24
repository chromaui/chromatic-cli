// Registers the mocks before `.` loads the modules they replace, so it stays the first import.
import './__fixtures__/runMocks';

import { rmSync } from 'fs';
import jsonfile from 'jsonfile';
import { describe, expect, it } from 'vitest';

import { runAll, shouldUploadMetadata } from '.';
import { getContext, upload } from './__fixtures__/runHarness';
import { writeChromaticDiagnostics } from './lib/writeChromaticDiagnostics';

it('ctx should be JSON serializable', async () => {
  const ctx = getContext(['--project-token=asdf1234']);
  expect(() => writeChromaticDiagnostics(ctx)).not.toThrow();
});

it('should write context to chromatic-diagnostics.json if --diagnostics-file is passed', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--diagnostics-file']);
  await runAll(ctx);
  expect(jsonfile.writeFile).toHaveBeenCalledWith(
    'chromatic-diagnostics.json',
    expect.objectContaining({
      flags: expect.objectContaining({
        diagnosticsFile: '',
      }),
      options: expect.objectContaining({
        projectToken: undefined, // redacted
      }),
    }),
    { spaces: 2 }
  );
});

it('should not write context to chromatic-diagnostics.json if --diagnostics-file is not passed', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--no-upload-metadata']);
  await runAll(ctx);
  expect(jsonfile.writeFile).not.toHaveBeenCalled();
});

it('uploads metadata files by default, because TurboSnap is on', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--output-dir=storybook-out']);
  await runAll(ctx);
  expect(upload.mock.calls.flatMap(([, targets]) => targets)).toEqual(
    expect.arrayContaining([expect.objectContaining({ targetPath: '.chromatic/main.ts' })])
  );
});

it('should upload metadata files if --upload-metadata is passed', async () => {
  const ctx = getContext([
    '--project-token=asdf1234',
    '--output-dir=storybook-out',
    '--upload-metadata',
    '--only-changed',
  ]);
  await runAll(ctx);
  expect(upload.mock.calls.flatMap(([, targets]) => targets)).toEqual(
    expect.arrayContaining([
      {
        contentLength: expect.any(Number),
        contentType: 'text/typescript',
        fileKey: '',
        filePath: '.chromatic/main.ts',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: '.storybook/main.ts',
        targetPath: '.chromatic/main.ts',
      },
      {
        contentLength: expect.any(Number),
        contentType: 'application/json',
        fileKey: '',
        filePath: '.chromatic/preview-stats.trimmed.json',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: 'storybook-out/preview-stats.trimmed.json',
        targetPath: '.chromatic/preview-stats.trimmed.json',
      },
      {
        contentLength: expect.any(Number),
        contentType: 'text/typescript',
        fileKey: '',
        filePath: '.chromatic/preview.ts',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: '.storybook/preview.ts',
        targetPath: '.chromatic/preview.ts',
      },
      {
        contentLength: expect.any(Number),
        contentType: 'text/html',
        fileKey: '',
        filePath: '.chromatic/index.html',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: expect.any(String),
        targetPath: '.chromatic/index.html',
      },
    ])
  );
});

describe('log file cleanup', () => {
  it('removes the temporary log file after uploading metadata', async () => {
    const ctx = getContext(['--project-token=asdf1234', '--upload-metadata', '--only-changed']);
    await runAll(ctx);
    expect(ctx.testLogger.removeLogFile).toHaveBeenCalled();
  });

  it('keeps an explicitly configured log file after uploading metadata', async () => {
    const ctx = getContext([
      '--project-token=asdf1234',
      '--upload-metadata',
      '--only-changed',
      '--log-file=custom.log',
    ]);
    await runAll(ctx);
    expect(ctx.testLogger.removeLogFile).not.toHaveBeenCalled();
  });
});

describe('diagnostics file cleanup', () => {
  it('removes the temporary diagnostics file after uploading metadata', async () => {
    const ctx = getContext(['--project-token=asdf1234', '--upload-metadata', '--only-changed']);
    await runAll(ctx);
    expect(rmSync).toHaveBeenCalledWith('chromatic-diagnostics.json', { force: true });
  });

  it('keeps an explicitly configured diagnostics file after uploading metadata', async () => {
    const ctx = getContext([
      '--project-token=asdf1234',
      '--upload-metadata',
      '--only-changed',
      '--diagnostics-file=custom.json',
    ]);
    await runAll(ctx);
    expect(rmSync).not.toHaveBeenCalled();
  });

  it('keeps the default log and diagnostics files when --debug is set', async () => {
    const ctx = getContext(['--project-token=asdf1234', '--debug', '--only-changed']);
    await runAll(ctx);
    expect(rmSync).not.toHaveBeenCalled();
    expect(ctx.testLogger.removeLogFile).not.toHaveBeenCalled();
  });
});

describe('shouldUploadMetadata', () => {
  const publishedBuild = { storybookUrl: 'https://sample-storybook.dev-chromatic.com' };

  it('uploads when --upload-metadata is explicitly enabled', () => {
    const ctx = {
      options: { uploadMetadata: true },
      turboSnap: undefined,
      build: publishedBuild,
    } as any;
    expect(shouldUploadMetadata(ctx)).toBe(true);
  });

  it('does not upload when --upload-metadata is explicitly disabled, even if TurboSnap is requested', () => {
    const ctx = {
      options: { uploadMetadata: false },
      turboSnap: {},
      build: publishedBuild,
    } as any;
    expect(shouldUploadMetadata(ctx)).toBe(false);
  });

  it('uploads by default when TurboSnap is requested and the flag is unset', () => {
    const ctx = { options: {}, turboSnap: {}, build: publishedBuild } as any;
    expect(shouldUploadMetadata(ctx)).toBe(true);
  });

  it('uploads by default when TurboSnap bailed and the flag is unset', () => {
    const ctx = {
      options: {},
      turboSnap: { bailReason: { rebuild: true } },
      build: publishedBuild,
    } as any;
    expect(shouldUploadMetadata(ctx)).toBe(true);
  });

  it('uploads by default when TurboSnap is unavailable and the flag is unset', () => {
    const ctx = { options: {}, turboSnap: { unavailable: true }, build: publishedBuild } as any;
    expect(shouldUploadMetadata(ctx)).toBe(true);
  });

  it('does not upload by default when TurboSnap is disabled and the flag is unset', () => {
    const ctx = { options: {}, turboSnap: undefined, build: publishedBuild } as any;
    expect(shouldUploadMetadata(ctx)).toBe(false);
  });

  it('does not upload for an unpublished build, even if --upload-metadata is enabled', () => {
    // A build that never got published (e.g. `prepare` failed) doesn't have a storybookUrl, so
    // there's no valid location to host the metadata files.
    const ctx = { options: { uploadMetadata: true }, turboSnap: {}, build: { id: '1' } } as any;
    expect(shouldUploadMetadata(ctx)).toBe(false);
  });
});
