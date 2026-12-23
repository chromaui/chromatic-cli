// The smallest `gitTimeout` a Chromatic config file may set.
export const MINIMUM_GIT_TIMEOUT_SECONDS = 1;

export const DEFAULT_GIT_TIMEOUT_SECONDS = 20;

// The cap on git commands that only collect build metadata, which a build can go without.
export const DEFAULT_METADATA_GIT_TIMEOUT_MILLISECONDS = 5000;
