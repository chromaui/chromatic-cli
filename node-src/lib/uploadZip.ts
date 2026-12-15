import retry from 'async-retry';
import { filesize } from 'filesize';
import { FormData } from 'formdata-node';
import { Response } from 'node-fetch';

import { Context, TargetInfo } from '../types';
import { FileReaderBlob } from './fileReaderBlob';
import { uploadTimeout } from './uploadTimeout';

/**
 * Upload a zip to Chromatic instead of individual files.
 *
 * @param ctx The logger, HTTP client, environment, and options (for the abort signal).
 * @param target The zip information to upload.
 * @param onProgress A callback to report progress on the upload.
 *
 * @returns A promise that resolves when the zip is uploaded.
 */
export async function uploadZip(
  ctx: Pick<Context, 'log' | 'http' | 'env' | 'options'>,
  target: TargetInfo & { contentLength: number; localPath: string },
  onProgress: (progress: number) => void
) {
  const { experimental_abortSignal: signal } = ctx.options;
  const { contentLength, filePath, formAction, formFields, localPath } = target;
  let totalProgress = 0;

  ctx.log.debug(`Uploading ${filePath} (${filesize(contentLength)})`);

  return retry(
    async (bail) => {
      if (signal?.aborted) {
        return bail(signal.reason || new Error('Aborted'));
      }

      const blob = new FileReaderBlob(localPath, contentLength, (delta) => {
        totalProgress += delta;
        onProgress?.(totalProgress);
      });

      const formData = new FormData();
      for (const [k, v] of Object.entries(formFields)) {
        formData.append(k, v);
      }
      formData.append('file', blob);

      // The zip uploads alone, so it gets the whole link.
      const timeout = uploadTimeout(ctx.env, contentLength, 1);
      let result: Response;
      try {
        result = await ctx.http.fetch(
          formAction,
          {
            // @ts-expect-error -  TS is not correctly resolving FormData in the types, but it is supported.
            body: formData,
            method: 'POST',
            signal: AbortSignal.any([signal, timeout].filter((each) => each !== undefined)),
          },
          { retries: 0 } // already retrying the whole operation
        );
      } catch (err) {
        if (signal?.aborted) return bail(signal.reason);
        // node-fetch rejects any abort with the same AbortError, so name a timeout instead.
        throw timeout.aborted ? timeout.reason : err;
      }

      if (!result.ok) {
        ctx.log.debug(`Uploading ${localPath} failed: %O`, result);
        throw new Error(localPath);
      }
      ctx.log.debug(`Uploaded ${filePath} (${filesize(contentLength)})`);
    },
    {
      retries: ctx.env.CHROMATIC_RETRIES,
      onRetry: (err: Error) => {
        totalProgress = 0;
        ctx.log.debug('Retrying upload for %s, %O', localPath, err);
        onProgress(totalProgress);
      },
    }
  );
}
