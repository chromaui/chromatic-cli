import missingStatsFile from '../errors/missingStatsFile';
import turboSnapNeedsStatsFile from './turboSnapNeedsStatsFile';
import turboSnapOffByDefault from './turboSnapOffByDefault';

export default {
  title: 'CLI/Messages/Warnings',
};

export const TurboSnapOffByDefault = () =>
  turboSnapOffByDefault({ reason: missingStatsFile({ legacy: false }), testType: 'story' });

export const TurboSnapNeedsStatsFile = () => turboSnapNeedsStatsFile();
