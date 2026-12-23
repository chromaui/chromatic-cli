import { getRedactedSecrets } from '../log';
import { scrubSecrets } from '../utilities';

const MAX_TEXT_LENGTH = 8000;

function preservePathTail(match: string): string {
  const lineCol = match.match(/:\d+(?::\d+)?$/)?.[0] ?? '';
  const pathPart = lineCol ? match.slice(0, -lineCol.length) : match;
  const filename = pathPart.match(/(?:\\ |[^/\\])+$/)?.[0] ?? '';
  return filename ? `<path>/${filename}${lineCol}` : `<path>${lineCol}`;
}

/**
 * Remove the run's own secrets, double-quoted or backticked text, emails and paths from text sent
 * as telemetry, such as a stack trace or a build command. It can't tell other secrets from ordinary
 * text, so never pass it a command's output.
 *
 * @param text The text to sanitize.
 *
 * @returns Sanitized text, or empty string if none provided.
 */
export function sanitizeForTelemetry(text: string | undefined): string {
  if (!text) return '';
  return (
    // Redact first: a secret cut short or partly masked as a path would no longer match.
    scrubSecrets(text, getRedactedSecrets())
      .slice(0, MAX_TEXT_LENGTH)
      // Content wrapped in double quotes or backticks (common carrier of secrets).
      // Single quotes deliberately excluded to avoid eating apostrophes.
      .replaceAll(/(["`]).*?\1/g, '<redacted>')
      // Email addresses (local-part@domain.tld).
      .replaceAll(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '<email>')
      // File paths:
      //   dir/... or dir\... — relative and home paths: a whole word with a slash or backslash in
      //                        it, whatever its characters, except a package scope such as
      //                        `@scope/name`. The word starts after whitespace or `(='"`,:`, so
      //                        `--flag=`, `node:` and a stack frame's `(` stay.
      //   /...               — unix absolute paths (also matches URL authority `//host`)
      //   C:\...             — windows paths
      // `[^\s)]` stops at whitespace (incl. newlines) and closing paren from stack frames. A space
      // escaped with a backslash, as the CLI writes one in a build command's paths, doesn't stop it.
      .replaceAll(
        /(?<=^|[\s(='"`,:])(?![@(])(?:\\ |[^\s/\\='"`,:])+(?:\/|\\(?! ))(?:\\ |[^\s)])+|\/(?:\\ |[^\s)])+|[A-Za-z]:\\(?:\\ |[^\s)])+/g,
        preservePathTail
      )
  );
}
