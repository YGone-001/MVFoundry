import {validateAsset} from './assets';
import {validateCue, validateChapter} from './timeline';
import {assertMediaRendererStyle} from './media';
import {assertTypographyForProject} from './typography';
import {validateAudioAutomation, validateAudioTracks} from './audio';
import {durationFramesFromSeconds, DURATION_POLICIES} from '../duration';
import {parseSceneModules} from '../sceneModules';
import {PROJECT_SCENE_RENDERER_PREFIX} from '../../scenes/external/constants';
import {getStyleMediaRoute, getStyleProfile, STYLE_IDS, type MediaRendererKind} from '../../style/catalog';
import {isRegisteredTheme, THEME_IDS} from '../../style/themes';
import type {AudioConfig, ProjectConfig, ShotMediaConfig, VisualConfig} from '../types';
import {AUDIO_FORMATS, MEDIA_RENDERERS, NARRATIVE_MODES, PROJECT_ID_PATTERN, SHA256_PATTERN, array, assertKeys, boolean, fail, integer, number, oneOf, optionalText, record, relativePath, text, uniqueIds} from './primitives';


export type ValidateOptions = {
  rendererKinds?: ReadonlySet<string>;
  /**
   * Preproduction-stage loading only. A freshly initialized project has no
   * render timeline yet, so an empty `chapters` array is accepted there. The
   * render path never passes this flag, so a project without a real, complete
   * shot timeline can never be rendered.
   */
  allowEmptyTimeline?: boolean;
};

