// An `auto` plugin, loaded from the `auto.plugins` list in package.json.
//
// `auto` copies a PR's `## Release Notes` section into the GitHub release, CHANGELOG.md and the
// Slack post, up to the next heading of the same level or auto's own canary block. Bots that edit
// the PR body, such as a code review agent's summary, mark their block with HTML comments, often
// before a heading, so when Release Notes is the last section those comments end up in the
// published notes. People don't write HTML comments in release notes, so this ends the section at
// the first one by cutting the PR body there before `auto` reads it. Only the changelog reads this
// copy of the body; auto's canary comment and the `released` plugin fetch their own.
const RELEASE_NOTES_HEADING = /^#{0,5} *[Rr]elease [Nn]otes\r?$/;

module.exports = class EndReleaseNotesAtCommentPlugin {
  name = 'end-release-notes-at-comment';

  apply(auto) {
    auto.hooks.onCreateLogParse.tap(this.name, (logParse) => {
      // `auto` adds the PR body in its own `parseCommit` tap, which runs before this one.
      logParse.hooks.parseCommit.tap(this.name, (commit) => {
        if (!commit.pullRequest?.body) return commit;

        const lines = commit.pullRequest.body.split('\n');
        const notesStart = lines.findIndex((line) => RELEASE_NOTES_HEADING.test(line));
        if (notesStart === -1) return commit;

        const notesEnd = lines.findIndex(
          (line, index) => index > notesStart && line.trimStart().startsWith('<!--')
        );
        if (notesEnd !== -1) commit.pullRequest.body = lines.slice(0, notesEnd).join('\n');
        return commit;
      });
    });
  }
};
