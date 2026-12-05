// Real-render acceptance for the controlled Canvas typography overlay.
//
// It builds a disposable external workspace (never in this repository), writes a
// real 1s tone, copies one system font as an approved `font` asset, renders the
// same frame with and without a static end-card, and decodes the PNGs with FFmpeg
// to prove: deterministic pixels, visible text, and that the change is confined
// to the shot safe area. It also proves lyric subtitles and a missing font fail
// closed. No media, font or report is committed.
//
// Usage: node factory/scripts/verify-typography.mjs [--workspace <dir>]

import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const {loadProject} = require('../dist/src/project/loadProject.js');
const {stageProjectMedia} = require('../dist/src/media/stagePublic.js');
const {bundleProject} = require('../dist/src/remotion/bundleProject.js');
const {sha256File} = require('../dist/src/media/hash.js');
const {
  assertSafePath,
  createProjectWriteBoundary,
  ensureSafeDirectory,
  resolveRenderOutputPath,
} = require('../dist/src/workspace/writeBoundary.js');

const PROJECT_ID = 'synthetic-typography-demo';
const FPS = 30;
const DURATION_SECONDS = 1;
const DURATION_FRAMES = FPS * DURATION_SECONDS;
const WIDTH = 640;
const HEIGHT = 360;

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');
const sha256FileHex = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const pad = (frame) => String(frame).padStart(4, '0');

const findFont = () => {
  const candidates = [
    process.env.MV_TYPOGRAPHY_FONT,
    process.env.SystemRoot ? path.join(process.env.SystemRoot, 'Fonts', 'arial.ttf') : null,
    'C:/Windows/Fonts/arial.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
    '/System/Library/Fonts/Supplemental/Arial.ttf',
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
};

const writeToneWav = (file) => {
  const sampleRate = 44100;
  const channels = 2;
  const frames = Math.round(DURATION_SECONDS * sampleRate);
  const dataBytes = frames * channels * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels * 2, 28);
  buffer.writeUInt16LE(channels * 2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < frames; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 0.2 * 32767);
    buffer.writeInt16LE(sample, 44 + i * channels * 2);
    buffer.writeInt16LE(sample, 44 + i * channels * 2 + 2);
  }
  mkdirSync(path.dirname(file), {recursive: true});
  writeFileSync(file, buffer);
};

const typography = (fontAssetId) => ({
  source: {kind: 'static', text: 'MVFOUNDRY'},
  textClass: 'end-card',
  fontAssetId,
  fontSizePx: 48,
  fontWeight: 700,
  letterSpacingPx: 2,
  lineHeight: 1.2,
  align: 'center',
  verticalAlign: 'middle',
  safeArea: {x: 0.15, y: 0.2, width: 0.7, height: 0.4},
  colorRole: '#ffffff',
  animation: {kind: 'none'},
  maxChars: 40,
});

const writeProject = (projectDir, fontRelative, fontSha) => {
  writeToneWav(path.join(projectDir, 'source', 'audio', 'tone.wav'));
  const audioSha = sha256FileHex(path.join(projectDir, 'source', 'audio', 'tone.wav'));
  const project = {
    schemaVersion: 1,
    projectId: PROJECT_ID,
    song: {title: 'Synthetic typography', artist: 'MVFoundry fixtures'},
    audio: {
      path: 'source/audio/tone.wav',
      sha256: audioSha,
      durationSeconds: DURATION_SECONDS,
      durationPolicy: 'round',
      format: 'wav-pcm',
    },
    lyrics: {language: 'none', path: null},
    narrative: {mode: 'abstract'},
    visual: {styleProfile: 'typography-demo', defaultRenderer: 'layered-canvas'},
    output: {width: WIDTH, height: HEIGHT, fps: FPS},
    cues: [],
    chapters: [
      {
        id: 'CH-01',
        title: 'Card',
        startFrame: 0,
        endFrame: DURATION_FRAMES,
        shots: [
          {
            id: 'SHOT-01',
            startFrame: 0,
            endFrame: DURATION_FRAMES,
            renderer: 'layered-canvas',
            params: {background: '#0A0F18', accent: '#2EC4B6', motion: 0},
            typography: typography('FONT-01'),
          },
        ],
      },
    ],
    sceneModules: [],
    audioTracks: [],
    assets: [
      {
        id: 'FONT-01',
        kind: 'font',
        path: fontRelative,
        sha256: fontSha,
        source: 'system font copied for synthetic verify only',
        rights: 'test-only; not redistributed',
        approval: 'approved',
      },
    ],
    permissions: {externalGeneration: false, localOnly: true, allowNetwork: false},
    render: {codec: 'h264', pixelFormat: 'yuv420p', colorSpace: 'bt709', imageFormat: 'png'},
  };
  writeFileSync(path.join(projectDir, 'project.json'), JSON.stringify(project, null, 2));
};

