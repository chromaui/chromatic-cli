import typeStrippingSkipped from './typeStrippingSkipped';

export default {
  title: 'CLI/Messages/Warnings',
};

export const TypeStrippingSkippedVue = () => typeStrippingSkipped('vue', './src/Card.vue');

export const TypeStrippingSkippedEsbuildNotFound = () => typeStrippingSkipped('esbuild-not-found');
