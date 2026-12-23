import { DepGraph } from '@snyk/dep-graph';
import { createChangedPackagesGraph } from '@snyk/dep-graph';

export const compareBaseline = async (
  headDependencies: DepGraph,
  baselineDependencies: DepGraph
) => {
  const changedDependencyNames = new Set<string>();

  // createChangedPackagesGraph(a, b) keeps the packages of `b` that `a` lacks at that version, plus
  // their ancestors, so it misses a package only `a` has. Calling it both ways catches
  // additions, upgrades and removals.
  const changedPackagesFromBase = await createChangedPackagesGraph(
    baselineDependencies,
    headDependencies
  );

  const changedPackagesFromHead = await createChangedPackagesGraph(
    headDependencies,
    baselineDependencies
  );

  for (const pkg of changedPackagesFromBase.getDepPkgs()) {
    changedDependencyNames.add(pkg.name);
  }

  for (const pkg of changedPackagesFromHead.getDepPkgs()) {
    changedDependencyNames.add(pkg.name);
  }

  return changedDependencyNames;
};
