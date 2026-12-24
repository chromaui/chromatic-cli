// Evaluated in a built Storybook's iframe.html by `control-chromatic stories`. It renders every story through
// Storybook's own preview, one after another, and keeps each story's rendered HTML, or the error it raised, in
// window.__storiesOut keyed by story ID. It sets window.__storiesDone when every story has settled, so the helper
// polls for that instead of waiting on one long evaluation. A story that never settles within 10 seconds is kept as
// "timeout", and the run stops there with every later story kept as "SKIPPED: ...": selecting another story while
// one is still loading makes Storybook reload the page, which would lose every result.
window.__storiesDone = false;
(async () => {
  const channel = window.__STORYBOOK_ADDONS_CHANNEL__;
  const index = await (await fetch('index.json')).json();
  const ids = Object.values(index.entries)
    .filter((entry) => entry.type === 'story')
    .map((entry) => entry.id)
    .sort();
  const out = {};
  for (const [position, storyId] of ids.entries()) {
    const settled = new Promise((resolve) => {
      const events = {
        storyRendered: () => 'rendered',
        storyErrored: (error) => `ERRORED: ${JSON.stringify(error)}`,
        storyThrewException: (error) => `THREW: ${error?.message ?? JSON.stringify(error)}`,
      };
      const handlers = Object.entries(events).map(([event, result]) => {
        const handler = (payload) => finish(result(payload));
        channel.on(event, handler);
        return [event, handler];
      });
      const timer = setTimeout(() => finish('timeout'), 10_000);
      function finish(result) {
        clearTimeout(timer);
        for (const [event, handler] of handlers) channel.off(event, handler);
        resolve(result);
      }
    });
    channel.emit('setCurrentStory', { storyId, viewMode: 'story' });
    const result = await settled;
    out[storyId] =
      result === 'rendered' ? document.querySelector('#storybook-root').innerHTML : result;
    if (result === 'timeout') {
      for (const skipped of ids.slice(position + 1)) {
        out[skipped] = `SKIPPED: ${storyId} timed out`;
      }
      break;
    }
  }
  window.__storiesOut = out;
  window.__storiesDone = true;
})();
('started');
