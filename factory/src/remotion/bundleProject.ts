import {writeFileSync} from 'node:fs';
import path from 'node:path';
import type {LoadedProject} from '../config/types';
import {SceneModuleError} from '../errors';
import {sha256File} from '../media/hash';
import type {StagedMedia} from '../media/stagePublic';
import {
  assertSafePath,
  safeRecreateDirectory,
  type WriteBoundary,
} from '../workspace/writeBoundary';
import {stageProjectBundle, type StagedProjectBundle} from '../project/stageSceneBundle';
import {
  bundleFingerprint,
  engineDigest,
  moduleDigest,
  readBundleMeta,
  treeDigest,
  type BundleMeta,
} from './bundleCache';

export type PreparedProjectBundle = StagedProjectBundle & {
  serveUrl: string;
  publicDir: string;
  engineRoot: string;
  /** True when a previously built bundle matched every input and was reused. */
  reused: boolean;
};

export type BundleProjectOptions = {
  engineRoot: string;
  boundary: WriteBoundary;
  stagedMedia: StagedMedia;
  onProgress?: (progress: number) => void;
};

/**
 * Bundles the project-specific staged entry. The entry, verified module copies
 * and webpack output all live under <project>/cache/engine-bundle. Only the
 * engine source and node_modules locations are read from the repository.
 */
export const bundleProject = async (
  project: LoadedProject,
  options: BundleProjectOptions,
): Promise<PreparedProjectBundle> => {
  const staged = stageProjectBundle(project, {boundary: options.boundary});
  for (const module of staged.modules) {
    const stagedFile = path.join(staged.modulesDir, module.stagedFileName);
    if (sha256File(stagedFile) !== module.sha256) {
      throw new SceneModuleError(
        `Staged scene module changed before bundling: ${module.id}`,
      );
    }
  }
  const engineSource = path.join(options.engineRoot, 'factory', 'src');
  const engineNodeModules = path.join(options.engineRoot, 'node_modules');

  // Everything that can change bundle output. The public manifest is included
  // because Remotion copies the public directory into the bundle, so a changed
  // asset must invalidate the cache just like a changed module.
  const inputs = {
    engine: engineDigest(options.engineRoot),
    entry: sha256File(staged.entryPoint),
    modules: moduleDigest(staged.modules),
    publicAssets: treeDigest(options.stagedMedia.publicDir) ?? 'missing',
  };
  const fingerprint = bundleFingerprint(inputs);
  const metaFile = path.join(staged.engineBundleDir, 'bundle-meta.json');
  const cached = readBundleMeta(metaFile);
  if (cached && cached.fingerprint === fingerprint) {
    const digest = treeDigest(staged.bundleDir);
    if (digest !== null && digest === cached.bundleDigest) {
      return {
        ...staged,
        serveUrl: staged.bundleDir,
        publicDir: options.stagedMedia.publicDir,
        engineRoot: options.engineRoot,
        reused: true,
      };
    }
  }

  safeRecreateDirectory(options.boundary, staged.bundleDir);
  const {bundle} = await import('@remotion/bundler');

  const serveUrl = await bundle({
    entryPoint: staged.entryPoint,
    outDir: staged.bundleDir,
    publicDir: options.stagedMedia.publicDir,
    rootDir: options.engineRoot,
    enableCaching: false,
    onProgress: options.onProgress ?? (() => undefined),
    webpackOverride: (config) => {
      config.resolve = config.resolve ?? {};
      const alias = config.resolve.alias;
      config.resolve.alias = {
        ...(Array.isArray(alias)
          ? Object.fromEntries(
              alias.map((entry) => [entry.name, entry.alias]),
            )
          : ((alias ?? {}) as Record<string, string | false | string[]>)),
        '@mvfoundry': engineSource,
      };
      const modules = config.resolve.modules ?? ['node_modules'];
      if (!modules.includes(engineNodeModules)) {
        config.resolve.modules = [engineNodeModules, ...modules];
      }
      return config;
    },
  });

  const bundleDigest = treeDigest(staged.bundleDir);
  if (bundleDigest === null) {
    throw new SceneModuleError('Bundle output is missing after bundling');
  }
  const meta: BundleMeta = {
    schemaVersion: 1,
    fingerprint,
    bundleDigest,
    inputs,
    createdAt: new Date().toISOString(),
  };
  writeFileSync(
    assertSafePath(options.boundary, metaFile, {expect: 'file', subtree: 'cache'}),
    `${JSON.stringify(meta, null, 2)}\n`,
  );

  return {
    ...staged,
    serveUrl,
    publicDir: options.stagedMedia.publicDir,
    engineRoot: options.engineRoot,
    reused: false,
  };
};
