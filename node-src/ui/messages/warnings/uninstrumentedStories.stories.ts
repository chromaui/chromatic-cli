import uninstrumentedStories from './uninstrumentedStories';

export default {
  title: 'CLI/Messages/Warnings',
};

const archives = './.vitest/chromatic/chromatic-archives';

export const UninstrumentedStories = () =>
  uninstrumentedStories([`${archives}/untracked-project-chromium-src-badge-2.stories.json`]);

export const UninstrumentedStoriesMany = () =>
  uninstrumentedStories(
    Array.from({ length: 12 }, (_, index) => `${archives}/src-component-${index + 1}.stories.json`)
  );
