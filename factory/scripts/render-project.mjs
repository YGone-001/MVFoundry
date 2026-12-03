// Renders a local factory project from MV_WORKSPACE_ROOT.
// Usage:
//   node factory/scripts/render-project.mjs --project synthetic-pixel-demo --mode video --frames 0:24
//   node factory/scripts/render-project.mjs --project synthetic-layered-demo --mode still --frame 10
// Requires: npm run factory:build.

import {execFileSync} from 'node:child_process';
import {copyFileSync, existsSync, readdirSync, renameSync, statSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {availableParallelism} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const {formatFrameRange, parseFrameRange} = require('../dist/src/shared/frameRange.js');
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const projectId = arg('project');
const workspaceRoot = arg('workspace', process.env.MV_WORKSPACE_ROOT);
const mode = arg('mode', 'video');
const stillFrame = Number(arg('frame', '0'));
const frameRange = arg('frames', '0:24');
const projectOut = arg('out');
const configPath = arg('config');
// Frame rendering scales until about four workers on this class of host and
// then flattens; the default stays bounded so a small CI runner is not
// oversubscribed. `--concurrency` overrides it for benchmarking.
const DEFAULT_CONCURRENCY = Math.min(4, Math.max(1, availableParallelism()));
const concurrency = Number(arg('concurrency', String(DEFAULT_CONCURRENCY)));

if (!projectId) {
  console.error('--project is required');
  process.exit(2);
}
if (!workspaceRoot) {
  console.error('MV_WORKSPACE_ROOT or --workspace is required');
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

const {loadProject} = require('../dist/src/project/loadProject.js');
const {stageProjectMedia} = require('../dist/src/media/stagePublic.js');
const {buildProjectAudioMix, sliceNormalizedMix} = require('../dist/src/audio/mixer.js');
const {frameToSampleIndex} = require('../dist/src/timeline/audioClock.js');
const {renderEvidenceFingerprint} = require('../dist/src/quality/evidence.js');
// Bundling runs locally through @remotion/bundler inside bundleProject; no remote service is used.
const {bundleProject} = require('../dist/src/remotion/bundleProject.js');
const {
  assertSafePath,
  createProjectWriteBoundary,
  ensureSafeDirectory,
  resolveRenderOutputPath,
  safeRecreateDirectory,
} = require('../dist/src/workspace/writeBoundary.js');

// Stage timings are diagnostic only: they are added to the render report and
// never change what is rendered. Wall clock at this level is what the earlier
// static-layer cache experiment could not separate from bundling and startup.
const perfStart = process.hrtime.bigint();
const timings = {
  loadMs: 0,
  stageMs: 0,
  audioMixMs: 0,
  bundleMs: 0,
  browserMs: 0,
  renderFramesMs: 0,
  ffmpegEncodeMs: 0,
  totalMs: 0,
};
const elapsedMs = (start) => Number((Number(process.hrtime.bigint() - start) / 1e6).toFixed(1));

const loadStarted = process.hrtime.bigint();
const project = loadProject(projectId, {workspaceRoot, engineRoot: repoRoot, configPath});
timings.loadMs = elapsedMs(loadStarted);

if (mode === 'still' && (!Number.isInteger(stillFrame) || stillFrame < 0 || stillFrame >= project.durationInFrames)) {
  throw new Error(`Still frame ${stillFrame} is outside [0, ${project.durationInFrames})`);
}

const boundary = createProjectWriteBoundary(project, {engineRoot: repoRoot});
// Refuse invalid destinations before browser readiness, without creating directories.
const output = resolveRenderOutputPath(boundary, {
  mode,
  projectId,
  frame: stillFrame,
  requested: projectOut,
});

// Browser readiness is decided before staging, mixing, bundling or any frame
// work. A missing browser is a setup problem, not a compositor failure, and it
// must never trigger an implicit download.
const {checkRenderBrowser} = require('../dist/src/remotion/browserReadiness.js');
const {ensureBrowser, getCompositions, openBrowser, renderFrames, renderStill} = await import(
  '@remotion/renderer'
);
const browserReadiness = await checkRenderBrowser({
  env: process.env,
  ensureBrowser: (options) =>
    ensureBrowser({browserExecutable: options.browserExecutable, onBrowserDownload: options.onBrowserDownload}),
  existsFile: (candidate) => existsSync(candidate),
});
if (browserReadiness.tlsWarning) {
  console.error(`WARNING: ${browserReadiness.tlsWarning}`);
}
if (browserReadiness.status !== 'BROWSER_READY') {
  console.error(
    JSON.stringify(
      {
        status: 'REFUSED',
        code: browserReadiness.status,
        message: browserReadiness.detail,
        browser: browserReadiness,
        note: 'No bundle, audio mix, cache write, frame render or output file was produced.',
      },
      null,
      2,
    ),
  );
  process.exit(3);
}

const reportsDir = ensureSafeDirectory(boundary, path.join(boundary.projectRoot, 'reports'), 'project');
const reportPath = assertSafePath(
  boundary,
  path.join(reportsDir, `render-${projectId}-${mode}.json`),
  {expect: 'file', subtree: 'project'},
);
const tmpDir = ensureSafeDirectory(boundary, path.join(boundary.cacheRoot, 'tmp'), 'cache');

process.env.TMP = tmpDir;
process.env.TEMP = tmpDir;
process.env.TMPDIR = tmpDir;

const stageStarted = process.hrtime.bigint();
const staged = stageProjectMedia(project, {engineRoot: repoRoot, boundary});
timings.stageMs = elapsedMs(stageStarted);
let audioMix = null;
let audioMixPublicPath = staged.audioPublicPath;
if (mode === 'video') {
  const audioStarted = process.hrtime.bigint();
  audioMix = buildProjectAudioMix(project, {boundary});
  timings.audioMixMs = elapsedMs(audioStarted);
  const mixRelative = `source/audio/${projectId}-mix.wav`;
  const mixPublic = assertSafePath(boundary, path.join(staged.publicDir, mixRelative), {
    expect: 'file',
    subtree: 'cache',
  });
  copyFileSync(audioMix.mixPath, mixPublic);
  audioMixPublicPath = mixRelative;
}
const renderProject = {
  ...project.renderProject,
  publicAssets: staged.publicAssets,
  audioPublicPath: audioMixPublicPath,
};

const bundleStarted = process.hrtime.bigint();
const prepared = await bundleProject(project, {
  engineRoot: repoRoot,
  boundary,
  stagedMedia: staged,
  onProgress: () => undefined,
});
timings.bundleMs = elapsedMs(bundleStarted);

// The browser was resolved and validated before any expensive work started.
const browserExecutable = browserReadiness.executable;

const serveUrl = prepared.serveUrl;

const browserStarted = process.hrtime.bigint();
const browser = await openBrowser('chrome', {browserExecutable, logLevel: 'warn'});
let reportFrames = null;
try {
  const compositions = await getCompositions(serveUrl, {
    inputProps: {project: renderProject},
    puppeteerInstance: browser,
    browserExecutable,
    logLevel: 'warn',
  });
  timings.browserMs = elapsedMs(browserStarted);
  const composition = compositions.find((item) => item.id === 'MV-Factory');
  if (!composition) throw new Error('MV-Factory composition is missing');
  if (
    composition.width !== project.config.output.width ||
    composition.height !== project.config.output.height ||
    composition.fps !== project.config.output.fps ||
    composition.durationInFrames !== project.durationInFrames
  ) {
    throw new Error(
      `Composition metadata mismatch: ${composition.width}x${composition.height}@${composition.fps} ${composition.durationInFrames}f`,
    );
  }

  let renderedStart = stillFrame;
  let renderedEnd = stillFrame;

  if (mode === 'still') {
    const stillStarted = process.hrtime.bigint();
    await renderStill({
      composition,
      serveUrl,
      output,
      frame: stillFrame,
      imageFormat: 'png',
      overwrite: true,
      inputProps: {project: renderProject},
      puppeteerInstance: browser,
      browserExecutable,
      logLevel: 'warn',
    });
    timings.renderFramesMs = elapsedMs(stillStarted);
  } else {
    const range = parseFrameRange(frameRange, {durationInFrames: project.durationInFrames});
    if (range.error) {
      throw new Error(
        `Invalid frame range ${frameRange} for ${project.durationInFrames} frames: ${range.error}`,
      );
    }
    if (range.legacy) {
      console.warn(
        `--frames ${frameRange} uses the legacy inclusive form; the equivalent half-open range is ${formatFrameRange(range)}`,
      );
    }
    const {start, end} = range;
    renderedStart = start;
    renderedEnd = end;

    const frameDir = safeRecreateDirectory(
      boundary,
      path.join(boundary.cacheRoot, 'frames', `${projectId}-${start}-${end}`),
    );
    const sequenceDir = safeRecreateDirectory(
      boundary,
      path.join(boundary.cacheRoot, 'sequence', `${projectId}-${start}-${end}`),
    );

    const framesStarted = process.hrtime.bigint();
    const frameResult = await renderFrames({
      composition,
      serveUrl,
      outputDir: frameDir,
      inputProps: {project: renderProject},
      imageFormat: 'png',
      // Remotion's frameRange is inclusive; the CLI range is half-open.
      frameRange: [start, end - 1],
      puppeteerInstance: browser,
      browserExecutable,
      concurrency,
      logLevel: 'warn',
      onStart: (data) => console.log(`renderFrames: ${data.frameCount} frames, concurrency ${data.resolvedConcurrency}`),
      onFrameUpdate: (rendered, frameIndex) => {
        if (rendered === 1 || (rendered % 12 === 0) || rendered === end - start) {
          console.log(`frame ${frameIndex} (${rendered}/${end - start})`);
        }
      },
    });

    timings.renderFramesMs = elapsedMs(framesStarted);

    const rendered = readdirSync(frameDir)
      .filter((name) => name.endsWith('.png'))
      .sort((a, b) => Number(a.match(/(\d+)\.png$/)?.[1] ?? 0) - Number(b.match(/(\d+)\.png$/)?.[1] ?? 0));
    if (rendered.length !== frameResult.frameCount || rendered.length !== end - start) {
      throw new Error(
        `Rendered frame count mismatch: ${rendered.length}, expected ${end - start}`,
      );
    }
    rendered.forEach((name, index) => {
      // Four digits: a 60s master at 24fps is 1440 frames, which a %03d pattern
      // would silently truncate at frame 999.
      renameSync(path.join(frameDir, name), path.join(sequenceDir, `frame-${String(index).padStart(4, '0')}.png`));
    });

    if (!audioMix) throw new Error('Video rendering requires an authoritative audio mix');
    const segmentSamples =
      frameToSampleIndex(end, audioMix.mixSampleRate, project.config.output.fps) -
      frameToSampleIndex(start, audioMix.mixSampleRate, project.config.output.fps);
    const audioSegment = sliceNormalizedMix(
      audioMix.mixWavBytes,
      start,
      end,
      audioMix.mixSampleRate,
      project.config.output.fps,
    );
    const audioFile = assertSafePath(
      boundary,
      path.join(boundary.cacheRoot, 'audio-mix', `${projectId}-segment-${start}-${end}.wav`),
      {expect: 'file', subtree: 'cache'},
    );
    writeFileSync(audioFile, audioSegment);
    const ffmpegArgs = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-framerate',
      String(project.config.output.fps),
      '-start_number',
      '0',
      '-i',
      path.join(sequenceDir, 'frame-%04d.png'),
    ];
    if (audioFile) ffmpegArgs.push('-i', audioFile);
    ffmpegArgs.push(
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '18',
      '-pix_fmt',
      project.config.render.pixelFormat,
      '-colorspace',
      project.config.render.colorSpace,
      '-color_primaries',
      project.config.render.colorSpace,
      '-color_trc',
      project.config.render.colorSpace,
      '-x264-params',
      'colorprim=bt709:transfer=bt709:colormatrix=bt709',
      '-r',
      String(project.config.output.fps),
    );
    if (audioFile) ffmpegArgs.push('-c:a', 'aac', '-b:a', '192k');
    ffmpegArgs.push('-movflags', '+faststart', output);
    const encodeStarted = process.hrtime.bigint();
    execFileSync('ffmpeg', ffmpegArgs, {stdio: 'inherit'});
    timings.ffmpegEncodeMs = elapsedMs(encodeStarted);

    reportFrames = {
      frameDir,
      sequenceDir,
      rendered: rendered.length,
      audioFile,
      audioSegment: {
        startFrame: start,
        endFrameExclusive: end + 1,
        samples: segmentSamples,
        sampleRate: audioMix.mixSampleRate,
      },
    };
  }

  timings.totalMs = elapsedMs(perfStart);
  const measuredMs =
    timings.loadMs +
    timings.stageMs +
    timings.audioMixMs +
    timings.bundleMs +
    timings.browserMs +
    timings.renderFramesMs +
    timings.ffmpegEncodeMs;
  timings.unaccountedMs = Number((timings.totalMs - measuredMs).toFixed(1));
  const report = {
    projectId,
    workspaceRoot: project.workspaceRoot,
    projectDir: project.projectDir,
    configPath: configPath ?? 'project.json',
    publicDir: staged.publicDir,
    publicAssets: staged.publicAssets,
    audioPublicPath: audioMixPublicPath,
    audioMix: audioMix
      ? {
          report: path.relative(project.projectDir, audioMix.reportPath).split(path.sep).join('/'),
          analysis: path
            .relative(project.projectDir, audioMix.analysisPath)
            .split(path.sep)
            .join('/'),
          sha256: audioMix.mixSha256,
          sampleRate: audioMix.mixSampleRate,
          totalSamples: audioMix.mixSampleCount,
          durationSeconds: audioMix.mixDurationSeconds,
        }
      : null,
    bundle: {
      reused: prepared.reused,
      entryPoint: path.relative(project.projectDir, prepared.entryPoint).split(path.sep).join('/'),
      bundleDir: path.relative(project.projectDir, prepared.bundleDir).split(path.sep).join('/'),
      moduleCount: prepared.modules.length,
      modules: prepared.modules.map((module) => ({
        id: module.id,
        sourcePath: module.sourcePath,
        stagedFile: `cache/engine-bundle/modules/${module.stagedFileName}`,
        sha256: module.sha256,
      })),
    },
    composition: {
      id: composition.id,
      width: composition.width,
      height: composition.height,
      fps: composition.fps,
      durationInFrames: composition.durationInFrames,
    },
    mode,
    concurrency: mode === 'still' ? null : concurrency,
    frameRange: mode === 'still' ? [stillFrame, stillFrame] : [renderedStart, renderedEnd],
    output,
    fingerprint: renderEvidenceFingerprint(project.config, project.durationInFrames),
    bytes: statSync(output).size,
    frames: reportFrames,
    encoder: mode === 'video' ? 'system-ffmpeg' : 'remotion-render-still',
    timings: {...timings},
    browser: {
      status: browserReadiness.status,
      source: browserReadiness.source,
      executable: browserReadiness.executable,
      tlsWarning: browserReadiness.tlsWarning,
    },
    networkActions: ['none; local bundle and local files only'],
  };
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close({silent: true});
}
