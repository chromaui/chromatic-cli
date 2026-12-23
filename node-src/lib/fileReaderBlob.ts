import { createReadStream, ReadStream } from 'fs';

/**
 * A Blob-like file that node-fetch's FormData streams from disk, reporting each chunk read to
 * `onProgress`.
 */
export class FileReaderBlob {
  readStream: ReadStream;
  size: number;

  readonly [Symbol.toStringTag] = 'Blob';
  constructor(filePath: string, contentLength: number, onProgress: (delta: number) => void) {
    this.size = contentLength;
    this.readStream = createReadStream(filePath);
    this.readStream.on('data', (chunk: Buffer | string) => onProgress(chunk.length));
  }

  stream() {
    return this.readStream;
  }
}
