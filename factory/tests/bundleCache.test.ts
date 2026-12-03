import assert from 'node:assert/strict';
import {lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  bundleFingerprint,
  engineDigest,
  moduleDigest,
  readBundleMeta,
  treeDigest,
  type BundleMeta,
} from '../src/remotion/bundleCache';

const withTempDir = (run: (dir: string) => void): void => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mv-bundle-cache-'));
  try {
    run(dir);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
};

const write = (file: string, content: string): void => {
  mkdirSync(path.dirname(file), {recursive: true});
  writeFileSync(file, content, 'utf8');
};

test('M4: a tree digest is stable and changes with any byte', () => {
  withTempDir((dir) => {
    write(path.join(dir, 'index.html'), '<html></html>');
    write(path.join(dir, 'static', 'a.js'), 'console.log(1)');
    const first = treeDigest(dir);
    assert.ok(first);
    assert.equal(treeDigest(dir), first);

    write(path.join(dir, 'static', 'a.js'), 'console.log(2)');
    assert.notEqual(treeDigest(dir), first);
  });
});

test('M4: a missing bundle directory has no digest', () => {
  withTempDir((dir) => {
    assert.equal(treeDigest(path.join(dir, 'nope')), null);
  });
});

test('M4: a linked entry inside the cache is refused', () => {
  withTempDir((dir) => {
    write(path.join(dir, 'index.html'), '<html></html>');
    const target = path.join(dir, 'target.txt');
    write(target, 'x');
    const link = path.join(dir, 'link.txt');
    try {
      symlinkSync(target, link);
    } catch {
      // File symlinks need privileges on Windows; the refusal path is covered by
      // the junction tests elsewhere.
      return;
    }
    // Some Windows configurations report success without creating the link.
    let created = false;
    try {
      created = lstatSync(link).isSymbolicLink();
    } catch {
      created = false;
    }
    if (!created) return;
    assert.throws(() => treeDigest(dir), /must not contain symlinks or junctions/);
  });
});

test('M4: the fingerprint covers every input that can change the bundle', () => {
  const base = {
    engine: 'engine-a',
    entry: 'entry-a',
    modules: 'modules-a',
    publicAssets: 'public-a',
  };
  const fingerprint = bundleFingerprint(base);
  assert.equal(bundleFingerprint({...base}), fingerprint);
  for (const key of Object.keys(base) as Array<keyof typeof base>) {
    assert.notEqual(bundleFingerprint({...base, [key]: `${base[key]}-changed`}), fingerprint, key);
  }
});

test('M4: the module digest follows id and hash, not order-independent identity', () => {
  const modules = [
    {id: 'alpha', sha256: 'a'.repeat(64)},
    {id: 'beta', sha256: 'b'.repeat(64)},
  ];
  assert.equal(moduleDigest(modules), moduleDigest([...modules]));
  assert.notEqual(
    moduleDigest(modules),
    moduleDigest([{...modules[0], sha256: 'c'.repeat(64)}, modules[1]]),
  );
});

test('M4: the engine digest changes when engine source or the manifest changes', () => {
  withTempDir((dir) => {
    write(path.join(dir, 'package.json'), JSON.stringify({dependencies: {remotion: '4.0.539'}}));
    write(path.join(dir, 'factory', 'src', 'a.ts'), 'export const a = 1;\n');
    const first = engineDigest(dir);
    assert.equal(engineDigest(dir), first);

    write(path.join(dir, 'factory', 'src', 'a.ts'), 'export const a = 2;\n');
    assert.notEqual(engineDigest(dir), first);

    write(path.join(dir, 'factory', 'src', 'a.ts'), 'export const a = 1;\n');
    write(path.join(dir, 'package.json'), JSON.stringify({dependencies: {remotion: '4.0.540'}}));
    assert.notEqual(engineDigest(dir), first);
  });
});

test('M4: bundle metadata is read only when it is well formed', () => {
  withTempDir((dir) => {
    const file = path.join(dir, 'bundle-meta.json');
    assert.equal(readBundleMeta(file), null);

    writeFileSync(file, 'not json', 'utf8');
    assert.equal(readBundleMeta(file), null);

    const meta: BundleMeta = {
      schemaVersion: 1,
      fingerprint: 'f',
      bundleDigest: 'd',
      inputs: {engine: 'e', entry: 'x', modules: 'm', publicAssets: 'p'},
      createdAt: new Date(0).toISOString(),
    };
    writeFileSync(file, JSON.stringify(meta), 'utf8');
    assert.deepEqual(readBundleMeta(file), meta);

    writeFileSync(file, JSON.stringify({...meta, schemaVersion: 2}), 'utf8');
    assert.equal(readBundleMeta(file), null);
  });
});
