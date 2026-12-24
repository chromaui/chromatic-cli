/**
 * This file is for testing purposes only
 */

// global "date"
let date = Date.now() - 100 * 1000;
function nextDate() {
  date += 1000;
  return new Date(date).toString();
}

type Hash = string;
type Line = [Hash, false | Hash | Hash[]];
type CommitMap = Record<Hash, { hash: Hash; committedAt: number }>;

async function generateCommit(
  runGit: (command: string) => Promise<{ stdout: string; stderr: string }>,
  [name, parentNames]: Line,
  commitMap: CommitMap
) {
  const parentCommits = [parentNames]
    .flat()
    .filter(
      (parentName): parentName is Hash => !!parentName && Object.hasOwn(commitMap, parentName)
    )
    .map((parentName) => commitMap[parentName].hash);

  const randomBranchName = `temp-${Math.random().toString().slice(2)}`;
  const commitEnvironment = `GIT_COMMITTER_DATE='${nextDate()}'`;
  if (parentCommits.length === 0) {
    await runGit(`git checkout --orphan ${randomBranchName}`);
    await runGit(`${commitEnvironment} git commit -m ${name} --allow-empty`);
  } else {
    await runGit(`git checkout ${parentCommits[0]}`);

    await (parentCommits.length > 1
      ? runGit(`${commitEnvironment} git merge -m ${name} ${parentCommits.slice(1).join(' ')}`)
      : runGit(`${commitEnvironment} git commit -m ${name} --allow-empty`));
  }
  const gitShowString = await runGit(`git show --format=%H,%ct`);
  const [hash, committedAt] = gitShowString.stdout.trim().split(',');

  return { hash, committedAt: Number.parseInt(committedAt, 10) };
}

/**
 * Create a git repository from a description, `[[name, parentNames]]`, where `parentNames` is
 * `false` for a root commit, one name, or an array of names for a merge commit. Commit times
 * increase down the list.
 *
 * @returns A map from each name to its commit's `hash` and `committedAt`.
 */
export default async function generateGitRepository(runGit, description) {
  await runGit(`git init`);
  await runGit(`git config user.email test@test.com`);
  await runGit(`git config user.name Test McTestface`);
  const commitMap: CommitMap = {};
  async function runLines([line, ...lines]: Line[]) {
    commitMap[line[0]] = await generateCommit(runGit, line, commitMap);
    if (lines.length > 0) {
      await runLines(lines);
    }
  }

  if (description.length === 0) {
    throw new Error('No lines in description!');
  }
  await runLines(description);
  return commitMap;
}
