import {validateParams, validateModuleParams} from './sceneParams';
import {validateMedia} from './media';
import {validateTypography} from './typography';
import {PROJECT_SCENE_RENDERER_PREFIX} from '../../scenes/external/constants';
import type {Chapter, Cue, ProjectAsset, Shot} from '../types';
import {CUE_SOURCES, MEDIA_RENDERERS, array, fail, integer, number, oneOf, record, text, uniqueIds} from './primitives';


export const validateShot = (
  value: unknown,
  field: string,
  assetById: ReadonlyMap<string, ProjectAsset>,
  fps: number,
): Shot => {
  const shot = record(value, field);
  const startFrame = integer(shot.startFrame, `${field}.startFrame`);
  const endFrame = integer(shot.endFrame, `${field}.endFrame`);
  if (endFrame <= startFrame) fail(`${field} must satisfy startFrame < endFrame`);
  const renderer = text(shot.renderer, `${field}.renderer`);
  const isMediaRenderer = MEDIA_RENDERERS.has(renderer);
  if (!isMediaRenderer && shot.media !== undefined) {
    fail(`${field}.media is only valid for the video and hybrid renderers`);
  }
  if (isMediaRenderer && shot.media === undefined) {
    fail(`${field}.media is required for the ${renderer} renderer`);
  }
  const params = validateParams(shot.params, `${field}.params`, renderer);
  if (isMediaRenderer && params.assetId) {
    fail(`${field}.params.assetId is not allowed for ${renderer}; use media.assetId`);
  }
  if (params.assetId) {
    const asset = assetById.get(params.assetId);
    if (!asset) fail(`${field}.params.assetId references unknown asset ${params.assetId}`);
    if (asset.approval !== 'approved') {
      fail(`${field}.params.assetId references asset ${params.assetId} with approval ${asset.approval}`);
    }
  }
  const media =
    shot.media === undefined
      ? undefined
      : validateMedia(
          shot.media,
          `${field}.media`,
          renderer,
          assetById,
          endFrame - startFrame,
          fps,
        );
  const moduleParams = validateModuleParams(shot.moduleParams, `${field}.moduleParams`);
  if (moduleParams !== undefined && !renderer.startsWith(PROJECT_SCENE_RENDERER_PREFIX)) {
    fail(`${field}.moduleParams is only valid for a declared project scene module renderer`);
  }
  return {
    id: text(shot.id, `${field}.id`),
    startFrame,
    endFrame,
    renderer,
    params,
    moduleParams,
    media,
    typography:
      shot.typography === undefined
        ? undefined
        : validateTypography(shot.typography, `${field}.typography`, assetById, endFrame - startFrame),
  };
};

export const validateChapter = (
  value: unknown,
  index: number,
  assetById: ReadonlyMap<string, ProjectAsset>,
  fps: number,
): Chapter => {
  const chapter = record(value, `chapters[${index}]`);
  const startFrame = integer(chapter.startFrame, `chapters[${index}].startFrame`);
  const endFrame = integer(chapter.endFrame, `chapters[${index}].endFrame`);
  if (endFrame <= startFrame) fail(`chapters[${index}] must satisfy startFrame < endFrame`);
  const rawShots = array(chapter.shots, `chapters[${index}].shots`);
  if (rawShots.length === 0) fail(`chapters[${index}] must contain at least one shot`);
  const shots = rawShots.map((shot, shotIndex) =>
    validateShot(shot, `chapters[${index}].shots[${shotIndex}]`, assetById, fps),
  );
  uniqueIds(shots, `chapters[${index}].shots`);

  let cursor = startFrame;
  for (const [shotIndex, shot] of shots.entries()) {
    if (shot.startFrame !== cursor) {
      fail(`chapters[${index}].shots[${shotIndex}] must start at ${cursor}`);
    }
    cursor = shot.endFrame;
  }
  if (cursor !== endFrame) {
    fail(`chapters[${index}] shots end at ${cursor}, expected ${endFrame}`);
  }

  return {
    id: text(chapter.id, `chapters[${index}].id`),
    title: text(chapter.title, `chapters[${index}].title`),
    startFrame,
    endFrame,
    shots,
  };
};

export const validateCue = (value: unknown, index: number, fps: number, durationInFrames: number): Cue => {
  const cue = record(value, `cues[${index}]`);
  const frame = integer(cue.frame, `cues[${index}].frame`);
  if (frame > durationInFrames) fail(`cues[${index}].frame exceeds the project duration`);
  const timeSeconds = number(cue.timeSeconds, `cues[${index}].timeSeconds`);
  if (timeSeconds < 0) fail(`cues[${index}].timeSeconds must be non-negative`);
  const expected = frame / fps;
  if (Math.abs(expected - timeSeconds) > 1 / (2 * fps) + 1e-9) {
    fail(`cues[${index}] frame/time disagree: ${frame}/${fps} != ${timeSeconds}`);
  }
  return {
    id: text(cue.id, `cues[${index}].id`),
    frame,
    timeSeconds,
    source: oneOf(cue.source, CUE_SOURCES, `cues[${index}].source`),
    label: text(cue.label, `cues[${index}].label`),
  };
};
