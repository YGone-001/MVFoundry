import assert from 'node:assert/strict';
import {existsSync, readdirSync, rmSync, truncateSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {buildProjectAudioMix} from '../src/audio/mixer';
import {loadProject} from '../src/project/loadProject';
import {createProjectWriteBoundary} from '../src/workspace/writeBoundary';
import {makeWorkspace, REPO_ROOT} from './helpers';

const withProject = (run: (context: {
  workspace: string;
  project: ReturnType<typeof loadProject>;
  boundary: ReturnType<typeof createProjectWriteBoundary>;
  normalizedDir: string;
}) => void): void => {
  const workspace = makeWorkspace();
  try {
    const project = loadProject('synthetic-pixel-demo', {
      workspaceRoot: workspace,
      engineRoot: REPO_ROOT,
    });
    const boundary = createProjectWriteBoundary(project, {engineRoot: REPO_ROOT});
    run({
      workspace,
      project,
      boundary,
      normalizedDir: path.join(boundary.cacheRoot, 'audio-normalized'),
    });
  } finally {
    rmSync(workspace, {recursive: true, force: true});
  }
};

test('M4: a second mix reuses the normalized PCM and keeps the mix identical', () => {
  withProject(({project, boundary, normalizedDir}) => {
    const first = buildProjectAudioMix(project, {boundary});
    assert.deepEqual(first.normalizedCache, {hits: 0, misses: 1});
    assert.ok(existsSync(path.join(normalizedDir, 'index.json')));

    const second = buildProjectAudioMix(project, {boundary});
    assert.deepEqual(second.normalizedCache, {hits: 1, misses: 0});
    assert.equal(second.mixSha256, first.mixSha256);
    assert.deepEqual(second.normalizedFiles, first.normalizedFiles);
  });
});

test('M4: a truncated normalized cache file is rebuilt instead of trusted', () => {
  withProject(({project, boundary, normalizedDir}) => {
    const first = buildProjectAudioMix(project, {boundary});
    const cached = readdirSync(normalizedDir).filter((name) => name.endsWith('.wav'));
    assert.ok(cached.length > 0, 'expected a cached normalized wav');

    // Same content-addressed name, different bytes: the digest check must reject it.
    truncateSync(path.join(normalizedDir, cached[0]), 64);
    const second = buildProjectAudioMix(project, {boundary});
    assert.deepEqual(second.normalizedCache, {hits: 0, misses: 1});
    assert.equal(second.mixSha256, first.mixSha256);
  });
});

test('M4: an unreadable index falls back to decoding', () => {
  withProject(({project, boundary, normalizedDir}) => {
    const first = buildProjectAudioMix(project, {boundary});
    writeFileSync(path.join(normalizedDir, 'index.json'), 'not json', 'utf8');
    const second = buildProjectAudioMix(project, {boundary});
    assert.deepEqual(second.normalizedCache, {hits: 0, misses: 1});
    assert.equal(second.mixSha256, first.mixSha256);
  });
});
