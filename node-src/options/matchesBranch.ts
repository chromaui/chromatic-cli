import picomatch from 'picomatch';

/**
 * Whether `glob` matches `branch`, with picomatch's `bash` option. A boolean is returned as it is,
 * and an empty glob is false.
 */
export default function matchesBranch(branch: string, glob: boolean | string) {
  return typeof glob === 'string' && glob.length > 0
    ? picomatch(glob, { bash: true })(branch)
    : !!glob;
}
