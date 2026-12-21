import { type Stats, statSync } from 'fs';

/**
 * Whether a path is a file, following symlinks. Use it instead of `existsSync`, which is also true
 * for a folder.
 *
 * @param path The path.
 *
 * @returns True when it's a file. False when nothing is there, it's another kind, or the CLI can't
 * tell, as `existsSync` is false whenever it can't stat the path.
 */
export const isFile = (path: string) => !!statPath(path)?.isFile();

/**
 * Whether a path is a folder, following symlinks. Use it instead of `existsSync`, which is also true
 * for a file.
 *
 * @param path The path.
 *
 * @returns True when it's a folder. False when nothing is there, it's another kind, or the CLI
 * can't tell, as `existsSync` is false whenever it can't stat the path.
 */
export const isDirectory = (path: string) => !!statPath(path)?.isDirectory();

// Never throws, like the existsSync calls these replace, so a path the CLI can't stat (a missing
// path, a dangling symlink, a path under a file, a symlink loop, a name too long or with a null
// byte, or one behind a folder it can't search) reads as nothing there instead of failing a run.
function statPath(path: string): Stats | undefined {
  try {
    // Without throwIfNoEntry, every way of finding nothing goes through the catch, on every Node
    // release and under Yarn Plug'n'Play's patched fs.
    return statSync(path);
  } catch {
    return undefined;
  }
}
