import {createHash} from 'node:crypto';
import {existsSync, lstatSync, readFileSync, readdirSync} from 'node:fs';
import path from 'node:path';
import {SceneModuleError} from '../errors';
import {sha256File} from '../media/hash';

/**
 * Bundle reuse is content-addressed, never time-based.
 *
 * A cached Remotion bundle is only reused when every input that can change its
 * output is byte-identical, and the bundle directory itself still matches the
 * digest recorded when it was built. Anything else — a stale engine, a changed
 * module, a replaced public asset, a tampered or truncated bundle — falls back
 * to a fresh bundle.
 *
 * This detects staleness and corruption. It is not a defence against a
 * determined attacker who can already write to the project cache.
 */
export type BundleMeta = {
  schemaVersion: 1;
  fingerprint: string;
  bundleDigest: string;
  inputs: {
    engine: string;
    entry: string;
    modules: string;
    publicAssets: string;
  };
  createdAt: string;
};

const hash = (value: string): string => createHash('sha256').update(value).digest('hex');

const walkFiles = (root: string, directory: string, accept: (file: string) => boolean): string[] => {
  const entries: string[] = [];
  for (const name of readdirSync(directory).sort()) {
    const absolute = path.join(directory, name);
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink()) {
      throw new SceneModuleError(`Bundle cache must not contain symlinks or junctions: ${absolute}`);
    }
    if (stat.isDirectory()) {
      entries.push(...walkFiles(root, absolute, accept));
      continue;
    }
    if (!stat.isFile()) {
      throw new SceneModuleError(`Bundle cache contains a non-regular file: ${absolute}`);
    }
    if (!accept(absolute)) continue;
    const relative = path.relative(root, absolute).split(path.sep).join('/');
    entries.push(`${relative}:${sha256File(absolute)}`);
  }
  return entries;
};

/** Digest of every file under `directory`, or null when it does not exist. */
export const treeDigest = (
  directory: string,
  accept: (file: string) => boolean = () => true,
): string | null => {
  if (!existsSync(directory)) return null;
  return hash(walkFiles(directory, directory, accept).join('\n'));
};

const ENGINE_SOURCE = new Set(['.ts', '.tsx']);

/**
 * Digest of everything in the engine that can change bundle output: the
 * TypeScript sources, the root manifest (dependency versions, including
 * Remotion) and the Remotion version string itself.
 */
export const engineDigest = (engineRoot: string): string => {
  const sourceRoot = path.join(engineRoot, 'factory', 'src');
  const sources = walkFiles(sourceRoot, sourceRoot, (file) =>
    ENGINE_SOURCE.has(path.extname(file).toLowerCase()),
  ).join('\n');
  const manifest = readFileSync(path.join(engineRoot, 'package.json'), 'utf8');
  const parsed = JSON.parse(manifest) as {dependencies?: Record<string, string>};
  const remotion = parsed.dependencies?.remotion ?? 'unknown';
  return hash(`${sources}\n${manifest}\nremotion:${remotion}`);
};

export const moduleDigest = (modules: ReadonlyArray<{id: string; sha256: string}>): string =>
  hash(modules.map((module) => `${module.id}:${module.sha256}`).join('\n'));

export const bundleFingerprint = (inputs: BundleMeta['inputs']): string =>
  hash(
    [
      `engine:${inputs.engine}`,
      `entry:${inputs.entry}`,
      `modules:${inputs.modules}`,
      `public:${inputs.publicAssets}`,
    ].join('\n'),
  );

export const readBundleMeta = (file: string): BundleMeta | null => {
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as BundleMeta;
    if (parsed?.schemaVersion !== 1) return null;
    if (typeof parsed.fingerprint !== 'string' || typeof parsed.bundleDigest !== 'string') return null;
    if (!parsed.inputs || typeof parsed.inputs.engine !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
};
