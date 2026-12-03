// Generic local MV project initialization and explicit audio import.
//
// This is the production entry point for a project that is NOT the built-in
// Signal Garden rehearsal. Every input is explicit: the project id, the
// authorized external workspace root, the output profile, and one selected
// local audio source with its declared provenance and rights. Nothing here
// scans folders, imports media automatically, touches existing projects, or
// contacts any service.
//
// Usage:
//   node factory/scripts/mv-project.mjs init \
//     --project <id> --workspace <root> \
//     --width 1280 --height 720 --fps 24 \
//     --audio <absolute-or-workspace-relative-path> \
//     --source "<where the file came from>" \
//     --rights "<declared rights statement>" \
//     [--title "<song title>"] [--artist "<artist>"]
//
//   node factory/scripts/mv-project.mjs import-audio \
//     --project <id> --workspace <root> \
//     --audio <path> --source "<...>" --rights "<...>" \
//     --replace  # explicit decision to supersede an approved source
//
// A user-declared rights assertion is an operational record, not independent
// verification of copyright ownership. Source bytes are preserved untouched.

import {createHash} from 'node:crypto';
import {copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

const args = process.argv.slice(2);
const command = args[0];
const arg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const hasFlag = (name) => args.includes(`--${name}`);

const fail = (message, code = 2) => {
  console.error(JSON.stringify({status: 'REFUSED', code, message}, null, 2));
  process.exit(1);
};

if (!command || command === '--help' || command === 'help') {
  console.log(`mv-project — generic local MV project initialization and audio import

Commands:
  init          create a new project in an authorized external workspace
  attach-style  attach a reviewed project module as the selected visual style
  import-audio  import or explicitly replace the master audio source

init:
  --project <id>          project identifier (required)
  --workspace <root>      external workspace root (or MV_WORKSPACE_ROOT)
  --width <n> --height <n>  output dimensions, both even and >= 16
  --fps <n>               frames per second, 1..120
  --audio <path>          one explicitly selected local audio file
  --source "<text>"       declared provenance of the audio file
  --rights "<text>"       declared rights statement for the audio file
  --title "<text>" --artist "<text>"   optional song metadata
  --style-id <id>         optional registered visual style; writes an
                          UNREGISTERED scaffold at scenes/style-gallery.ts
  --metadata-file <path>  explicit UTF-8 JSON document with title, artist,
                          source, rights and/or styleProfile; identical values
                          may also be passed on the command line, differing
                          values are refused
  --force                 allow init when only an empty project dir exists

attach-style:
  --project <id> --workspace <root>
  --style-id <id>         registered visual style to select
  --module <path>         project-relative .ts/.tsx module under scenes/
  --approve-module        explicit approval of the exact module source
  --module-id <id>        manifest module id (default style-gallery)
  --note "<text>"         optional reviewer note recorded in visual.style

import-audio:
  --project <id> --workspace <root>
  --audio <path> --source "<text>" --rights "<text>"
  --metadata-file <path>  explicit UTF-8 JSON document supplying source/rights
  --replace               explicitly supersede an already approved source

reapprove-module:
  --project <id> --workspace <root> --module-id <id>
                          re-run the source policy and export-body precheck,
                          then record the new SHA256 of an already declared
                          module after its source was edited

Nothing here approves assets, plans, or storyboards, and nothing contacts a
provider.`);
  process.exit(0);
}

if (!['init', 'import-audio', 'attach-style', 'reapprove-module'].includes(command)) {
  fail(`unknown command ${command}`);
}

// ---------------------------------------------------------------------------
// Shared validation
// ---------------------------------------------------------------------------

const projectId = arg('project');
if (!projectId) fail('--project is required');
if (!/^[a-z0-9][a-z0-9-]{2,62}[a-z0-9]$/.test(projectId)) {
  fail(`project id ${projectId} is invalid: use 4-64 lowercase letters, digits and hyphens`);
}

const workspaceRoot = arg('workspace', process.env.MV_WORKSPACE_ROOT);
if (!workspaceRoot) fail('MV_WORKSPACE_ROOT or --workspace is required');

const {createWriteBoundary, ensureSafeDirectory, assertSafePath} = require('../dist/src/workspace/writeBoundary.js');
const {resolveProjectDir} = require('../dist/src/workspace/guard.js');
const {durationFramesFromSeconds} = require('../dist/src/config/duration.js');
const {validateProjectConfig} = require('../dist/src/config/validate.js');
const {assertProjectSceneModuleSource} = require('../dist/src/project/sceneModules.js');
const {assertRegisteredStyle} = require('../dist/src/style/catalog.js');
const {
  STYLE_SCAFFOLD_MODULE_ID,
  STYLE_SCAFFOLD_RELATIVE_PATH,
  applyStyleAttachment,
  assertStyleModulePath,
  styleScaffoldHeader,
} = require('../dist/src/style/scaffold.js');
const {probeAudio} = require('../dist/src/media/audioProbe.js');
const {sha256File} = require('../dist/src/media/hash.js');
const {parseProjectMetadataFile, mergeProjectMetadata} = require('../dist/src/project/metadata.js');

// Metadata may come from an explicitly selected UTF-8 JSON document so that
// non-ASCII titles, artists, provenance and rights statements never depend on
// the parent shell's argument encoding.
const readMetadata = () => {
  const file = arg('metadata-file');
  if (!file) return {metadata: {}, file: null};
  const resolved = absolute(file);
  if (!existsSync(resolved)) {
    fail(`metadata file does not exist: ${resolved}`, 'missing-metadata-file');
  }
  return {metadata: parseProjectMetadataFile(resolved), file: resolved};
};

const absolute = (value) => path.resolve(value);
const workspaceAbsolute = absolute(workspaceRoot);
const repoAbsolute = absolute(repoRoot);

// The workspace must be outside the engine root; nothing engine-owned is a
// valid destination for project data.
if (workspaceAbsolute === repoAbsolute || workspaceAbsolute.startsWith(repoAbsolute + path.sep)) {
  fail('the workspace root must be outside the engine root', 'engine-root-destination');
}
mkdirSync(workspaceAbsolute, {recursive: true});

const projectDir = path.join(workspaceAbsolute, projectId);
const projectFile = path.join(projectDir, 'project.json');

const canonical = (file) => {
  let real;
  try {
    real = require('node:fs').realpathSync(file);
  } catch (error) {
    fail(`cannot resolve ${file}: ${error.message}`, 'unreadable-path');
  }
  if (real !== absolute(file)) {
    // A symlink or junction was followed somewhere else; refuse rather than
    // import bytes from an uncontrolled location.
    fail(`path resolves outside its declared location: ${file} -> ${real}`, 'symlink-escape');
  }
  return real;
};

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

// ---------------------------------------------------------------------------
// Audio import (shared by init and import-audio)
// ---------------------------------------------------------------------------

const FORMAT_BY_EXTENSION = {
  '.wav': 'wav-pcm',
  '.mp3': 'mp3',
  '.flac': 'flac',
  '.m4a': 'm4a-aac',
  '.aac': 'm4a-aac',
  '.mp4': 'm4a-aac',
};

const importAudio = ({
  boundary,
  targetDir,
  sourcePath,
  sourceDeclaration,
  rightsDeclaration,
  replace,
  existingAudio = null,
  onProbed = null,
}) => {
  if (!sourcePath) fail('--audio is required', 'missing-audio');
  if (!sourceDeclaration || !sourceDeclaration.trim()) fail('--source is required: declare where the file came from', 'missing-provenance');
  if (!rightsDeclaration || !rightsDeclaration.trim()) fail('--rights is required: declare the rights basis', 'missing-rights');

  const resolved = absolute(sourcePath);
  if (!existsSync(resolved)) fail(`audio source does not exist: ${resolved}`, 'missing-audio');
  const stat = statSync(resolved);
  if (!stat.isFile()) fail(`audio source is not a regular file: ${resolved}`, 'missing-audio');
  if (stat.size < 1024) fail(`audio source is only ${stat.size} bytes`, 'unsupported-audio');
  canonical(resolved);

  const extension = path.extname(resolved).toLowerCase();
  const expectedFormat = FORMAT_BY_EXTENSION[extension];
  if (!expectedFormat) {
    fail(`unsupported audio extension ${extension}; supported: wav, mp3, flac, m4a/aac`, 'unsupported-audio');
  }

  // Probe the real bytes before anything is copied.
  let metadata;
  try {
    metadata = probeAudio(resolved, 'AUDIO-MASTER', expectedFormat);
  } catch (error) {
    fail(`audio probe failed: ${error.message}`, 'unsupported-audio');
  }
  if (metadata.decodedDurationSeconds < 1) {
    fail(`decoded duration ${metadata.decodedDurationSeconds}s is too short`, 'unsupported-audio');
  }
  if (metadata.hasUnexpectedStreams) {
    fail('the audio source carries unexpected streams', 'unsupported-audio');
  }

  const sourceSha = sha256File(resolved);
  const targetRelative = `source/audio/${projectId}-master${extension}`;
  const targetAbsolute = path.join(targetDir, targetRelative);
  ensureSafeDirectory(boundary, path.dirname(targetAbsolute), 'project');

  if (existingAudio && existingAudio.sha256 === sourceSha && existsSync(path.join(targetDir, existingAudio.path))) {
    return {
      status: 'unchanged',
      path: existingAudio.path,
      sha256: sourceSha,
      format: metadata.format,
      decodedDurationSeconds: metadata.decodedDurationSeconds,
      sampleRate: metadata.sampleRate,
      channels: metadata.channels,
      fileSizeBytes: metadata.fileSizeBytes,
    };
  }
  if (existingAudio && existingAudio.sha256 !== sourceSha && !replace) {
    fail(
      `a different audio source is already imported (${existingAudio.sha256.slice(0, 12)} != ${sourceSha.slice(0, 12)}); ` +
        'pass --replace to explicitly supersede it',
      'source-hash-mismatch',
    );
  }

  if (existsSync(targetAbsolute)) {
    const existingSha = sha(targetAbsolute);
    if (existingSha === sourceSha) {
      // Idempotent: the identical approved source is already present.
      return {
        status: 'unchanged',
        path: targetRelative,
        sha256: sourceSha,
        format: metadata.format,
        decodedDurationSeconds: metadata.decodedDurationSeconds,
        sampleRate: metadata.sampleRate,
        channels: metadata.channels,
        fileSizeBytes: metadata.fileSizeBytes,
      };
    }
    if (!replace) {
      fail(
        `a different audio source is already imported (${existingSha.slice(0, 12)} != ${sourceSha.slice(0, 12)}); ` +
          'pass --replace to explicitly supersede it',
        'source-hash-mismatch',
      );
    }
  }

  if (onProbed) {
    onProbed({
      path: targetRelative,
      sha256: sourceSha,
      format: metadata.format,
      decodedDurationSeconds: metadata.decodedDurationSeconds,
      sampleRate: metadata.sampleRate,
      sourceDeclaration: sourceDeclaration.trim(),
      rightsDeclaration: rightsDeclaration.trim(),
    });
  }

  // Copy the bytes; the source is never moved, trimmed, stretched or resampled.
  assertSafePath(boundary, targetAbsolute, {expect: 'file', subtree: 'project'});
  copyFileSync(resolved, targetAbsolute);
  const copiedSha = sha256File(targetAbsolute);
  if (copiedSha !== sourceSha) {
    fail(`copy verification failed: expected ${sourceSha}, found ${copiedSha}`, 'source-hash-mismatch');
  }

  return {
    status: existsSync(targetAbsolute) ? 'imported' : 'imported',
    path: targetRelative,
    sha256: sourceSha,
    format: metadata.format,
    container: metadata.container,
    codec: metadata.codec,
    decodedDurationSeconds: metadata.decodedDurationSeconds,
    probeDurationSeconds: metadata.probeDurationSeconds,
    sampleRate: metadata.sampleRate,
    channels: metadata.channels,
    channelLayout: metadata.channelLayout,
    fileSizeBytes: metadata.fileSizeBytes,
    sourceDeclaration: sourceDeclaration.trim(),
    rightsDeclaration: rightsDeclaration.trim(),
    sourcePath: path.basename(resolved),
    importedAt: new Date().toISOString(),
    note: 'The source file was copied byte-for-byte. It was not trimmed, stretched or resampled; decoded duration is reported so the caller can derive the frame count.',
  };
};

// ---------------------------------------------------------------------------
// init
// ---------------------------------------------------------------------------

if (command === 'init') {
  const width = Number(arg('width'));
  const height = Number(arg('height'));
  const fps = Number(arg('fps'));
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16 || width > 7680 || height > 4320) {
    fail('--width and --height must be integers between 16 and 7680/4320', 'invalid-output-profile');
  }
  if (width % 2 !== 0 || height % 2 !== 0) {
    fail('--width and --height must be even (yuv420p requirement)', 'invalid-output-profile');
  }
  if (!Number.isInteger(fps) || fps < 1 || fps > 120) {
    fail('--fps must be an integer between 1 and 120', 'invalid-output-profile');
  }

  const styleId = arg('style-id');
  if (styleId) {
    try {
      assertRegisteredStyle(styleId);
    } catch (error) {
      fail(error.message, 'unknown-style');
    }
  }

  if (existsSync(projectFile)) {
    fail(`project ${projectId} already exists at ${projectFile}; refusing to overwrite project.json`, 'project-collision');
  }
  if (existsSync(projectDir) && !hasFlag('force')) {
    const entries = require('node:fs').readdirSync(projectDir);
    if (entries.length > 0) {
      fail(`directory ${projectDir} already exists and is not empty`, 'project-collision');
    }
  }

  // Create the project skeleton first, then enforce the write boundary.
  for (const dir of ['source/audio', 'assets', 'preproduction', 'scenes', 'renders', 'reports', 'cache']) {
    mkdirSync(path.join(projectDir, dir), {recursive: true});
  }
  const boundary = createWriteBoundary({projectDir, engineRoot: repoRoot});
  ensureSafeDirectory(boundary, path.join(projectDir, 'source', 'audio'), 'project');
  ensureSafeDirectory(boundary, path.join(projectDir, 'assets'), 'project');
  ensureSafeDirectory(boundary, path.join(projectDir, 'preproduction'), 'project');
  ensureSafeDirectory(boundary, path.join(projectDir, 'scenes'), 'project');
  ensureSafeDirectory(boundary, path.join(projectDir, 'renders'), 'project');
  ensureSafeDirectory(boundary, path.join(projectDir, 'reports'), 'project');

  const {metadata: fileMetadata, file: metadataFile} = readMetadata();
  const metadata = mergeProjectMetadata(
    {
      title: arg('title'),
      artist: arg('artist'),
      source: arg('source'),
      rights: arg('rights'),
      styleProfile: arg('style'),
    },
    fileMetadata,
    metadataFile,
  );

  const audio = importAudio({
    boundary,
    targetDir: projectDir,
    sourcePath: arg('audio'),
    sourceDeclaration: metadata.source ?? '',
    rightsDeclaration: metadata.rights ?? '',
    replace: false,
  });

  const fpsRatio = fps;
  const durationInFrames = durationFramesFromSeconds(audio.decodedDurationSeconds, fpsRatio, 'round');

  // A style scaffold is written but deliberately left OUT of sceneModules.
  // Only an explicit attach-style --approve-module may register it, so a
  // generated file can never be mistaken for a reviewed module.
  let styleScaffold = null;
  if (styleId) {
    const template = readFileSync(path.join(here, 'support', 'style-gallery-module.ts'), 'utf8');
    const source = `${styleScaffoldHeader(styleId)}\n${template}`;
    const target = assertSafePath(boundary, path.join(projectDir, STYLE_SCAFFOLD_RELATIVE_PATH), {
      expect: 'file',
      subtree: 'project',
    });
    writeFileSync(target, source);
    styleScaffold = {
      styleId,
      moduleId: STYLE_SCAFFOLD_MODULE_ID,
      path: STYLE_SCAFFOLD_RELATIVE_PATH,
      sha256: sha(target),
      registered: false,
      note: 'The scaffold is not in sceneModules until attach-style --approve-module is run.',
      nextCommand: `node factory/scripts/mv-project.mjs attach-style --project ${projectId} --workspace <root> --style-id ${styleId} --module ${STYLE_SCAFFOLD_RELATIVE_PATH} --approve-module`,
    };
  }

  const project = {
    schemaVersion: 1,
    projectId,
    song: {
      title: metadata.title ?? projectId,
      artist: metadata.artist ?? 'unspecified',
    },
    audio: {
      path: audio.path,
      sha256: audio.sha256,
      durationSeconds: audio.decodedDurationSeconds,
      durationPolicy: 'round',
      format: audio.format,
      assetId: 'AUDIO-MASTER',
      mixSampleRate: audio.sampleRate,
    },
    lyrics: {language: 'none', path: null},
    narrative: {mode: 'narrative'},
    visual: {
      styleProfile: metadata.styleProfile ?? styleId ?? 'unspecified',
      defaultRenderer: 'layered-canvas',
      pixel: {
        internalWidth: Math.max(8, Math.round(width / 4)),
        internalHeight: Math.max(8, Math.round(height / 4)),
        samplingFps: 12,
      },
    },
    output: {width, height, fps, durationInFrames, aspectRatio: `${width}:${height}`},
    cues: [],
    chapters: [],
    sceneModules: [],
    audioTracks: [],
    assets: [
      {
        id: 'AUDIO-MASTER',
        kind: 'audio-reference',
        path: audio.path,
        sha256: audio.sha256,
        source: audio.sourceDeclaration,
        rights: audio.rightsDeclaration,
        approval: 'approved',
      },
    ],
    // P0 default-deny. Nothing in this workflow can change these.
    permissions: {externalGeneration: false, localOnly: true, allowNetwork: false},
    render: {codec: 'h264', pixelFormat: 'yuv420p', colorSpace: 'bt709', imageFormat: 'png'},
  };

  validateProjectConfig(project, {allowEmptyTimeline: true});
  assertSafePath(boundary, projectFile, {expect: 'file', subtree: 'project'});
  writeJson(projectFile, project);
  const importRecordFile = assertSafePath(
    boundary,
    path.join(projectDir, 'source', 'audio', 'import-record.json'),
    {expect: 'file', subtree: 'project'},
  );
  writeJson(importRecordFile, {
    schemaVersion: 1,
    projectId,
    previousSha256: null,
    ...audio,
    verification: 'A user-declared rights assertion is an operational record, not independent verification of copyright ownership.',
  });

  console.log(JSON.stringify({
    status: 'initialized',
    projectId,
    projectDir: path.relative(workspaceAbsolute, projectDir).split(path.sep).join('/'),
    output: {width, height, fps, durationInFrames, aspectRatio: project.output.aspectRatio},
    audio: {
      path: audio.path,
      sha256: audio.sha256,
      format: audio.format,
      decodedDurationSeconds: audio.decodedDurationSeconds,
      sampleRate: audio.sampleRate,
      channels: audio.channels,
      frameCount: durationInFrames,
      sourceDeclaration: audio.sourceDeclaration,
      rightsDeclaration: audio.rightsDeclaration,
    },
    permissions: project.permissions,
    ...(styleScaffold ? {styleScaffold} : {}),
    note: 'No asset, plan or storyboard has been approved. Production stays blocked until every requirement is reviewed.',
  }, null, 2));
  process.exit(0);
}

