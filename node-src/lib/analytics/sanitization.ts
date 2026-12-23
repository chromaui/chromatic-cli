import { parseCommandString } from 'execa';

import { getRedactedSecrets } from '../log';
import { scrubSecrets } from '../utilities';

const MAX_TEXT_LENGTH = 8000;

function preservePathTail(match: string): string {
  const lineCol = match.match(/:\d+(?::\d+)?$/)?.[0] ?? '';
  const pathPart = lineCol ? match.slice(0, -lineCol.length) : match;
  const filename = pathPart.match(/[^/\\]+$/)?.[0] ?? '';
  return filename ? `<path>/${filename}${lineCol}` : `<path>${lineCol}`;
}

/**
 * Remove the run's own secrets, double-quoted or backticked text, emails and absolute paths from
 * text sent as telemetry, such as a stack trace. It can't tell other secrets from ordinary text, so
 * never pass it a command's output. Pass a command to `sanitizeCommandForTelemetry` instead.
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
      //   ~/... or ~user/... — home-relative paths
      //   /...               — unix absolute paths (also matches URL authority `//host`)
      //   C:\...             — windows paths
      // `[^\s)]` stops at whitespace (incl. newlines) and closing paren from stack frames.
      .replaceAll(/~\w*\/[^\s)]+|\/[^\s)]+|[A-Za-z]:\\[^\s)]+/g, preservePathTail)
  );
}

/**
 * Sanitize a command for telemetry. Each argument the CLI runs it with (execa's
 * `parseCommandString`) that holds a slash or backslash becomes `<path>/` and its last segment,
 * after any `--flag=`, so no folder name gets through whatever characters it uses.
 *
 * @param command The command to sanitize.
 *
 * @returns Sanitized command, or empty string if none provided.
 */
export function sanitizeCommandForTelemetry(command: string | undefined): string {
  if (!command) return '';
  // Redact first, as `sanitizeForTelemetry` does: a secret split into path segments would no longer match.
  // Quoted text goes before the split too, since the split would cut a quoted value with a space in
  // it in two. Single quotes count here, but only as whole arguments: a quote opens after whitespace
  // or `=` and closes before whitespace, so an apostrophe inside a folder name such as `bob's/` can't
  // pair with a later quote and leave that value outside the span.
  const scrubbed = scrubSecrets(command, getRedactedSecrets()).replaceAll(
    /(?<=^|[\s=])(["'`]).*?\1(?=\s|$)/g,
    '<redacted>'
  );
  return parseCommandString(scrubbed)
    .map((argument) => {
      const [, flag = '', value = ''] = /^(-[^=]*=)?(.*)$/s.exec(argument) ?? [];
      if (!/[/\\]/.test(value)) return sanitizeForTelemetry(argument);
      const name = value.split(/[/\\]/).at(-1) ?? '';
      return `${sanitizeForTelemetry(flag)}<path>/${sanitizeForTelemetry(name).replaceAll(' ', String.raw`\ `)}`;
    })
    .join(' ');
}
