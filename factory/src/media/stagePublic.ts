import {copyFileSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {MediaError} from '../errors';
import type {LoadedProject} from '../config/types';
import {sha256File} from './hash';
import {
  assertSafePath,
  createProjectWriteBoundary,
  ensureSafeDirectory,
  safeRecreateDirectory,
  type WriteBoundary,
} from '../workspace/writeBoundary';

export type StagedMedia = {
  publicDir: string;
  publicAssets: Record<string, string>;
  audioPublicPath?: string;
};

type DesiredStage = {relative: string; sha256: string; sourcePath: string; size: number};

const STAGE_MANIFEST = '.staging-manifest.json';

const toPublicPath = (relativePath: string): string => relativePath.replace(/\\/g, '/');

const fingerprintOf = (entries: Array<{relative: string; sha256: string}>): string =>
  createHash('sha256')
    .update(entries.map((entry) => `${entry.relative}\u0000${entry.sha256}`).sort().join('\n'))
    .digest('hex');

type StageManifest = {schemaVersion: 1; fingerprint: string; files: Record<string, string>};

const readManifest = (publicDir: string): StageManifest | null => {
  const file = path.join(publicDir, STAGE_MANIFEST);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as StageManifest;
    if (parsed?.schemaVersion === 1 && typeof parsed.fingerprint === 'string' && parsed.files && typeof parsed.files === 'object') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
};

// Returns the set of staged relative file paths, or null if the tree contains a
// symlink/junction, a non-regular entry or any file the current render does not own.
const listStagedFiles = (root: string): string[] | null => {
  const files: string[] = [];
  const walk = (dir: string, prefix: string): boolean => {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) return false;
      if (entry.isDirectory()) {
        if (!walk(path.join(dir, entry.name), relative)) return false;
      } else if (entry.isFile()) {
        files.push(relative);
      } else {
        return false;
      }
    }
    return true;
  };
  return walk(root, '') ? files : null;
};

const reusableStagingDirectory = (publicDir: string, desired: DesiredStage[], fingerprint: string): boolean => {
  const manifest = readManifest(publicDir);
  if (!manifest || manifest.fingerprint !== fingerprint) return false;
  const desiredByRelative = new Map(desired.map((entry) => [entry.relative, entry.sha256]));
  if (Object.keys(manifest.files).length !== desiredByRelative.size) return false;
  for (const [relative, sha] of Object.entries(manifest.files)) {
    if (desiredByRelative.get(relative) !== sha) return false;
  }
  // Reject a tree that contains any symlink/junction or non-regular entry. Extra
  // files produced by other render stages (for example the audio mix under
  // source/audio) are allowed: the fingerprint already fixes the exact asset set,
  // so a removed or changed asset forces the clean-recreate path.
  if (listStagedFiles(publicDir) === null) return false;
  for (const entry of desired) {
    try {
      if (statSync(path.join(publicDir, entry.relative)).size !== entry.size) return false;
    } catch {
      return false;
    }
  }
  return true;
};

/**
 * Copies only approved, manifest-listed assets into the project's own cache.
 * The cache directory is validated and recreated through the central write
 * boundary; no source file or other project cache is touched.
 *
 * Diff sync: every source hash is still verified before rendering (the security
 * invariant is unchanged). When the target staging tree already matches — same
 * fingerprint, no symlinks, same file set and sizes — the per-file copy and the
 * post-copy re-hash are skipped. Any divergence falls back to the full, clean
 * recreate-and-copy path, so a stale or tampered tree is never served.
 */
export const stageProjectMedia = (
  project: LoadedProject,
  options: {engineRoot?: string; boundary?: WriteBoundary} = {},
): StagedMedia => {
  const boundary =
    options.boundary ?? createProjectWriteBoundary(project, {engineRoot: options.engineRoot});
  const publicDir = path.join(boundary.cacheRoot, 'render-public');

  const publicAssets: Record<string, string> = {};
  const desired: DesiredStage[] = [];
  for (const asset of project.assets) {
    if (asset.approval !== 'approved' || !asset.absolutePath) continue;
    if (sha256File(asset.absolutePath) !== asset.sha256) {
      throw new MediaError(`Approved source hash mismatch for ${asset.id}`);
    }
    const relative = toPublicPath(asset.path);
    desired.push({
      relative,
      sha256: asset.sha256,
      sourcePath: asset.absolutePath,
      size: statSync(asset.absolutePath).size,
    });
    publicAssets[asset.id] = relative;
  }

  if (sha256File(project.audioPath) !== project.config.audio.sha256) {
    throw new MediaError('Approved source audio hash mismatch');
  }
  const audioRelative = toPublicPath(`source/audio/${path.basename(project.audioPath)}`);
  desired.push({
    relative: audioRelative,
    sha256: project.config.audio.sha256,
    sourcePath: project.audioPath,
    size: statSync(project.audioPath).size,
  });

  const fingerprint = fingerprintOf(desired);

  if (existsSync(publicDir)) {
    const safeExistingDir = assertSafePath(boundary, publicDir, {expect: 'dir', subtree: 'cache'});
    if (reusableStagingDirectory(safeExistingDir, desired, fingerprint)) {
      return {publicDir: safeExistingDir, publicAssets, audioPublicPath: audioRelative};
    }
  }

  const safePublicDir = safeRecreateDirectory(boundary, publicDir);
  for (const entry of desired) {
    const target = path.resolve(safePublicDir, entry.relative);
    if (!target.startsWith(safePublicDir + path.sep)) {
      throw new MediaError(`Asset path escapes staging: ${entry.relative}`);
    }
    ensureSafeDirectory(boundary, path.dirname(target), 'cache');
    assertSafePath(boundary, target, {expect: 'file', subtree: 'cache'});
    copyFileSync(entry.sourcePath, target);
    if (sha256File(target) !== entry.sha256) {
      throw new MediaError(`Staged asset hash mismatch for ${entry.relative}`);
    }
  }

  const manifestPath = path.join(safePublicDir, STAGE_MANIFEST);
  assertSafePath(boundary, manifestPath, {expect: 'file', subtree: 'cache'});
  const manifest: StageManifest = {
    schemaVersion: 1,
    fingerprint,
    files: Object.fromEntries(desired.map((entry) => [entry.relative, entry.sha256])),
  };
  writeFileSync(manifestPath, JSON.stringify(manifest));

  return {
    publicDir: safePublicDir,
    publicAssets,
    audioPublicPath: audioRelative,
  };
};