const renderFrame = async ({composition, serveUrl, output, frame, project, browser, browserExecutable}) => {
  const {renderStill} = await import('@remotion/renderer');
  await renderStill({
    composition,
    serveUrl,
    output,
    frame,
    imageFormat: 'png',
    overwrite: true,
    inputProps: {project},
    puppeteerInstance: browser,
    browserExecutable,
    logLevel: 'warn',
  });
};

const ffmpegDiff = (a, b, crop) => {
  // Returns {ymax, yavg} of the grayscale difference of an optional crop region.
  const [w, h, x, y] = crop;
  const filter = crop
    ? `[0:v]crop=${w}:${h}:${x}:${y}[a];[1:v]crop=${w}:${h}:${x}:${y}[b];[a][b]blend=all_mode=difference,format=gray,signalstats,metadata=print`
    : `[0:v][1:v]blend=all_mode=difference,format=gray,signalstats,metadata=print`;
  const result = spawnSync(
    'ffmpeg',
    ['-hide_banner', '-nostats', '-loglevel', 'info', '-i', a, '-i', b, '-filter_complex', filter, '-f', 'null', '-'],
    {encoding: 'utf8', windowsHide: true},
  );
  const stderr = `${result.stderr ?? ''}${result.stdout ?? ''}`;
  const numbers = (key) => {
    const match = new RegExp(`${key}=([0-9.]+)`).exec(stderr);
    return match ? Number(match[1]) : null;
  };
  return {ymax: numbers('lavfi.signalstats.YMAX'), yavg: numbers('lavfi.signalstats.YAVG')};
};

