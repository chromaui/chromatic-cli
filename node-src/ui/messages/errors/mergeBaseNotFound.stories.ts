import mergeBaseNotFound from './mergeBaseNotFound';

export default {
  title: 'CLI/Messages/Errors',
};

export const MergeBaseNotFound = () =>
  mergeBaseNotFound({ patchBaseRef: 'main', patchHeadRef: 'feature' });

export const MergeBaseNotFoundMissingReference = () =>
  mergeBaseNotFound({ patchBaseRef: 'main', patchHeadRef: 'feature', missingRef: 'main' });

export const MergeBaseNotFoundShallowClone = () =>
  mergeBaseNotFound({ patchBaseRef: 'origin/main', patchHeadRef: 'HEAD', shallow: true });
