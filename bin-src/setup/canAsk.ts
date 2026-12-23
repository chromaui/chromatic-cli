import { type Flags, isInteractive } from '../../node-src/options';

/**
 * Whether init may stop for a question. Only when someone can answer: in CI a prompt would hold
 * the job forever, and --yes promises no questions. Init takes no build options, so it reads the
 * CI variable itself.
 *
 * @param flags The command's flags.
 * @param flags.yes --yes.
 *
 * @returns true when there's a terminal to answer on and --yes isn't set.
 */
export function canAsk(flags: { yes?: boolean }) {
  return !!process.stdin.isTTY && !!process.stdout.isTTY && !process.env.CI && !flags.yes;
}

/**
 * Whether doctor may stop for a question: when a build with the same flags would be interactive,
 * stdin is a terminal to answer on, and --yes isn't set.
 *
 * @param flags The main command's flags.
 * @param yes --yes.
 *
 * @returns true when doctor may ask.
 */
export function doctorCanAsk(flags: Flags, yes?: boolean) {
  return !!process.stdin.isTTY && isInteractive(flags) && !yes;
}
