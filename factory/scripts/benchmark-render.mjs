// Repeatable local render benchmark.
//
// Measures wall-clock time for a short, fixed frame range through the same
// render-project.mjs path used by production. It is a diagnostic baseline, not
// an acceptance gate and not a claim about another host.
//
// Usage:
//   node factory/scripts/benchmark-render.mjs --workspace <root> --project <id> \
//     [--frames 0:48] [--mode video] [--out perf.mp4] [--concurrency 1]
// Requires: npm run build and an available Remotion browser.

import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {formatFrameRange, parseFrameRange} = require('../dist/src/shared/frameRange.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const workspace = arg('workspace', process.env.MV_WORKSPACE_ROOT);
const projectId = arg('project');
const frames = arg('frames', '0:48');
const mode = arg('mode', 'video');
const out = arg('out', `perf-${Date.now()}.mp4`);
const frame = arg('frame', '24');
const concurrency = Number(arg('concurrency', '1'));

if (!workspace || !projectId) {
  console.error('--workspace and --project are required');
  process.exit(2);
}
if (!['video', 'still'].includes(mode)) {
  console.error('--mode must be video or still');
  process.exit(2);
}
if (!Number.isInteger(concurrency) || concurrency < 1) {
  console.error('--concurrency must be a positive integer');
  process.exit(2);
}

const range = parseFrameRange(frames);
if (mode === 'video' && range.error) {
  console.error(`--frames is invalid: ${range.error}`);
  process.exit(2);
}
const frameCount = mode === 'still' ? 1 : range.end - range.start;

const started = process.hrtime.bigint();
const result = spawnSync(
  process.execPath,
  [
    path.join(repoRoot, 'factory', 'scripts', 'render-project.mjs'),
    '--project',
    projectId,
    '--workspace',
    workspace,
    '--mode',
    mode,
    ...(mode === 'video' ? ['--frames', formatFrameRange(range)] : ['--frame', frame]),
    '--out',
    out,
    '--concurrency',
    String(concurrency),
  ],
  {cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true},
);
const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;

if (result.status !== 0) {
  console.error(result.stderr || result.stdout);
  process.exit(result.status ?? 1);
}

// The render report records where the wall clock actually went. Without this
// split, bundling and staging drown the frame-render signal (the reason the
// earlier static-layer cache A/B proved nothing).
const reportFile = path.join(workspace, projectId, 'reports', `render-${projectId}-${mode}.json`);
const renderReport = existsSync(reportFile)
  ? JSON.parse(readFileSync(reportFile, 'utf8'))
  : null;
const timings = renderReport?.timings ?? null;
const bundleReused = renderReport?.bundle?.reused ?? null;
const renderFramesMs = timings ? timings.renderFramesMs : null;

console.log(JSON.stringify({
  status: 'benchmarked',
  projectId,
  workspace,
  mode,
  frames: frameCount,
  concurrency,
  elapsedMs: Number(elapsedMs.toFixed(1)),
  stages: timings,
  bundleReused,
  startupOverheadMs: timings ? Number((elapsedMs - timings.totalMs).toFixed(1)) : null,
  msPerFrame: Number((elapsedMs / frameCount).toFixed(2)),
  renderMsPerFrame: renderFramesMs === null ? null : Number((renderFramesMs / frameCount).toFixed(2)),
  wallFps: Number(((frameCount * 1000) / elapsedMs).toFixed(2)),
  output: out,
  note: timings
    ? 'elapsedMs is the subprocess wall clock; stages come from the render report and exclude process startup. Compare like-for-like runs on the same host and range.'
    : 'No render report was found, so only wall clock is reported; compare like-for-like runs on the same host and range.',
}, null, 2));