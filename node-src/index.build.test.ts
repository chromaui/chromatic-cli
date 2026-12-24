// Registers the mocks before `.` loads the modules they replace, so it stays the first import.
import './__fixtures__/runMocks';

import { parseCommandString } from 'execa';
import os from 'os';
import path from 'path';
import { expect, it, onTestFinished, vi } from 'vitest';

import { runAll } from '.';
import { execa, fetch, getContext, upload } from './__fixtures__/runHarness';
import { patchModulePath } from './lib/testUtilities';
import { uploadFiles } from './lib/uploadFiles';

it('calls out to npm build script passed and uploads files', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--build-script-name=build-storybook']);
  await runAll(ctx);

  expect(execa).toHaveBeenCalledWith(
    expect.any(String),
    expect.arrayContaining(['build-storybook']),
    expect.objectContaining({})
  );

  expect(ctx.exitCode).toBe(1);
  expect(uploadFiles).toHaveBeenCalledWith(
    expect.any(Object),
    [
      {
        contentHash: 'hash',
        contentLength: 42,
        contentType: 'text/html',
        fileKey: '',
        filePath: 'iframe.html',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: expect.stringMatching(/\/iframe\.html$/),
        targetPath: 'iframe.html',
      },
      {
        contentHash: 'hash',
        contentLength: 42,
        contentType: 'text/html',
        fileKey: '',
        filePath: 'index.html',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: expect.stringMatching(/\/index\.html$/),
        targetPath: 'index.html',
      },
    ],
    expect.any(Function)
  );
});

it('skips building and uploads directly with storybook-build-dir', async () => {
  // Metadata upload writes a trimmed stats file into the build directory, so give it its own.
  const actualFs = await vi.importActual<typeof import('fs')>('fs');
  const buildDirectory = actualFs.mkdtempSync(path.join(os.tmpdir(), 'storybook-build-dir-'));
  onTestFinished(() => actualFs.rmSync(buildDirectory, { recursive: true, force: true }));
  const ctx = getContext(['--project-token=asdf1234', `--storybook-build-dir=${buildDirectory}`]);
  await runAll(ctx);
  expect(ctx.exitCode).toBe(1);
  expect(execa).not.toHaveBeenCalled();
  expect(uploadFiles).toHaveBeenCalledWith(
    expect.any(Object),
    [
      {
        contentHash: 'hash',
        contentLength: 42,
        contentType: 'text/html',
        fileKey: '',
        filePath: 'iframe.html',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: expect.stringMatching(/\/iframe\.html$/),
        targetPath: 'iframe.html',
      },
      {
        contentHash: 'hash',
        contentLength: 42,
        contentType: 'text/html',
        fileKey: '',
        filePath: 'index.html',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: expect.stringMatching(/\/index\.html$/),
        targetPath: 'index.html',
      },
    ],
    expect.any(Function)
  );
});

it('uploads the files without waiting on the zip sentinel when the zip upload fails', async () => {
  const respond = fetch.getMockImplementation();
  if (!respond) throw new Error('The node-fetch mock has no implementation to wrap');
  onTestFinished(() => {
    fetch.mockImplementation(respond);
  });
  fetch.mockImplementation(async (url, init) => {
    if (url === 'https://s3.amazonaws.com/zip') {
      return { ok: false, status: 413, url, text: async () => '' } as any;
    }
    // No zip was uploaded, so nothing writes its sentinel. It reads 404 in production; answering
    // ERROR makes a wait on it fail at once instead of after 3 minutes of polls.
    if (String(url).includes('unpacked.txt')) return { ok: true, text: async () => 'ERROR' } as any;
    return respond(url, init);
  });

  const ctx = getContext(['--project-token=asdf1234', '--zip']);
  ctx.env.CHROMATIC_RETRIES = 0;
  await runAll(ctx);

  const urls = fetch.mock.calls.map(([url]) => url);
  expect(urls).toContain('https://s3.amazonaws.com/zip');
  expect(urls.filter((url) => String(url).includes('unpacked.txt'))).toEqual([]);
  // The Storybook's files go up once, without a second round after a failed sentinel wait.
  const buildUploads = upload.mock.calls.filter(([, targets]) =>
    targets.some(({ targetPath }) => targetPath === 'iframe.html')
  );
  expect(buildUploads).toHaveLength(1);
  expect(ctx.exitCode).toBe(1);
});

it.each(['playwright', 'cypress', 'vitest'])('builds with $0 with --%s', async (e2ePackage) => {
  const binPath = `path/to/@chromatic-com/${e2ePackage}/bin/build-archive-storybook`;
  const revertPatch = patchModulePath(
    `@chromatic-com/${e2ePackage}/bin/build-archive-storybook`,
    binPath
  );
  onTestFinished(revertPatch);

  const ctx = getContext(['--project-token=asdf1234', `--${e2ePackage}`]);
  await runAll(ctx);
  const [cmd, ...args] = parseCommandString(`node ${binPath} --output-dir=${ctx.sourceDir}`);
  expect(execa).toHaveBeenCalledWith(cmd, args, expect.objectContaining({}));
  expect(ctx.exitCode).toBe(1);
});
