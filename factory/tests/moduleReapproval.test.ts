import {readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {rmSync} from 'node:fs';
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {loadProject} from '../src/project/loadProject';
import {sha256File} from '../src/media/hash';
import {cloneProject, makeWorkspace, readProjectJson, REPO_ROOT} from './helpers';

let workspace: string;

before(() => {
  workspace = makeWorkspace();
});

after(() => {
  rmSync(workspace, {recursive: true, force: true});
});

const script = path.join(REPO_ROOT, 'factory', 'scripts', 'mv-project.mjs');

const reapprove = (projectId: string, moduleId = 'runner') =>
  spawnSync(
    process.execPath,
    [script, 'reapprove-module', '--project', projectId, '--workspace', workspace, '--module-id', moduleId],
    {encoding: 'utf8', windowsHide: true},
  );

const moduleFile = (projectId: string): string =>
  path.join(workspace, projectId, 'scenes', 'runner.ts');

test('M3: reapprove-module re-hashes edited module bytes and keeps the manifest valid', () => {
  const id = 'mod-reapprove';
  cloneProject(workspace, 'synthetic-module-pixel-demo', id);
  const file = moduleFile(id);
  const original = readFileSync(file, 'utf8');
  const previousSha = readProjectJson(workspace, id).sceneModules[0].sha256;

  writeFileSync(file, `${original}\n// reviewed change\n`, 'utf8');
  const editedSha = sha256File(file);
  assert.notEqual(editedSha, previousSha);

  // The stale hash must block loading before the re-approval.
  assert.throws(
    () => loadProject(id, {workspaceRoot: workspace, engineRoot: REPO_ROOT}),
    /SHA256 mismatch/,
  );

  const result = reapprove(id);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, 'module-reapproved');
  assert.equal(report.previousSha256, previousSha);
  assert.equal(report.sha256, editedSha);
  assert.equal(readProjectJson(workspace, id).sceneModules[0].sha256, editedSha);
  assert.doesNotThrow(() => loadProject(id, {workspaceRoot: workspace, engineRoot: REPO_ROOT}));

  // A second run has nothing to update.
  const again = reapprove(id);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).status, 'unchanged');
});

test('M3: reapprove-module refuses an edited module whose identity no longer matches', () => {
  const id = 'mod-reapprove-bad';
  cloneProject(workspace, 'synthetic-module-pixel-demo', id);
  const file = moduleFile(id);
  const before = readProjectJson(workspace, id).sceneModules[0].sha256;
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace("id: 'runner'", "id: 'renamed'"),
    'utf8',
  );

  const result = reapprove(id);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /declares id .*renamed.* but the manifest declares .*runner/);
  assert.equal(readProjectJson(workspace, id).sceneModules[0].sha256, before);
});

test('M3: reapprove-module refuses an undeclared module id', () => {
  const result = reapprove('mod-reapprove-bad', 'not-declared');
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /does not declare scene module not-declared/);
});
