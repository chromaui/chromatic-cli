import { createWriteStream, type WriteStream } from 'fs';

export async function openLogFileStream(filePath: string): Promise<WriteStream> {
  const stream = createWriteStream(filePath);
  return new Promise((resolve, reject) => {
    stream.on('open', () => resolve(stream));
    stream.on('error', reject);
  });
}
