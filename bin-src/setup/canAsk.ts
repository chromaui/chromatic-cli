/**
 * Whether doctor or init may stop for a question. Only when someone can answer: in CI a prompt
 * would hold the job forever. --yes promises no questions, and as in a build, --ci, --debug and
 * --no-interactive mean no questions too.
 *
 * @param flags The command's flags.
 * @param flags.yes --yes.
 * @param flags.ci --ci.
 * @param flags.debug --debug.
 * @param flags.interactive false for --no-interactive.
 *
 * @returns true when there's a terminal to answer on and no flag rules out questions.
 */
export function canAsk(flags: {
  yes?: boolean;
  ci?: boolean;
  debug?: boolean;
  interactive?: boolean;
}) {
  return (
    !!process.stdin.isTTY &&
    !!process.stdout.isTTY &&
    !process.env.CI &&
    !flags.yes &&
    !flags.ci &&
    !flags.debug &&
    flags.interactive !== false
  );
}