// ---------------------------------------------------------------------------
// attach-style
// ---------------------------------------------------------------------------

if (command === 'attach-style') {
  const styleId = arg('style-id');
  if (!styleId) fail('--style-id is required', 'missing-style');
  if (!arg('module')) fail('--module is required', 'missing-module');
  if (!hasFlag('approve-module')) {
    fail(
      '--approve-module is required: it is the explicit approval of the exact module source',
      'module-not-approved',
    );
  }
  try {
    assertRegisteredStyle(styleId);
  } catch (error) {
    fail(error.message, 'unknown-style');
  }

  let moduleRelative;
  try {
    moduleRelative = assertStyleModulePath(arg('module'));
  } catch (error) {
    fail(error.message, 'invalid-module-path');
  }
  const moduleId = arg('module-id', STYLE_SCAFFOLD_MODULE_ID);
  const note = arg('note');

  let attachedProjectDir;
  try {
    attachedProjectDir = resolveProjectDir({
      workspaceRoot: workspaceAbsolute,
      projectId,
      engineRoot: repoRoot,
    });
  } catch (error) {
    fail(error.message, 'unknown-project');
  }
  const attachedProjectFile = path.join(attachedProjectDir, 'project.json');
  if (!existsSync(attachedProjectFile)) fail(`missing project.json in ${attachedProjectDir}`, 'unknown-project');

  let current;
  try {
    current = validateProjectConfig(readJson(attachedProjectFile), {allowEmptyTimeline: true});
  } catch (error) {
    fail(`project.json is not loadable: ${error.message}`, 'invalid-project');
  }

  // Existing sources stay immutable. Missing declared sources are a hard
  // refusal rather than a silently unprotected file.
  const sourcePaths = [];
  const audioAbsolute = path.resolve(attachedProjectDir, current.audio.path);
  if (!existsSync(audioAbsolute)) {
    fail(`master audio does not exist: ${current.audio.path}`, 'missing-audio');
  }
  sourcePaths.push(audioAbsolute);
  for (const declared of current.sceneModules) {
    const absoluteModule = path.resolve(attachedProjectDir, declared.path);
    if (!existsSync(absoluteModule)) {
      fail(`declared scene module does not exist: ${declared.path}`, 'declared-scene-module-missing');
    }
    sourcePaths.push(absoluteModule);
  }

  let boundary;
  try {
    boundary = createWriteBoundary({projectDir: attachedProjectDir, engineRoot: repoRoot, sourcePaths});
  } catch (error) {
    fail(`cannot protect existing project sources: ${error.message}`, 'unsafe-project');
  }

  let moduleAbsolute;
  try {
    moduleAbsolute = assertSafePath(boundary, path.join(attachedProjectDir, moduleRelative), {
      expect: 'file',
      subtree: 'project',
    });
  } catch (error) {
    fail(error.message, 'unsafe-module-path');
  }

  const bytes = readFileSync(moduleAbsolute);
  if (bytes.length === 0 || bytes.length > 512 * 1024) {
    fail(`style module must be between 1 and ${512 * 1024} bytes`, 'unsupported-module-size');
  }
  const sourceText = bytes.toString('utf8');
  if (sourceText.includes('\0')) fail('style module contains NUL bytes', 'invalid-module-source');
  try {
    assertProjectSceneModuleSource(sourceText, moduleRelative, moduleId);
  } catch (error) {
    fail(`style module failed the static source policy: ${error.message}`, 'module-source-policy');
  }
  const moduleSha = sha(moduleAbsolute);

  let next;
  try {
    next = applyStyleAttachment(current, {
      styleId,
      modulePath: moduleRelative,
      sha256: moduleSha,
      moduleId,
      note,
    });
  } catch (error) {
    fail(error.message, 'style-attachment-refused');
  }

  let validated;
  try {
    validated = validateProjectConfig(next, {allowEmptyTimeline: true});
  } catch (error) {
    fail(`attached style is not valid: ${error.message}`, 'invalid-attached-project');
  }

  assertSafePath(boundary, attachedProjectFile, {expect: 'file', subtree: 'project'});
  writeJson(attachedProjectFile, validated);

  const reportsDir = ensureSafeDirectory(boundary, path.join(attachedProjectDir, 'reports'), 'project');
  writeJson(path.join(reportsDir, 'style-attachment.json'), {
    schemaVersion: 1,
    projectId,
    styleId,
    moduleId,
    modulePath: moduleRelative,
    sha256: moduleSha,
    approval: 'explicit --approve-module',
    note: note ?? null,
    verification: {
      sourcePolicy: 'passed',
      hash: 'recorded-before-write',
      bundleBind: 'not-run',
    },
    warning: 'A recorded approval is an operational decision, not an artistic verdict.',
  });

  console.log(JSON.stringify({
    status: 'style-attached',
    projectId,
    projectDir: path.relative(workspaceAbsolute, attachedProjectDir).split(path.sep).join('/'),
    styleId,
    moduleId,
    modulePath: moduleRelative,
    sha256: moduleSha,
    defaultRenderer: validated.visual.defaultRenderer,
    note: 'No asset, plan or storyboard has been approved. Run preproduction planning next.',
  }, null, 2));
  process.exit(0);
}

