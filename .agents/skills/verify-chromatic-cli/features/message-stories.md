# Message stories

The repo's own Storybook renders the CLI's terminal output, messages, task frames and the metadata index page as stories, and Chromatic's UI Tests snapshot them. A change to a message, a task's terminal text or `.storybook/` must leave every story it doesn't mean to change rendering the same HTML. `stories` builds a checkout's Storybook, renders every story in a headless browser through Storybook's own preview, and writes each story's rendered HTML to one JSON file, so two refs compare with `cmp`.

## Sub-features

- `stories-unchanged` shows that every story renders the same HTML at the merge base and at the head, for a change that must not alter output.
- `stories-changed` lists exactly the stories a change means to alter, with the rest unchanged.
- `stories-errors` shows that no story fails to render, and names the one that throws or never finishes loading.

## How to get to it (user POV)

- Run `yarn storybook` or `yarn build-storybook` in this repo and open a `CLI/` or `HTML/` story.
- Chromatic's `UI Tests` check on a pull request snapshots the same stories.

## Driving it with control-chromatic

Preconditions:

- The checkout's dependencies are installed and `agent-browser` is on `PATH` (it is in an orb). `stories` builds its own Storybook, so it needs neither `$S setup` nor a CLI build.
- A worktree of the base ref: `BASE=$(git merge-base HEAD origin/main)`, then `$S build-ref main "$BASE"`, which leaves it at `$WORK/cli-main` (it also builds the CLI there, which `stories` doesn't need).

- **Base.** Run `$S stories stories-main --cwd "$WORK/cli-main"`. It prints `==> rendering every story of <dir>`, then `<n> stories, 0 failed to render: <path>`, and exits `0`. `$EVIDENCE/stories-main/stories.json` maps each story ID to its rendered HTML; `command.txt` names the directory and its commit. A full pass of about 370 stories takes under a minute after the Storybook build.
- **Head.** Run `$S stories stories-branch` for this checkout as it is, uncommitted changes included. Same output shape.
- **Unchanged.** `cmp "$EVIDENCE/stories-main/stories.json" "$EVIDENCE/stories-branch/stories.json"` exits `0`. When it doesn't, list the stories that differ with `jq -n --slurpfile a "$EVIDENCE/stories-main/stories.json" --slurpfile b "$EVIDENCE/stories-branch/stories.json" '[($a[0] + $b[0]) | keys[] as $k | select($a[0][$k] != $b[0][$k]) | $k]'`. Every ID it prints is a difference the change has to mean.
- **Errors.** `jq '[to_entries[] | select(.value | test("^(ERRORED|THREW|SKIPPED): |^timeout$")) | .key]' "$EVIDENCE/stories-branch/stories.json"` is `[]`. A story that throws keeps `THREW: <message>` as its value, so a change that breaks one shows up here and in the comparison. A story that doesn't finish rendering within 10 seconds, such as one whose loader never resolves, keeps `timeout`, and the run stops there: every later story keeps `SKIPPED: <id> timed out`, and the summary counts them all as failed.

## Gotchas

- Compare two `stories` runs, never a run against a `yarn storybook` dev server: the dev server and a build can order or inline assets differently.
- `stories` renders through the same `preview.ts` decorator and `.storybook/main.ts` stand-in `process` the Storybook build uses, so any change those two make to a story's output is in the HTML. Rendering story functions in Node instead skips both.
- Story IDs come from the build's `index.json`. A renamed or added story appears on one side only, so the `jq` comparison lists it.
- Each run builds its own Storybook into `$WORK/stories-<label>`; pick a new label, or run `cleanup`, to render the same label again. A rerun deletes the label's old `stories.json` before anything else, even when it then refuses to run, and the new file appears only after the browser's results are read whole, so a run that fails leaves no file to compare by mistake.