export const validateProjectConfig = (
  raw: unknown,
  options: ValidateOptions = {},
): ProjectConfig => {
  const config = record(raw, 'project');
  if (config.schemaVersion !== 1) fail('schemaVersion must be 1');
  const projectId = text(config.projectId, 'projectId');
  if (!PROJECT_ID_PATTERN.test(projectId)) {
    fail('projectId must be lowercase letters, digits and hyphens (3-64 chars)');
  }

  const song = record(config.song, 'song');
  const audio = record(config.audio, 'audio');
  const lyrics = record(config.lyrics, 'lyrics');
  const narrative = record(config.narrative, 'narrative');
  const visualRaw = record(config.visual, 'visual');
  const output = record(config.output, 'output');
  const permissions = record(config.permissions, 'permissions');
  const render = record(config.render, 'render');

  assertKeys(
    audio,
    [
      'path',
      'sha256',
      'durationSeconds',
      'durationPolicy',
      'format',
      'assetId',
      'mixSampleRate',
      'gainDb',
      'fadeInFrames',
      'fadeOutFrames',
      'gainAutomation',
    ],
    'audio',
  );
  const audioConfig: AudioConfig = {
    path: relativePath(audio.path, 'audio.path'),
    sha256: text(audio.sha256, 'audio.sha256'),
    durationSeconds: number(audio.durationSeconds, 'audio.durationSeconds'),
    durationPolicy: oneOf(audio.durationPolicy, DURATION_POLICIES, 'audio.durationPolicy'),
    format: oneOf(audio.format, AUDIO_FORMATS, 'audio.format'),
    assetId: optionalText(audio.assetId, 'audio.assetId'),
    mixSampleRate: (audio.mixSampleRate === undefined
      ? 48000
      : audio.mixSampleRate === 44100 || audio.mixSampleRate === 48000
        ? audio.mixSampleRate
        : fail('audio.mixSampleRate must be 44100 or 48000')),
    gainDb: audio.gainDb === undefined ? 0 : number(audio.gainDb, 'audio.gainDb'),
    fadeInFrames:
      audio.fadeInFrames === undefined ? 0 : integer(audio.fadeInFrames, 'audio.fadeInFrames', 0),
    fadeOutFrames:
      audio.fadeOutFrames === undefined ? 0 : integer(audio.fadeOutFrames, 'audio.fadeOutFrames', 0),
    gainAutomation: [],
  };
  if (audioConfig.durationSeconds <= 0) fail('audio.durationSeconds must be positive');
  if (!SHA256_PATTERN.test(audioConfig.sha256)) fail('audio.sha256 must be lowercase hex');
  if (audioConfig.gainDb < -60 || audioConfig.gainDb > 12) fail('audio.gainDb must be in [-60, 12]');

  const width = integer(output.width, 'output.width', 1);
  const height = integer(output.height, 'output.height', 1);
  const fps = integer(output.fps, 'output.fps', 1);
  if (fps > 120) fail('output.fps must be <= 120');
  const derivedDuration = durationFramesFromSeconds(
    audioConfig.durationSeconds,
    fps,
    audioConfig.durationPolicy,
  );
  if (output.durationInFrames !== undefined) {
    const declared = integer(output.durationInFrames, 'output.durationInFrames', 1);
    if (declared !== derivedDuration) {
      fail(
        `output.durationInFrames ${declared} does not match the audio-derived duration ${derivedDuration}`,
      );
    }
  }
  if (audioConfig.fadeInFrames + audioConfig.fadeOutFrames > derivedDuration) {
    fail('audio master fades exceed the project duration');
  }
  audioConfig.gainAutomation = validateAudioAutomation(
    audio.gainAutomation,
    'audio.gainAutomation',
    derivedDuration,
  );

  const sceneModules = parseSceneModules(config.sceneModules);
  const moduleRendererKinds = new Set(
    sceneModules.map((module) => `${PROJECT_SCENE_RENDERER_PREFIX}${module.id}`),
  );
  const protectedRendererKinds = options.rendererKinds;
  if (protectedRendererKinds) {
    for (const module of sceneModules) {
      const kind = `${PROJECT_SCENE_RENDERER_PREFIX}${module.id}`;
      if (protectedRendererKinds.has(kind)) {
        fail(`sceneModules[${module.id}] renderer kind collides with a protected engine renderer`);
      }
    }
  }

  const rawAssets = config.assets === undefined ? [] : array(config.assets, 'assets');
  const assets = rawAssets.map(validateAsset);
  uniqueIds(assets, 'assets');
  const assetById = new Map(assets.map((asset) => [asset.id, asset]));
  if (audioConfig.assetId) {
    const masterAsset = assetById.get(audioConfig.assetId);
    if (!masterAsset) fail(`audio.assetId references unknown asset ${audioConfig.assetId}`);
    if (masterAsset.approval !== 'approved') {
      fail(`audio.assetId references asset ${audioConfig.assetId} with approval ${masterAsset.approval}`);
    }
    if (masterAsset.kind !== 'audio-reference') {
      fail(`audio.assetId must reference an audio-reference asset`);
    }
    const normalized = (value: string): string => value.replace(/\\/g, '/');
    if (
      normalized(masterAsset.path) !== normalized(audioConfig.path) ||
      masterAsset.sha256 !== audioConfig.sha256
    ) {
      fail('audio.assetId path and hash must match the master audio declaration');
    }
  }

  const chaptersRaw = array(config.chapters, 'chapters');
  if (chaptersRaw.length === 0 && !options.allowEmptyTimeline) {
    fail('chapters must not be empty');
  }
  // A preproduction-stage load may legally carry no timeline yet; every other
  // project rule (audio, duration, assets, permissions) still applies below.
  const timelineAllowedEmpty = chaptersRaw.length === 0;
  const chapters = chaptersRaw.map((chapter, index) =>
    validateChapter(chapter, index, assetById, fps),
  );
  uniqueIds(chapters, 'chapters');
  let cursor = 0;
  for (const [index, chapter] of chapters.entries()) {
    if (chapter.startFrame !== cursor) {
      fail(`chapters[${index}] must start at frame ${cursor}`);
    }
    cursor = chapter.endFrame;
  }
  if (!timelineAllowedEmpty && cursor !== derivedDuration) {
    fail(`chapters must end at the derived duration ${derivedDuration}, received ${cursor}`);
  }
  const allShots = chapters.flatMap((chapter) => chapter.shots);
  uniqueIds(allShots, 'shots');

  const cuesRaw = config.cues === undefined ? [] : array(config.cues, 'cues');
  const cues = cuesRaw.map((cue, index) => validateCue(cue, index, fps, derivedDuration));
  uniqueIds(cues, 'cues');
  for (let index = 1; index < cues.length; index++) {
    if (cues[index].frame < cues[index - 1].frame) fail('cues must be sorted by frame');
  }

  const audioTracks = validateAudioTracks(
    config.audioTracks,
    'audioTracks',
    assetById,
    fps,
    derivedDuration,
  );

  const rendererKinds = protectedRendererKinds;
  const isAllowedRenderer = (kind: string): boolean =>
    moduleRendererKinds.has(kind) || (rendererKinds !== undefined && rendererKinds.has(kind));
  const defaultRenderer = text(visualRaw.defaultRenderer, 'visual.defaultRenderer');
  const rawStyle = visualRaw.style;
  let style: VisualConfig['style'];
  if (rawStyle !== undefined) {
    const styleRecord = record(rawStyle, 'visual.style');
    const styleKeys = new Set(['id', 'theme', 'note']);
    for (const key of Object.keys(styleRecord)) {
      if (!styleKeys.has(key)) fail(`visual.style contains unsupported key ${key}`);
    }
    const styleId = text(styleRecord.id, 'visual.style.id');
    const profile = getStyleProfile(styleId);
    if (!profile) {
      fail(`visual.style ${styleId} is not a registered style; registered: ${STYLE_IDS.join(', ')}`);
    }
    if (!profile.implementedBackends.includes('canvas2d')) {
      fail(
        `visual.style ${styleId} is not implemented by any available backend in this phase; implemented: ${profile.implementedBackends.join(', ')}`,
      );
    }
    const themeId =
      styleRecord.theme === undefined ? undefined : text(styleRecord.theme, 'visual.style.theme');
    if (themeId !== undefined && !isRegisteredTheme(themeId)) {
      fail(`visual.style.theme ${themeId} is not a registered theme; registered: ${THEME_IDS.join(', ')}`);
    }
    const note = styleRecord.note === undefined ? undefined : text(styleRecord.note, 'visual.style.note');
    style = {id: styleId};
    if (themeId !== undefined) style.theme = themeId;
    if (note !== undefined) style.note = note;
  }
  const visual: VisualConfig = {
    styleProfile: text(visualRaw.styleProfile, 'visual.styleProfile'),
    defaultRenderer,
    style,
  };
  if (
    defaultRenderer.startsWith(PROJECT_SCENE_RENDERER_PREFIX) &&
    !moduleRendererKinds.has(defaultRenderer)
  ) {
    fail(`visual.defaultRenderer references an undeclared scene module: ${defaultRenderer}`);
  }
  if (!isAllowedRenderer(defaultRenderer) && rendererKinds !== undefined) {
    fail(`visual.defaultRenderer is not registered: ${defaultRenderer}`);
  }
  if (style !== undefined) {
    const styleId = style.id;
    const profile = getStyleProfile(styleId);
    const modulesById = new Map(sceneModules.map((module) => [module.id, module]));
    const assertRendererStyle = (
      renderer: string,
      shotMedia: ShotMediaConfig | undefined,
      label: string,
      requireMedia: boolean,
    ): void => {
      if (renderer.startsWith(PROJECT_SCENE_RENDERER_PREFIX)) {
        const moduleId = renderer.slice(PROJECT_SCENE_RENDERER_PREFIX.length);
        const module = modulesById.get(moduleId);
        if (!module) fail(`${label} references undeclared scene module ${moduleId}`);
        if (!module.styleIds || !module.styleIds.includes(styleId)) {
          fail(
            `${label} uses scene module ${moduleId}, which does not declare visual style ${styleId}; declared: ${(module.styleIds ?? []).join(', ') || 'none'}`,
          );
        }
        return;
      }
      if (MEDIA_RENDERERS.has(renderer)) {
        if (!requireMedia && !shotMedia) {
          if (!profile || !getStyleMediaRoute(profile, renderer as MediaRendererKind)) {
            fail(
              `${label} uses renderer ${renderer}, which style ${styleId} does not declare; declared media routes: ${(profile?.mediaRoutes ?? []).map((entry) => entry.renderer).join(', ') || 'none'}`,
            );
          }
          return;
        }
        assertMediaRendererStyle(
          renderer as MediaRendererKind,
          shotMedia,
          profile,
          label,
        );
        return;
      }
      fail(
        `${label} uses renderer ${renderer}, which does not declare visual style ${styleId}; style-driven projects require a project scene module with styleIds or a style-declared media renderer`,
      );
    };
    assertRendererStyle(defaultRenderer, undefined, 'visual.defaultRenderer', false);
    for (const [index, shot] of allShots.entries()) {
      assertRendererStyle(shot.renderer, shot.media, `shots[${index}]`, true);
    }
  }
  const typographyStyleId = style?.id;
  const typographyProfile = style ? getStyleProfile(style.id) : undefined;
  const typographyPalette: Record<string, string> = {};
  if (typographyProfile) {
    for (const entry of typographyProfile.palette) typographyPalette[entry.role] = entry.value;
  }
  for (const [index, shot] of allShots.entries()) {
    assertTypographyForProject({
      shot,
      label: `shots[${index}]`,
      styleId: typographyStyleId,
      paletteRoles: typographyPalette,
      outputHeight: height,
    });
  }
  for (const [index, shot] of allShots.entries()) {
    if (
      shot.renderer.startsWith(PROJECT_SCENE_RENDERER_PREFIX) &&
      !moduleRendererKinds.has(shot.renderer)
    ) {
      fail(`shots[${index}].renderer references an undeclared scene module: ${shot.renderer}`);
    }
    if (!isAllowedRenderer(shot.renderer) && rendererKinds !== undefined) {
      fail(`shots[${index}].renderer is not registered: ${shot.renderer}`);
    }
  }
  const needsPixel =
    defaultRenderer === 'pixel-canvas' ||
    allShots.some((shot) => shot.renderer === 'pixel-canvas') ||
    sceneModules.some(
      (module) => module.canvas.mode === 'project-pixel' || module.samplingFps === 'project-pixel',
    );
  if (needsPixel) {
    const pixel = record(visualRaw.pixel, 'visual.pixel');
    const internalWidth = integer(pixel.internalWidth, 'visual.pixel.internalWidth', 1);
    const internalHeight = integer(pixel.internalHeight, 'visual.pixel.internalHeight', 1);
    const samplingFps = integer(pixel.samplingFps, 'visual.pixel.samplingFps', 1);
    if (Math.abs(internalWidth / internalHeight - width / height) > 1e-6) {
      fail(
        `visual.pixel internal aspect ${internalWidth}x${internalHeight} does not match output ${width}x${height}`,
      );
    }
    visual.pixel = {internalWidth, internalHeight, samplingFps};
  } else if (visualRaw.pixel !== undefined) {
    const pixel = record(visualRaw.pixel, 'visual.pixel');
    visual.pixel = {
      internalWidth: integer(pixel.internalWidth, 'visual.pixel.internalWidth', 1),
      internalHeight: integer(pixel.internalHeight, 'visual.pixel.internalHeight', 1),
      samplingFps: integer(pixel.samplingFps, 'visual.pixel.samplingFps', 1),
    };
  }

  const permissionsConfig = {
    externalGeneration: boolean(permissions.externalGeneration, 'permissions.externalGeneration'),
    localOnly: boolean(permissions.localOnly, 'permissions.localOnly'),
    allowNetwork: boolean(permissions.allowNetwork, 'permissions.allowNetwork'),
  };
  if (permissionsConfig.externalGeneration) {
    fail('P0 forbids externalGeneration; no provider activity is authorized');
  }
  if (!permissionsConfig.localOnly) fail('P0 requires permissions.localOnly = true');
  if (permissionsConfig.allowNetwork) fail('P0 requires permissions.allowNetwork = false');

  const renderConfig = {
    codec: oneOf(render.codec, ['h264'] as const, 'render.codec'),
    pixelFormat: oneOf(render.pixelFormat, ['yuv420p'] as const, 'render.pixelFormat'),
    colorSpace: oneOf(render.colorSpace, ['bt709'] as const, 'render.colorSpace'),
    imageFormat: oneOf(render.imageFormat, ['png', 'jpeg'] as const, 'render.imageFormat'),
  };

  return {
    schemaVersion: 1,
    projectId,
    song: {
      title: text(song.title, 'song.title'),
      artist: text(song.artist, 'song.artist'),
    },
    audio: audioConfig,
    lyrics: {
      language: text(lyrics.language, 'lyrics.language'),
      path: lyrics.path === null ? null : relativePath(lyrics.path, 'lyrics.path'),
    },
    narrative: {
      mode: oneOf(narrative.mode, NARRATIVE_MODES, 'narrative.mode'),
    },
    visual,
    output: {
      width,
      height,
      fps,
      durationInFrames: derivedDuration,
      aspectRatio: optionalText(output.aspectRatio, 'output.aspectRatio'),
    },
    cues,
    chapters,
    sceneModules,
    audioTracks,
    assets,
    permissions: permissionsConfig,
    render: renderConfig,
  };
};