// ---------------------------------------------------------------------------
// reapprove-module
// ---------------------------------------------------------------------------

if (command === 'reapprove-module') {
  const moduleId = arg('module-id');
  if (!moduleId) fail('--module-id is required', 'missing-module-id');
  if (!existsSync(projectFile)) fail(`project ${projectId} does not exist in ${workspaceAbsolute}`, 'unknown-project');

  const boundary = createWriteBoundary({projectDir, engineRoot: repoRoot});
  let project;
  try {
    project = readJson(projectFile);
    validateProjectConfig(project, {allowEmptyTimeline: true});
  } catch (error) {
    fail(`project.json is not valid: ${error.message}`, 'invalid-project');
  }

  const moduleIndex = (project.sceneModules ?? []).findIndex((entry) => entry.id === moduleId);
  if (moduleIndex < 0) {
    fail(`project ${projectId} does not declare scene module ${moduleId}`, 'unknown-module');
  }
  const declared = project.sceneModules[moduleIndex];

  let moduleAbsolute;
  try {
    moduleAbsolute = assertSafePath(boundary, path.join(projectDir, declared.path), {
      expect: 'file',
      subtree: 'project',
    });
  } catch (error) {
    fail(error.message, 'unsafe-module-path');
  }

  const bytes = readFileSync(moduleAbsolute);
  if (bytes.length === 0 || bytes.length > 512 * 1024) {
    fail(`scene module must be between 1 and ${512 * 1024} bytes`, 'unsupported-module-size');
  }
  const sourceText = bytes.toString('utf8');
  if (sourceText.includes('\0')) fail('scene module contains NUL bytes', 'invalid-module-source');

  try {
    assertProjectSceneModuleSource(sourceText, declared.path, declared.id, {
      id: declared.id,
      moduleType: declared.moduleType,
      contractVersion: declared.contractVersion,
      styleIds: declared.styleIds,
    });
  } catch (error) {
    fail(`scene module failed the static source policy: ${error.message}`, 'module-source-policy');
  }

  const nextSha = sha(moduleAbsolute);
  if (nextSha === declared.sha256) {
    console.log(JSON.stringify({
      status: 'unchanged',
      projectId,
      moduleId,
      modulePath: declared.path,
      sha256: nextSha,
    }, null, 2));
    process.exit(0);
  }

  const next = {
    ...project,
    sceneModules: project.sceneModules.map((entry, position) =>
      position === moduleIndex ? {...entry, sha256: nextSha} : entry,
    ),
  };
  let validated;
  try {
    validated = validateProjectConfig(next, {allowEmptyTimeline: true});
  } catch (error) {
    fail(`re-approved module is not valid: ${error.message}`, 'invalid-project');
  }

  assertSafePath(boundary, projectFile, {expect: 'file', subtree: 'project'});
  writeJson(projectFile, validated);

  const reportsDir = ensureSafeDirectory(boundary, path.join(projectDir, 'reports'), 'project');
  writeJson(path.join(reportsDir, `module-reapproval-${moduleId}.json`), {
    schemaVersion: 1,
    projectId,
    moduleId,
    modulePath: declared.path,
    previousSha256: declared.sha256,
    sha256: nextSha,
    verification: {
      sourcePolicy: 'passed',
      exportBody: 'passed',
      bundleBind: 'not-run',
    },
    note: 'A hash update records that the reviewed bytes changed; it is not an artistic approval.',
  });

  console.log(JSON.stringify({
    status: 'module-reapproved',
    projectId,
    moduleId,
    modulePath: declared.path,
    previousSha256: declared.sha256,
    sha256: nextSha,
    note: 'No plan, storyboard or approval was rewritten. Render to verify the new bytes.',
  }, null, 2));
  process.exit(0);
}