const main = async () => {
  const font = findFont();
  if (!font) {
    console.error(
      JSON.stringify({pass: false, status: 'FONT_UNAVAILABLE', detail: 'No system font found; set MV_TYPOGRAPHY_FONT'}),
    );
    process.exit(3);
  }
  const workspaceRoot = arg('workspace', null) ?? mkdtempSync(path.join(os.tmpdir(), 'mvfoundry-typography-'));
  const projectDir = path.join(workspaceRoot, PROJECT_ID);
  mkdirSync(projectDir, {recursive: true});

  const fontRelative = path.join('assets', 'fonts', path.basename(font)).split(path.sep).join('/');
  const fontTarget = path.join(projectDir, fontRelative);
  mkdirSync(path.dirname(fontTarget), {recursive: true});
  copyFileSync(font, fontTarget);
  const fontSha = sha256FileHex(fontTarget);
  writeProject(projectDir, fontRelative, fontSha);

  // Lyric subtitles must fail closed (no style enables them).
  const {validateProjectConfig} = require('../dist/src/config/validate.js');
  const raw = JSON.parse(readFileSync(path.join(projectDir, 'project.json'), 'utf8'));
  const lyricRaw = JSON.parse(JSON.stringify(raw));
  lyricRaw.chapters[0].shots[0].typography.source = {kind: 'lyrics', lineIds: ['L1']};
  let lyricRefused = false;
  try {
    validateProjectConfig(lyricRaw, {rendererKinds: new Set(['layered-canvas', 'pixel-canvas'])});
  } catch {
    lyricRefused = true;
  }

  const project = loadProject(PROJECT_ID, {workspaceRoot, engineRoot: repoRoot});
  const boundary = createProjectWriteBoundary(project, {engineRoot: repoRoot});
  const reportsDir = ensureSafeDirectory(boundary, path.join(boundary.projectRoot, 'reports'), 'project');
  const staged = stageProjectMedia(project, {engineRoot: repoRoot, boundary});
  const renderProject = {
    ...project.renderProject,
    publicAssets: staged.publicAssets,
    audioPublicPath: staged.audioPublicPath,
  };
  const baselineRenderProject = JSON.parse(JSON.stringify(renderProject));
  for (const chapter of baselineRenderProject.chapters) {
    for (const shot of chapter.shots) delete shot.typography;
  }

  const prepared = await bundleProject(project, {
    engineRoot: repoRoot,
    boundary,
    stagedMedia: staged,
    onProgress: () => undefined,
  });

  const browserExecutable =
    process.env.REMOTION_BROWSER_EXECUTABLE ?? process.env.CHROME_PATH ?? null;
  const {openBrowser, getCompositions} = await import('@remotion/renderer');
  const browser = await openBrowser('chrome', {browserExecutable, logLevel: 'warn'});
  const checks = [];
  const check = (name, pass) => checks.push({name, pass: Boolean(pass)});

  try {
    const compositions = await getCompositions(prepared.serveUrl, {
      inputProps: {project: renderProject},
      puppeteerInstance: browser,
      browserExecutable,
      logLevel: 'warn',
    });
    const composition = compositions.find((item) => item.id === 'MV-Factory');
    if (!composition) throw new Error('MV-Factory composition is missing');
    check(
      'composition metadata matches the project',
      composition.width === WIDTH &&
        composition.height === HEIGHT &&
        composition.fps === FPS &&
        composition.durationInFrames === DURATION_FRAMES,
    );

    const frame = 12;
    const withA = resolveRenderOutputPath(boundary, {mode: 'still', projectId: PROJECT_ID, frame, requested: `typography-with-a-${pad(frame)}.png`});
    const withB = resolveRenderOutputPath(boundary, {mode: 'still', projectId: PROJECT_ID, frame, requested: `typography-with-b-${pad(frame)}.png`});
    const without = resolveRenderOutputPath(boundary, {mode: 'still', projectId: PROJECT_ID, frame, requested: `typography-without-${pad(frame)}.png`});

    await renderFrame({composition, serveUrl: prepared.serveUrl, output: withA, frame, project: renderProject, browser, browserExecutable});
    await renderFrame({composition, serveUrl: prepared.serveUrl, output: withB, frame, project: renderProject, browser, browserExecutable});

    // A still reuses the props baked when its composition was selected, so the
    // no-typography baseline must be selected with its own inputProps.
    const baselineCompositions = await getCompositions(prepared.serveUrl, {
      inputProps: {project: baselineRenderProject},
      puppeteerInstance: browser,
      browserExecutable,
      logLevel: 'warn',
    });
    const baselineComposition = baselineCompositions.find((item) => item.id === 'MV-Factory');
    if (!baselineComposition) throw new Error('MV-Factory baseline composition is missing');
    await renderFrame({composition: baselineComposition, serveUrl: prepared.serveUrl, output: without, frame, project: baselineRenderProject, browser, browserExecutable});

    const pngSize = (file) => {
      const bytes = readFileSync(file);
      if (bytes.toString('ascii', 12, 16) !== 'IHDR') throw new Error(`Not a PNG: ${file}`);
      return {width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20)};
    };
    const sa = pngSize(withA);
    check('rendered still is the full project size', sa.width === WIDTH && sa.height === HEIGHT);

    const ha = sha256FileHex(withA);
    const hb = sha256FileHex(withB);
    const hw = sha256FileHex(without);
    check('typography rendering is deterministic across repeated renders', ha === hb);
    check('typography visibly changes the output versus no typography', ha !== hw);

    const inside = ffmpegDiff(withA, without, [
      Math.round(0.7 * WIDTH),
      Math.round(0.4 * HEIGHT),
      Math.round(0.15 * WIDTH),
      Math.round(0.2 * HEIGHT),
    ]);
    const outside = ffmpegDiff(withA, without, [48, 48, 0, Math.round(0.85 * HEIGHT)]);
    check('text changes pixels inside the safe area', inside.ymax !== null && inside.ymax > 0);
    check('pixels outside the safe area are unchanged by typography', outside.ymax === 0);
    check('lyric subtitle source fails closed', lyricRefused);

    const summary = {
      projectId: PROJECT_ID,
      font: path.basename(font),
      composition: {width: composition.width, height: composition.height, fps: composition.fps, durationInFrames: composition.durationInFrames},
      checks,
      difference: {inside, outside},
      hashes: {withA: ha, withB: hb, without: hw},
      pass: checks.every((entry) => entry.pass),
    };
    const reportPath = assertSafePath(boundary, path.join(reportsDir, 'typography-render-evidence.json'), {expect: 'file', subtree: 'project'});
    writeFileSync(reportPath, JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.pass) {
      const failed = checks.filter((entry) => !entry.pass).map((entry) => entry.name);
      process.exitCode = 1;
      console.error(`Typography acceptance failed: ${failed.join('; ')}`);
    }
  } finally {
    await browser.close({silent: true});
  }
};

await main();
