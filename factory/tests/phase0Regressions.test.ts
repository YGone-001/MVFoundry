import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {audioDurationToleranceSeconds} from '../src/config/duration';
import {validateProjectConfig} from '../src/config/validate';
import {sha256File} from '../src/media/hash';
import {writePcm16Wav} from '../src/media/wav';
import {validatePlannedMedia} from '../src/preproduction/validate';
import {applyCiProfileScaling} from '../src/project/ciProfile';
import {REPO_ROOT} from './helpers';

const withTempDir = (run: (dir: string) => void): void => {
  const dir = path.join(tmpdir(), `mvfoundry-p0-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`);
  mkdirSync(dir, {recursive: true});
  try {
    run(dir);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
};

const writeSyntheticWav = (file: string, seconds: number, toneHz: number): void => {
  const sampleRate = 44100;
  const channels = 2;
  const frames = Math.round(seconds * sampleRate);
  const samples = new Float32Array(frames * channels);
  for (let i = 0; i < frames; i++) {
    const sample = Math.sin((2 * Math.PI * toneHz * i) / sampleRate) * 0.25;
    samples[i * 2] = sample;
    samples[i * 2 + 1] = sample;
  }
  writePcm16Wav(file, samples, sampleRate, channels);
};

const buildPlannedParallax = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind: 'parallax-2p5d',
  backgroundSlot: 'REQ-BG',
  background: {parallax: 0.05, scale: 1},
  camera: {
    kind: 'pan',
    fromX: -0.05,
    fromY: 0,
    fromZoom: 1.05,
    toX: 0.05,
    toY: 0,
    toZoom: 1.05,
    easing: 'easeInOut',
  },
  atmosphere: {kind: 'mist', intensity: 0.3, windX: 0.1},
  light: {amplitude: 0.15, frequency: 1, phase: 0.5},
  layers: [
    {slot: 'REQ-MID', role: 'midground', order: 1, parallax: 0.35, visibleToFrame: 24},
    {slot: 'REQ-SUB', role: 'subject', order: 2, parallax: 0.65, visibleToFrame: 24},
    {slot: 'REQ-FORE', role: 'foreground', order: 3, parallax: 0.9, visibleToFrame: 24},
  ],
  characters: [],
  ...overrides,
});

test('preproduction 2.5D validation matches project bounds for windX, light and background scale', () => {
  assert.ok(
    validatePlannedMedia(
      buildPlannedParallax({
        background: {parallax: 0.05, scale: 0.05},
        atmosphere: {kind: 'mist', intensity: 0.3, windX: -0.4},
        light: {amplitude: 0.35, frequency: 8, phase: 0},
      }),
      'parallax-2p5d',
      'media',
    ),
  );

  assert.throws(
    () => validatePlannedMedia(buildPlannedParallax({atmosphere: {kind: 'mist', intensity: 0.3, windX: 0.45}}), 'parallax-2p5d', 'media'),
    /atmosphere\.windX must be in \[-0\.4, 0\.4\]/,
  );
  assert.throws(
    () => validatePlannedMedia(buildPlannedParallax({light: {amplitude: 0.4, frequency: 1, phase: 0.5}}), 'parallax-2p5d', 'media'),
    /light\.amplitude must be in \[0, 0\.35\]/,
  );
  assert.throws(
    () => validatePlannedMedia(buildPlannedParallax({light: {amplitude: 0.1, frequency: 1, phase: -0.1}}), 'parallax-2p5d', 'media'),
    /light\.phase must be in \[0, 1\]/,
  );
  assert.throws(
    () => validatePlannedMedia(buildPlannedParallax({background: {parallax: 0.05, scale: 0.01}}), 'parallax-2p5d', 'media'),
    /background\.scale must be in \[0\.05, 20\]/,
  );
});

test('audioDurationToleranceSeconds and applyCiProfileScaling match loader and pixel aspect invariants', () => {
  assert.equal(audioDurationToleranceSeconds('wav-pcm', 24), 0.02);
  assert.equal(audioDurationToleranceSeconds('mp3', 24), 0.05);
  assert.equal(audioDurationToleranceSeconds('flac', 12), 1 / 12);

  const hd = applyCiProfileScaling({
    output: {width: 1920, height: 1080},
    visual: {pixel: {internalWidth: 240, internalHeight: 135, samplingFps: 12}},
  });
  assert.deepEqual(hd.output, {width: 960, height: 540});
  assert.ok(
    Math.abs(hd.visual!.pixel!.internalWidth / hd.visual!.pixel!.internalHeight - hd.output.width / hd.output.height) <= 1e-6,
  );

  const oddAspect = applyCiProfileScaling({
    output: {width: 1000, height: 562},
    visual: {pixel: {internalWidth: 250, internalHeight: 140, samplingFps: 12}},
  });
  assert.deepEqual(oddAspect.output, {width: 500, height: 282});
  assert.ok(
    Math.abs(
      oddAspect.visual!.pixel!.internalWidth / oddAspect.visual!.pixel!.internalHeight -
        oddAspect.output.width / oddAspect.output.height,
    ) <= 1e-6,
  );
});

test('FactoryFilm enables canvas smoothing only for non-pixel renderers', () => {
  const source = readFileSync(path.join(REPO_ROOT, 'factory', 'src', 'remotion', 'FactoryFilm.tsx'), 'utf8');
  assert.match(source, /ctx\.imageSmoothingEnabled\s*=\s*!isPixel;/);
});

