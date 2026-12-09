import indexUnavailable from './indexUnavailable';
import taskError from './taskError';

export default {
  title: 'CLI/Messages/Errors',
};

export const IndexUnavailable = () =>
  taskError({ title: 'Retrieve git information' }, new Error(indexUnavailable()));
