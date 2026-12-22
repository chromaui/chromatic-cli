import { BRANCHES } from './branches';
import { BUILDING_STORYBOOK } from './buildingStorybook';
import { DERIVED } from './derived';
import { E2E } from './e2e';
import { NODE_API } from './nodeApi';
import { OUTPUT } from './output';
import { PROJECT } from './project';
import { SELECTING_STORIES } from './selectingStories';
import { TURBOSNAP } from './turboSnap';
import { UPLOAD } from './upload';

/**
 * Every option, one row each, under the heading `--help` lists it. `yarn generate:options` reads
 * this list for `Flags`, `Configuration` and `Options`, in this order, and for `action.yml`'s
 * inputs, sorted by name.
 */
export const SECTIONS = [
  PROJECT,
  BUILDING_STORYBOOK,
  E2E,
  TURBOSNAP,
  BRANCHES,
  SELECTING_STORIES,
  UPLOAD,
  OUTPUT,
  NODE_API,
  DERIVED,
] as const;