// ---------------------------------------------------------------------------
// import-audio
// ---------------------------------------------------------------------------

if (command === 'import-audio') {
  if (!existsSync(projectFile)) fail(`project ${projectId} does not exist in ${workspaceAbsolute}`, 'unknown-project');
  const boundary = createWriteBoundary({projectDir, engineRoot: repoRoot});
  const rawProject = readJson(projectFile);
  validateProjectConfig(rawProject, {allowEmptyTimeline: true});
  const project = rawProject;
  const previousAudio = project.audio;
  const previousSha256 = previousAudio?.sha256 ?? null;
  const durationPolicy = previousAudio?.durationPolicy ?? 'round';

  const {metadata: fileMetadata, file: metadataFile} = readMetadata();
  const metadata = mergeProjectMetadata(
    {source: arg('source'), rights: arg('rights')},
    fileMetadata,
    metadataFile,
  );
  const previousFrames = project.output.durationInFrames;
  let nextFrames = previousFrames;
  let timingChanged = false;
  let prevalidatedCandidate = null;
  const buildCandidate = (probedAudio) => {
    nextFrames = durationFramesFromSeconds(probedAudio.decodedDurationSeconds, project.output.fps, durationPolicy);
    timingChanged = previousFrames !== undefined && previousFrames !== nextFrames;
    const candidate = {
      ...project,
      audio: {
        path: probedAudio.path,
        sha256: probedAudio.sha256,
        durationSeconds: probedAudio.decodedDurationSeconds,
        durationPolicy,
        format: probedAudio.format,
        assetId: 'AUDIO-MASTER',
        mixSampleRate: probedAudio.sampleRate,
      },
      output: {
        ...project.output,
        ...(project.output.durationInFrames === undefined ? {} : {durationInFrames: nextFrames}),
      },
      assets: [
        ...(project.assets ?? []).filter((entry) => entry.id !== 'AUDIO-MASTER'),
        {
          id: 'AUDIO-MASTER',
          kind: 'audio-reference',
          path: probedAudio.path,
          sha256: probedAudio.sha256,
          source: probedAudio.sourceDeclaration,
          rights: probedAudio.rightsDeclaration,
          approval: 'approved',
        },
      ],
    };
    if (timingChanged && (project.chapters ?? []).length > 0) {
      fail(
        `Replacing master audio changed the frame count from ${previousFrames} to ${nextFrames}, ` +
          'which conflicts with authored chapters in project.json; update chapters explicitly instead of overwriting project timing.',
        'timeline-timing-conflict',
      );
    }
    validateProjectConfig(candidate, {allowEmptyTimeline: true});
    return candidate;
  };

  const audio = importAudio({
    boundary,
    targetDir: projectDir,
    sourcePath: arg('audio'),
    sourceDeclaration: metadata.source ?? '',
    rightsDeclaration: metadata.rights ?? '',
    replace: hasFlag('replace'),
    existingAudio: previousAudio,
    onProbed: (probedAudio) => {
      prevalidatedCandidate = buildCandidate(probedAudio);
    },
  });

  if (audio.status === 'unchanged') {
    console.log(JSON.stringify({
      status: 'unchanged',
      projectId,
      note: 'The identical approved source is already imported; no duplicate was created and no timing was rewritten.',
      audio,
    }, null, 2));
    process.exit(0);
  }

  const updatedProject = prevalidatedCandidate ?? buildCandidate(audio);

  assertSafePath(boundary, projectFile, {expect: 'file', subtree: 'project'});
  writeJson(projectFile, updatedProject);
  const importRecordFile = assertSafePath(
    boundary,
    path.join(projectDir, 'source', 'audio', 'import-record.json'),
    {expect: 'file', subtree: 'project'},
  );
  writeJson(importRecordFile, {
    schemaVersion: 1,
    projectId,
    previousSha256,
    ...audio,
    verification: 'A user-declared rights assertion is an operational record, not independent verification of copyright ownership.',
  });

  console.log(JSON.stringify({
    status: 'imported',
    projectId,
    audio,
    previousFrames,
    nextFrames,
    timingChanged,
    note: timingChanged
      ? 'The decoded duration changed the frame count. Existing annotations, plans and storyboards are now stale and must be re-approved; nothing was rewritten automatically.'
      : 'The frame count is unchanged. Existing approvals remain valid if their fingerprints still match.',
  }, null, 2));
  process.exit(0);
}
