import { SkipRule } from '../skippedFiles';
import { locateOnDiskFiles, readStatsGraph } from '../statsGraph';

// The skip rule is tested on its own, so the reader is handed one that skips nothing unless a test
// says otherwise.
export const skipNothing: SkipRule = () => undefined;

// buildManifest shares one inventory between the skip rule and the reader; here the reader gets
// the graph's own.
type GraphArguments = Parameters<typeof readStatsGraph>;
export const readGraph = (stats: GraphArguments[0], input: GraphArguments[1], skipRule: SkipRule) =>
  readStatsGraph(stats, input, skipRule, locateOnDiskFiles(stats, input));
