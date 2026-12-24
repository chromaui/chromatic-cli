// A local stand-in for the index that forwards every request to the real one and adds one merged
// pull request to the baseline walk's `MergeCommitsQuery` answer: the pull request merged as the
// commit the first path segment names, whose last head build is on the commit the second names.
// So `CHROMATIC_INDEX_URL=http://127.0.0.1:<port>/<merge commit>/<head build commit>` makes the CLI
// take that head build as a baseline, as it does after a squash or rebase merge. The index learns
// about merged pull requests only from a linked GitHub, GitLab or Bitbucket repository, which a
// scratch fixture doesn't have, so this is how features/publish-build.md reaches that baseline.
// Like the index, it names the pull request only when the CLI visited its merge commit. It prints
// one line per answer it changes, and never prints headers or tokens.
// Usage: [MERGED_PR_PROXY_UPSTREAM=https://index.chromatic.com] node merged-pr-proxy.mjs <port>
import { createServer } from 'node:http';

const [port] = process.argv.slice(2);
if (!port) {
  console.error('usage: node merged-pr-proxy.mjs <port>');
  process.exit(2);
}
const upstreamUrl = process.env.MERGED_PR_PROXY_UPSTREAM || 'https://index.chromatic.com';

createServer(async (request, response) => {
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const match = request.url.match(/^\/([\da-f]+)\/([\da-f]+)(\/.*)$/);
    if (!match) {
      response.writeHead(404).end();
      return;
    }
    const [, mergeCommitSha, headBuildCommit, path] = match;
    const headers = { ...request.headers, 'accept-encoding': 'identity' };
    delete headers.host;
    delete headers['content-length'];
    delete headers.connection;
    const upstream = await fetch(`${upstreamUrl}${path}`, {
      method: request.method,
      headers,
      body: body.length > 0 ? body : undefined,
      // Covers reading the body too, so a stalled index can't hold the CLI's request open.
      signal: AbortSignal.timeout(60_000),
    });
    let text = await upstream.text();
    // Only a successful answer can name pull requests; an error page passes through as it came.
    if (upstream.ok && body.toString().includes('query MergeCommitsQuery')) {
      const { mergeInfoList = [] } = JSON.parse(body).variables ?? {};
      const visited = mergeInfoList.some(({ commit }) => commit.startsWith(mergeCommitSha));
      const data = JSON.parse(text);
      if (visited && data.data?.app) {
        const pullRequests = data.data.app.mergedPullRequests ?? [];
        pullRequests.push({ mergeCommitSha, lastHeadBuild: { commit: headBuildCommit } });
        data.data.app.mergedPullRequests = pullRequests;
        text = JSON.stringify(data);
      }
      console.log(JSON.stringify({ mergeCommitSha, headBuildCommit, visited }));
    }
    response.writeHead(upstream.status, {
      'content-type': upstream.headers.get('content-type') || 'application/json',
    });
    response.end(text);
  } catch (error) {
    console.error(`upstream request failed: ${error.name}`);
    response.writeHead(502).end('Upstream unavailable');
  }
}).listen(Number(port), '127.0.0.1', () => console.log(`listening on 127.0.0.1:${port}`));