test('mv-project init and import-audio preserve previousSha256, update empty-timeline frames, and fail closed on authored chapters', () => {
  withTempDir((dir) => {
    const workspace = path.join(dir, 'workspace');
    const sources = path.join(dir, 'sources');
    mkdirSync(workspace, {recursive: true});
    mkdirSync(sources, {recursive: true});

    const wav2s = path.join(sources, 'tone-2s.wav');
    const wav3s = path.join(sources, 'tone-3s.wav');
    const wav4s = path.join(sources, 'tone-4s.wav');
    writeSyntheticWav(wav2s, 2, 220);
    writeSyntheticWav(wav3s, 3, 330);
    writeSyntheticWav(wav4s, 4, 440);
    const sha2s = sha256File(wav2s);
    const sha3s = sha256File(wav3s);

    const script = path.join(REPO_ROOT, 'factory', 'scripts', 'mv-project.mjs');
    const initRaw = execFileSync(
      process.execPath,
      [
        script,
        'init',
        '--project',
        'p0-audio-demo',
        '--workspace',
        workspace,
        '--width',
        '1280',
        '--height',
        '720',
        '--fps',
        '24',
        '--audio',
        wav2s,
        '--source',
        'Synthetic sine 2s',
        '--rights',
        'Synthetic test only',
      ],
      {encoding: 'utf8', windowsHide: true},
    );
    const initJson = JSON.parse(initRaw);
    assert.equal(initJson.status, 'initialized');
    assert.equal(initJson.output.durationInFrames, 48);

    const projectDir = path.join(workspace, 'p0-audio-demo');
    const projectFile = path.join(projectDir, 'project.json');
    const recordFile = path.join(projectDir, 'source', 'audio', 'import-record.json');
    assert.equal(JSON.parse(readFileSync(recordFile, 'utf8')).previousSha256, null);
    validateProjectConfig(JSON.parse(readFileSync(projectFile, 'utf8')), {allowEmptyTimeline: true});

    // Without --replace, importing a different file must fail closed and leave bytes intact.
    const refusedNoReplace = spawnSync(
      process.execPath,
      [
        script,
        'import-audio',
        '--project',
        'p0-audio-demo',
        '--workspace',
        workspace,
        '--audio',
        wav3s,
        '--source',
        'Synthetic sine 3s',
        '--rights',
        'Synthetic test only',
      ],
      {encoding: 'utf8', windowsHide: true},
    );
    assert.notEqual(refusedNoReplace.status, 0);
    assert.equal(JSON.parse(readFileSync(projectFile, 'utf8')).audio.sha256, sha2s);

    // Explicit --replace updates pre-timeline project duration cleanly and records previousSha256.
    const replaceRaw = execFileSync(
      process.execPath,
      [
        script,
        'import-audio',
        '--project',
        'p0-audio-demo',
        '--workspace',
        workspace,
        '--audio',
        wav3s,
        '--source',
        'Synthetic sine 3s',
        '--rights',
        'Synthetic test only',
        '--replace',
      ],
      {encoding: 'utf8', windowsHide: true},
    );
    const replaceJson = JSON.parse(replaceRaw);
    assert.equal(replaceJson.status, 'imported');
    assert.equal(replaceJson.previousFrames, 48);
    assert.equal(replaceJson.nextFrames, 72);
    assert.equal(replaceJson.timingChanged, true);

    const updatedProject = JSON.parse(readFileSync(projectFile, 'utf8'));
    assert.equal(updatedProject.output.durationInFrames, 72);
    assert.equal(updatedProject.audio.sha256, sha3s);
    validateProjectConfig(updatedProject, {allowEmptyTimeline: true});

    const replaceRecord = JSON.parse(readFileSync(recordFile, 'utf8'));
    assert.equal(replaceRecord.previousSha256, sha2s);
    assert.equal(replaceRecord.sha256, sha3s);

    // If chapters are already authored for 72 frames, replacing with a 4s file fails closed
    // without overwriting the existing 3s audio file or project.json.
    updatedProject.chapters = [
      {
        id: 'CH-1',
        title: 'Only chapter',
        startFrame: 0,
        endFrame: 72,
        shots: [
          {
            id: 'SHOT-1',
            startFrame: 0,
            endFrame: 72,
            renderer: 'layered-canvas',
            params: {},
          },
        ],
      },
    ];
    validateProjectConfig(updatedProject);
    writeFileSync(projectFile, `${JSON.stringify(updatedProject, null, 2)}\n`);
    const chapterConflict = spawnSync(
      process.execPath,
      [
        script,
        'import-audio',
        '--project',
        'p0-audio-demo',
        '--workspace',
        workspace,
        '--audio',
        wav4s,
        '--source',
        'Synthetic sine 4s',
        '--rights',
        'Synthetic test only',
        '--replace',
      ],
      {encoding: 'utf8', windowsHide: true},
    );
    assert.notEqual(chapterConflict.status, 0);
    assert.match(chapterConflict.stderr, /timeline-timing-conflict/);
    const masterOnDisk = path.join(projectDir, updatedProject.audio.path);
    assert.equal(sha256File(masterOnDisk), sha3s);
    assert.equal(JSON.parse(readFileSync(projectFile, 'utf8')).output.durationInFrames, 72);
  });
});
