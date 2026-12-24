import * as Sentry from '@sentry/node';
import { describe, expect, it, vi } from 'vitest';

import TestLogger from '../lib/testLogger';
import buildFullyTurboSnapped from '../ui/messages/info/buildFullyTurboSnapped';
import {
  createReadStreamMock,
  depsFor,
  environment,
  http,
  log,
  runUpload,
} from './__fixtures__/uploadHarness';
import { uploadStep } from './upload';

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

const extractUploadInput = uploadStep.extractInput;
const uploadProject = uploadStep.run;

describe('uploadProject', () => {
  describe('TurboSnap', () => {
    const targetsResponse = {
      uploadBuild: {
        info: {
          sentinelUrls: [],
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
    };

    const fileInfo = {
      lengths: [{ knownAs: 'index.html', contentLength: 42 }],
      paths: ['index.html'],
      total: 42,
    };

    it('sends the onlyStoryFiles list and an APPLIED status when TurboSnap ran', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue(targetsResponse);
      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true });

      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1' },
        turboSnap: {},
        onlyStoryFiles: ['src/Button.stories.js'],
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(expect.stringMatching(/UploadBuildMutation/), {
        buildId: '1',
        files: [{ contentHash: undefined, contentLength: 42, filePath: 'index.html' }],
        onlyStoryFiles: ['src/Button.stories.js'],
        turboSnapStatus: 'APPLIED',
      });
    });

    it('does not send onlyStoryFiles when TurboSnap did not run', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue(targetsResponse);
      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true });

      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        // onlyStoryFiles passed via the --only-story-files flag rather than computed by TurboSnap
        options: { onlyStoryFiles: ['src/Button.stories.js'] },
        fileInfo,
        announcedBuild: { id: '1' },
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(expect.stringMatching(/UploadBuildMutation/), {
        buildId: '1',
        files: [{ contentHash: undefined, contentLength: 42, filePath: 'index.html' }],
        turboSnapStatus: 'UNUSED',
      });
    });

    it('halts the pipeline without uploading when the build is SKIPPED, carrying the queried build fields', async () => {
      // In the case of a bypassed build, we query for all the information counts to return to the CLI/Action caller.
      const skippedBuild = {
        webUrl: 'https://www.chromatic.com/build?appId=abc&number=96',
        specCount: 5,
        componentCount: 3,
        testCount: 5,
        changeCount: 0,
        errorCount: 0,
        actualTestCount: 0,
        interactionTestFailuresCount: 0,
        actualCaptureCount: 0,
        inheritedCaptureCount: 12,
      };
      const client = { runQuery: vi.fn() };
      client.runQuery
        .mockResolvedValueOnce({
          uploadBuild: { build: { id: '2', status: 'SKIPPED' }, userErrors: [] },
        })
        .mockResolvedValueOnce({ prepareBuild: true })
        .mockResolvedValueOnce({ app: { build: skippedBuild } });

      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1', number: 42, reportToken: 'report-token' },
        onlyStoryFiles: [],
      } as any;
      const result = await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(
        expect.stringMatching(/SkippedBuildQuery/),
        { number: 42 },
        { headers: { Authorization: 'Bearer report-token' } }
      );
      expect(result).toEqual({
        kind: 'partial',
        output: expect.objectContaining({ skippedByTurboSnap: true, skippedBuild }),
      });
      expect(http.fetch).not.toHaveBeenCalled();
    });

    it('still halts the pipeline with an undefined skippedBuild when the query throws', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery
        .mockResolvedValueOnce({
          uploadBuild: { build: { id: '2', status: 'SKIPPED' }, userErrors: [] },
        })
        .mockResolvedValueOnce({ prepareBuild: true })
        .mockRejectedValueOnce(new Error('skipped build query failed'));

      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1', number: 42, reportToken: 'report-token' },
        onlyStoryFiles: [],
      } as any;
      const result = await runUpload(ctx);

      expect(result).toEqual({
        kind: 'partial',
        output: expect.objectContaining({ skippedByTurboSnap: true, skippedBuild: undefined }),
      });
      expect(vi.mocked(Sentry.captureException)).toHaveBeenCalled();
      expect(http.fetch).not.toHaveBeenCalled(); // we're not checking for sentinel files
    });

    // A 2.0 bail can still be bypassed with the 1.0 list, so only an applied 2.0 gets the credit.
    it.each([
      { bailed: false, enabled: 'TurboSnap 2.0 enabled' },
      { bailed: true, enabled: 'TurboSnap enabled' },
    ])('logs that $enabled bypassed the build when SKIPPED', async ({ bailed, enabled }) => {
      const skipLogger = new TestLogger();
      const ancestorBuild = {
        status: 'PASSED',
        webUrl: 'https://www.chromatic.com/build?appId=abc&number=95',
        snapshotCount: 54,
      };
      const client = { runQuery: vi.fn() };
      client.runQuery.mockResolvedValue({
        uploadBuild: {
          build: { id: '2', status: 'SKIPPED', ancestorBuilds: [ancestorBuild] },
          userErrors: [],
        },
      });

      const ctx = {
        client,
        env: environment,
        log: skipLogger,
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1' },
        onlyStoryFiles: [],
        turboSnapOutcome: { mechanism: 'v2', bailed },
      } as any;
      await uploadProject(depsFor(ctx), extractUploadInput(ctx));

      const [bypassed] = vi.mocked(skipLogger.info).mock.calls[0];
      expect(bypassed.split('\n').map((line: string) => line.trim())).toEqual([
        `✔ ${enabled}`,
        'Bypassed 54 snapshots because no frontend files were changed.',
      ]);
      expect(skipLogger.info).toHaveBeenCalledWith(buildFullyTurboSnapped({ ancestorBuild }));
    });

    it('prepares the skipped build so stats carry over from its ancestor', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockResolvedValue({
        uploadBuild: { build: { id: '2', status: 'SKIPPED' }, userErrors: [] },
      });

      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        // Use a different build ID so we know it uses the ID from the `uploadBuild` mutation
        announcedBuild: { id: '1' },
        onlyStoryFiles: [],
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).toHaveBeenCalledWith(
        expect.stringMatching(/PrepareBuild/),
        { buildId: '2', runtimeSpecs: [], skipped: true },
        { retries: 3 }
      );
    });

    it('still skips and reports to Sentry when preparing the skipped build fails', async () => {
      const error = new Error('prepare failed');
      const skipLogger = new TestLogger();
      const client = { runQuery: vi.fn() };
      client.runQuery
        .mockResolvedValueOnce({
          uploadBuild: { build: { id: '2', status: 'SKIPPED' }, userErrors: [] },
        })
        .mockRejectedValueOnce(error);

      const ctx = {
        client,
        env: environment,
        log: skipLogger,
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1' },
        onlyStoryFiles: [],
      } as any;
      const result = await runUpload(ctx);

      expect(result).toMatchObject({ kind: 'partial', output: { skippedByTurboSnap: true } });
      expect(skipLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to prepare skipped build 2'),
        error
      );
      expect(vi.mocked(Sentry.captureException)).toHaveBeenCalledWith(error);
      expect(http.fetch).not.toHaveBeenCalled();
    });

    it('does not prepare the build when it is not skipped', async () => {
      const client = { runQuery: vi.fn() };
      client.runQuery.mockReturnValue(targetsResponse);
      createReadStreamMock.mockReturnValue({ pipe: vi.fn() } as any);
      http.fetch.mockReturnValue({ ok: true });

      const ctx = {
        client,
        env: environment,
        log,
        http,
        sourceDir: '/static/',
        options: {},
        fileInfo,
        announcedBuild: { id: '1' },
        onlyStoryFiles: [],
      } as any;
      await runUpload(ctx);

      expect(client.runQuery).not.toHaveBeenCalledWith(
        expect.stringMatching(/PrepareBuild/),
        expect.anything(),
        expect.anything()
      );
    });
  });
});
