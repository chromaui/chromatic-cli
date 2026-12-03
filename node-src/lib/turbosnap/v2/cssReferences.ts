import path from 'path';

import { AbsolutePath, Stats } from '../../../types';
import { FilePath } from './graph';
import { ManifestInput } from './manifestInput';
import { normalizeStatsPath } from './paths';
import { VITE_STORIES_ENTRY_FILES } from './storyDetection';

/** The part of `ManifestInput` finding CSS references needs. */
export type CssReferenceContext = Pick<
  ManifestInput,
  'projectRoot' | 'projectFiles' | 'e2ePackage'
>;

/** The graph's files with the ones its CSS reaches that the stats leave out, and the CSS reaching each. */
export interface CssReferences {
  /**
   * The absolute on-disk path of each graph file, keyed by canonical path: the stats files given,
   * then the referenced files.
   */
  files: Map<FilePath, AbsolutePath>;
  /** The referenced files of each CSS file, all keyed by canonical path. */
  dependencies: Map<FilePath, Set<FilePath>>;
}

// A reference is a quoted CSS string, or an unquoted URL of at least one character, so a run of
// spaces after an unfinished `url(` can't be split between the `\s*`s around it. An escaped
// character, such as the `\)` in `url(./icon\).svg)`, is part of the reference, not its end.
//
// `@import "..."` (a space after `@import` optional, as in minified CSS) or `@import url(...)`; the
// reference, quotes included, is in one of two groups.
const IMPORT_REFERENCE =
  /@import(?:\s+url\(\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:\\.|[^\s"'()\\])+)\s*\)|\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'))/gi;
// `url(...)`, quoted or not, but not the tail of a longer name such as `my-url(`.
const URL_REFERENCE =
  /(?<![\w-])url\(\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:\\.|[^\s"'()\\])+)\s*\)/gi;
// The highest Unicode code point (U+10FFFF); a larger CSS escape stands for U+FFFD.
const MAX_CODE_POINT = 1_114_111;
const COMMENT = /\/\*[\s\S]*?\*\//g;
// A URL with a scheme (`https:`, `data:`), protocol-relative (`//`), rooted at the public directory
// (`/`), or a fragment (`#`, as in SVG filters). None names a file next to the stylesheet.
const NOT_RELATIVE = /^(?:[a-z][\d+.a-z-]*:|\/|#)/i;

/**
 * Finds the files the graph's CSS reaches through `url()` (including `@font-face` sources) and
 * `@import`, which the stats leave out, so their changes move the hashes of the stories that reach
 * the CSS. Vite resolves these references in its CSS plugin and registers the targets as watch files,
 * not as imports, so Storybook's Vite stats list a stylesheet but not the fonts, images and imported
 * stylesheets behind it; webpack and rsbuild list them as modules. A referenced stylesheet that the
 * stats leave out is read for references of its own.
 *
 * Runs only for Vite stats and `--vitest` builds, so webpack and rsbuild manifests stay as they are
 * even where their stats leave out an asset. Only references relative to the stylesheet that name a
 * file on disk count. A file the stats already name, such as an image a component also imports,
 * still gets the edge from the stylesheet, since the stats leave that edge out. Not covered: assets loaded
 * from JavaScript with `new URL(…, import.meta.url)`, and Sass, Less and Stylus sources, whose
 * partials resolve by rules plain CSS does not have.
 *
 * @param stats The stats file to parse.
 * @param context The project root, how to read the disk, and the E2E package, if any.
 * @param graphFiles The graph's files on disk, from `locateOnDiskFiles`.
 *
 * @returns The graph files with the referenced ones added, and the CSS files reaching them; the
 * graph files alone when the build is not a Vite build.
 */
export function findCssReferences(
  stats: Stats,
  context: CssReferenceContext,
  graphFiles: Map<FilePath, AbsolutePath>
): CssReferences {
  const references: CssReferences = { files: new Map(graphFiles), dependencies: new Map() };
  if (!isViteBuild(stats, context.e2ePackage)) return references;

  const pending = [...graphFiles].filter(([filePath]) => isCss(filePath));
  for (let next = pending.pop(); next; next = pending.pop()) {
    const [cssPath, cssAbsolutePath] = next;
    for (const candidates of readReferences(context.projectFiles.readText(cssAbsolutePath))) {
      const absolutePath = candidates
        .map((candidate) => path.resolve(path.dirname(cssAbsolutePath), candidate))
        .find((candidate) => context.projectFiles.isFile(candidate));
      if (!absolutePath) continue;
      const filePath = normalizeStatsPath(absolutePath, context.projectRoot);
      if (filePath === cssPath) continue;

      const dependencies = references.dependencies.get(cssPath) ?? new Set();
      references.dependencies.set(cssPath, dependencies.add(filePath));
      if (references.files.has(filePath)) continue;
      references.files.set(filePath, absolutePath);
      if (isCss(filePath)) pending.push([filePath, absolutePath]);
    }
  }
  return references;
}

/**
 * Whether the stats come from a Vite build: a Storybook built with Vite, recognized by its stories
 * entry, or a `--vitest` build, whose stats Vite's module graph produces too.
 *
 * @param stats The stats file to parse.
 * @param e2ePackage The E2E package of the build, if any; see `ManifestInput.e2ePackage`.
 *
 * @returns Whether the build is a Vite build.
 */
function isViteBuild(stats: Stats, e2ePackage: string | undefined): boolean {
  if (e2ePackage === '@chromatic-com/vitest') return true;
  return stats.modules.some(
    (module) =>
      VITE_STORIES_ENTRY_FILES.has(module.name) ||
      (module.reasons ?? []).some(
        (reason) => reason.moduleName !== null && VITE_STORIES_ENTRY_FILES.has(reason.moduleName)
      )
  );
}

function isCss(filePath: FilePath): boolean {
  return filePath.endsWith('.css');
}

/**
 * Lists the relative references in a stylesheet, without their query or fragment, each as the paths
 * it may name, in the order to try them. A `url()` is percent-decoded as Vite's asset resolver does.
 * An `@import` is resolved as a path, as Vite's CSS import resolver does: kept as spelled, and
 * then tried with `.css` added, as Vite does even for a name with a dot, such as `./theme.dark`.
 *
 * @param css The stylesheet's text.
 *
 * @returns The candidate paths of each relative reference, in no particular order.
 */
function readReferences(css: string): string[][] {
  const text = css.replaceAll(COMMENT, '');
  const imports = [...text.matchAll(IMPORT_REFERENCE)].map((match) => match.slice(1).join(''));
  // Imports are taken out first, so `@import url(...)` is read as an import and not as a `url()`.
  const urls = [...text.replaceAll(IMPORT_REFERENCE, '').matchAll(URL_REFERENCE)].map(
    (match) => match[1]
  );
  return [
    ...relativeReferences(urls).map((reference) => [decodePathname(reference)]),
    ...relativeReferences(imports).map((reference) => [reference, `${reference}.css`]),
  ];
}

/**
 * Keeps the references relative to the stylesheet, unescaped and without their query or fragment.
 *
 * @param references The references as written, quotes included.
 *
 * @returns The relative references.
 */
function relativeReferences(references: string[]): string[] {
  return references
    .map((reference) => unescapeCss(unquote(reference)).trim())
    .filter((reference) => reference !== '' && !NOT_RELATIVE.test(reference))
    .map((reference) => reference.split(/[?#]/)[0]);
}

/**
 * Removes the quotes around a CSS string, leaving an unquoted URL as it is.
 *
 * @param text A quoted CSS string or an unquoted URL.
 *
 * @returns The text between the quotes.
 */
function unquote(text: string): string {
  return /^["']/.test(text) ? text.slice(1, -1) : text;
}

/**
 * Resolves CSS escapes, as in `url('./my\ image.png')` or `\41`, to the characters they stand for.
 *
 * @param text The text of a CSS string or unquoted URL.
 *
 * @returns The text with its escapes resolved.
 */
function unescapeCss(text: string): string {
  return text.replaceAll(/\\(?:([\da-f]{1,6})\s?|(.))/gi, (_, hex?: string, character?: string) => {
    if (!hex) return character ?? '';
    const codePoint = Number.parseInt(hex, 16);
    return codePoint === 0 || codePoint > MAX_CODE_POINT
      ? '\uFFFD'
      : String.fromCodePoint(codePoint);
  });
}

/**
 * Decodes the percent escapes in a URL's path, as in `./my%20image.png`, with `decodeURI` as Vite's
 * CSS resolver does, so reserved escapes such as `%2B` stay as written. A malformed escape is kept
 * as written too.
 *
 * @param pathname The URL's path, without its query or fragment.
 *
 * @returns The path as a file name.
 */
function decodePathname(pathname: string): string {
  try {
    return decodeURI(pathname);
  } catch {
    return pathname;
  }
}
