---
name: open-pull-requests
description: Picks the version bump and release labels for a chromatic-cli pull request, adds the `ai-review` label that turns on CodeRabbit's and Greptile's reviews and approvals, and writes its `## Release Notes` section, the customer-facing note auto copies into the GitHub release and CHANGELOG.md. Use when opening a PR, changing a PR's labels, asking why CodeRabbit or Greptile didn't review or approve a PR or why `Capture review` fails, editing a PR body, or writing release notes. Not for the rest of the PR description, or for verifying the change (verify-chromatic-cli).
---

# Open pull requests

This repo releases with [auto](https://intuit.github.io/auto/) (the `auto` key in `package.json`). When a release runs (on a merge to `main` that changes the published package or its dependencies, per `push.paths` in `.github/workflows/release.yml`, unless that PR is labelled `skip-release`), auto reads every PR merged since the last release: their labels decide the version, and their bodies supply the release notes at the top of the GitHub release and `CHANGELOG.md`. So every PR needs the right labels, and some PRs need a `## Release Notes` section.

## Labels

`check-labels` fails a PR unless it has exactly one label from each pair below, and fails while `DO NOT MERGE` is set. Add both when you open the PR (`gh pr create --label <bump> --label <release>`) without asking, and fix them with `gh pr edit` if later commits change the answer. Say which labels you chose and why in your reply. When the user names labels, use theirs. Never add `DO NOT MERGE` unless asked.

1. **Version bump, one of `major`, `minor`, `patch`.** Judge it by what users of the published `chromatic` package see.
   - `major`: a breaking change, such as a removed or renamed flag or config option, a changed exit code, changed output that users parse, or a dropped Node version.
   - `minor`: a new flag, option, subcommand, or feature.
   - `patch`: everything else, including bug fixes, performance work, refactors, and changes to docs, tests, CI, and agent files.

   Pick the bump as carefully on a `skip-release` PR: the next release takes the highest bump of every PR merged since the last one, and the bump label also decides the PR's heading in `CHANGELOG.md` (💥 Breaking Change, 🚀 Enhancement, or 🐛 Bug Fix).
2. **Release, one of `release`, `skip-release`.** Default to `skip-release`; changes without a release ship with the next one.
   - `release`: a change in `bin-src/`, `node-src/`, `action-src/`, or `action.yml` that users need published on its own, such as a bug fix or new flag they are waiting on, or a field the index depends on.
   - `skip-release`: everything else, including docs, tests, CI, tooling, agent files (`.agents/`, `AGENTS.md`), output wording, debug logging, and fixes another PR's release will ship.

## CodeRabbit and Greptile review

CodeRabbit and Greptile review a PR into `main` automatically only while it has the `ai-review` label (`auto_review.labels` in `.coderabbit.yaml`, `labels` in `.greptile/config.json`). Both start when the label is added, review again on each new push while it stays, and skip drafts until they're marked ready. CodeRabbit pauses after five reviewed pushes until an org member comments `@coderabbitai resume`. Add `--label ai-review` when you open a PR from a branch in this repo, without asking, unless the user says not to. Adding a label needs triage or write access, so an outside contributor can't add it; a maintainer adds it after reading their PR. Org members can also ask for a single review by commenting `@coderabbitai review` or `@greptileai` (on a draft, `@greptileai review this draft`).

CodeRabbit approves once it has reviewed the latest commit, its threads are resolved, no pre-merge check fails, and it rates the merge risk moderate or lower. Greptile can approve a clean 5/5 review that it rates medium risk or lower (`autoApprove` in `.greptile/config.json`, when auto-approve is also on in Greptile's dashboard), even with unresolved threads. The required `Capture review` check (`.github/workflows/capture-review.yml`) decides whether either approval is enough to merge:

- **A PR into `main` that a Capture member opened from a branch in this repo, where everyone who created or pushed to its branch is on Capture:** CodeRabbit's or Greptile's approval is enough. GitHub's "Update branch" button counts as a push by someone outside Capture. When the check can't read the branch's activity, it asks for a Capture approval instead; rerun the failed job, or request Capture's review.
- **Any other PR into `main`**, including forks, Dependabot, and Capture PRs whose branch someone else created or pushed to: the check fails until a member of `@chromaui/capture` approves the latest commit. Request a review from that team.
- **A PR in a GitHub stack that lands on `main`:** judged by the rules above as if its base were `main`, as GitHub judges it. GitHub merges a PR in a stack only once every PR below it passes too.
- **Any other PR whose base isn't `main`**, including a PR into another PR's branch that isn't in a GitHub stack: the check fails whatever the approvals. Once the base is `main`, edit the PR or push to run it again.
- **A PR that changes `.github/`, `.coderabbit.yaml`, or `.greptile/`:** neither bot approves it, and CODEOWNERS requires another Capture member's approval.

## Release Notes

Without a note, customers see only a list of PR titles and can't tell what matters. Add a `## Release Notes` section whenever a customer could notice the change and the PR title doesn't already say what they need to know: new or changed behavior, flags, defaults, output, errors, or requirements such as a Node version or a dependency they configure. Leave it out for refactors, tests, CI, and dependency bumps customers can't see, and when the title already covers it.

- **Write for customers, not reviewers.** Lead with what changed for them in one sentence, then who it affects, what they need to do, and how to opt out when there is a way. Keep it to one to four short paragraphs of plain prose. Auto puts the PR title and link above the note, so don't repeat the title.
- **Keep it public-safe.** Follow "This repository is public" in `AGENTS.md`, and leave out implementation detail customers don't need.
- **`skip-release` PRs need one too.** Auto collects the notes of every PR merged since the last release, so a `skip-release` PR's note ships with the next release.
- **Bot commits drop the note.** Auto drops the section when any commit on the PR is by a bot on auto's list, such as Dependabot. Put the note on a PR with only human commits, as #1779 did for the dotenv 18 bump in #1767.
- **Auto finds the section by its heading.** The heading line must be exactly `## Release Notes`, with no emoji or other text. Auto copies everything after it up to the next `#` or `##` heading or the first HTML comment (`scripts/endReleaseNotesAtComment.cjs` cuts there so review bots' summary blocks stay out), so make it the last section of the body and put no headings or HTML comments inside it. Auto reads the PR body when the release runs, so an edit after merge still ships if the release hasn't gone out.

Example, from #1779:

```markdown
## Release Notes

dotenv 18 no longer supports `.env.vault`. If you keep your Chromatic project token in an encrypted `.env.vault` and decrypt it with `DOTENV_KEY`, move the token to a regular `.env` file or an environment variable, or the CLI fails with "Missing project token". The `dotenv_config_path=` option is also no longer read.
```
