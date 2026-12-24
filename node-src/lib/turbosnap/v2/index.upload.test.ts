import * as Sentry from '@sentry/node';
import { describe, expect, it, vi } from 'vitest';

import {
  FailureLogLevel,
  setup,
  STORY,
  trace,
  uploaded,
  writtenManifest,
} from './__fixtures__/traceChangedFiles';

// The only boundary the module cannot describe as a value stays mocked: error reporting, whose whole
// job is a side effect. The network is faked through the injected client rather than the api module,
// so the mutation input the Index receives is the thing asserted. Everything below traceChangedFiles
// — the manifest build and its serialization — runs for real against the disk described in `disk`.
vi.mock('@sentry/node', () => ({
  captureException: vi.fn(),
}));

describe('traceChangedFiles', () => {
  it('falls back when uploading the hashes to the Index fails', async () => {
    const fixture = setup();
    const error = Object.assign(new Error('request timed out'), { code: 'ETIMEDOUT' });
    fixture.runQuery.mockRejectedValue(error);

    await expect(trace(fixture)).resolves.toEqual({ status: 'fallback' });

    expect(Sentry.captureException).toHaveBeenCalledWith(error);
    // The manifest is still written before the upload, so the failure remains debuggable.
    expect(writtenManifest(fixture).storyFiles).toEqual({ [STORY]: expect.any(String) });
  });

  it('falls back without logging success when the Index refuses the upload', async () => {
    const fixture = setup();
    fixture.runQuery.mockResolvedValue({
      buildUploadHashes: {
        errors: [{ message: 'Uploading hashes is only allowed for announced builds.' }],
      },
    });

    await expect(trace(fixture)).resolves.toEqual({ status: 'fallback' });

    expect(Sentry.captureException).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('Uploading hashes is only allowed for announced builds.'),
      })
    );
    expect(fixture.log.debug).not.toHaveBeenCalledWith(
      expect.stringContaining('Uploaded hashes for TurboSnap 2.0')
    );
  });

  // A build where the Index ran every test should say why hash-based TurboSnap bailed, without
  // changing what the build does.
  it('returns and logs why the Index bailed and still falls back to v1', async () => {
    const fixture = setup();
    fixture.runQuery.mockResolvedValue({
      buildUploadHashes: {
        build: {
          turboSnapStatus: 'BAILED',
          turboSnapMechanism: 'HASH_BASED',
          turboSnapHashBailReason: 'NO_ANCESTOR_HASHES',
        },
      },
    });

    await expect(trace(fixture)).resolves.toEqual({
      status: 'fallback',
      hashBased: { bailed: true, bailReason: 'NO_ANCESTOR_HASHES' },
    });

    expect(fixture.runQuery.mock.calls[0][0]).toContain('turboSnapHashBailReason');
    expect(fixture.log.debug).toHaveBeenCalledWith(
      expect.stringMatching(
        /^Uploaded hashes for TurboSnap 2\.0 .*"turboSnapHashBailReason":"NO_ANCESTOR_HASHES"/
      )
    );
    expect(fixture.log.debug).toHaveBeenCalledWith(
      expect.stringMatching(/^Uploaded hashes for TurboSnap 2\.0 .*"turboSnapStatus":"BAILED"/)
    );
    expect(fixture.log.debug).toHaveBeenCalledWith(
      expect.stringMatching(
        /^Uploaded hashes for TurboSnap 2\.0 .*"turboSnapMechanism":"HASH_BASED"/
      )
    );
    expect(fixture.log.info).not.toHaveBeenCalled();
    expect(fixture.log.error).not.toHaveBeenCalled();
  });

  // Without the turboSnapHash feature the Index records a reason but leaves the build to v1.
  it('returns no hash-based decision when the Index did not apply TurboSnap 2.0', async () => {
    const fixture = setup();
    fixture.runQuery.mockResolvedValue({
      buildUploadHashes: {
        build: {
          turboSnapStatus: null,
          turboSnapMechanism: null,
          turboSnapHashBailReason: 'UNAVAILABLE',
        },
      },
    });

    await expect(trace(fixture)).resolves.toEqual({ status: 'fallback' });
  });

  // The Index still stores the hashes of a build that did not request TurboSnap, but must not apply
  // TurboSnap to it.
  it('tells the Index when the user did not request TurboSnap', async () => {
    const fixture = setup();

    await trace(fixture, {}, 'debug', { onlyChanged: false });

    expect(uploaded(fixture).flags).toEqual({ onlyChanged: false });
  });

  it.each<[FailureLogLevel, FailureLogLevel]>([
    ['error', 'debug'],
    ['debug', 'error'],
  ])('logs a refusal at the level the caller gave (%s)', async (level, otherLevel) => {
    const fixture = setup();
    fixture.runQuery.mockResolvedValue({
      buildUploadHashes: { errors: [{ message: 'Uploading hashes is not allowed.' }] },
    });

    await expect(trace(fixture, {}, level)).resolves.toEqual({ status: 'fallback' });

    expect(fixture.log[level]).toHaveBeenCalledWith(
      'Failed to upload hashes for TurboSnap 2.0',
      expect.objectContaining({
        message: expect.stringContaining('Uploading hashes is not allowed'),
      })
    );
    expect(fixture.log[otherLevel]).not.toHaveBeenCalledWith(
      'Failed to upload hashes for TurboSnap 2.0',
      expect.anything()
    );
  });

  it('names the refusal even when the Index sends an error without a message', async () => {
    const fixture = setup();
    fixture.runQuery.mockResolvedValue({ buildUploadHashes: { errors: [{}] } });

    await expect(trace(fixture)).resolves.toEqual({ status: 'fallback' });

    expect(fixture.log.error).toHaveBeenCalledWith(
      'Failed to upload hashes for TurboSnap 2.0',
      expect.objectContaining({
        message: 'The backend API rejected the hash upload: unknown error',
      })
    );
  });
});
