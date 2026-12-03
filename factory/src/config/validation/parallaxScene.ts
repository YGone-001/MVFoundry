import {assertApprovedAssetKind} from './assets';
import {color, validateVideoSource} from './mediaCore';
import {CAMERA_AMPLITUDE_LIMIT, PARALLAX_BG_PARALLAX_MAX, PARALLAX_BG_SCALE_MAX, PARALLAX_BG_SCALE_MIN, PARALLAX_BLUR_MAX, PARALLAX_DEPTH_SPAN_MIN, PARALLAX_LIGHT_AMPLITUDE_MAX, PARALLAX_LIGHT_FREQUENCY_MAX, PARALLAX_LIGHT_PHASE_MAX, PARALLAX_LIGHT_PHASE_MIN, PARALLAX_WIND_X_LIMIT, ROLE_ORDER} from '../../scenes/parallaxMath';
import type {AtmosphereConfig, CameraMoveConfig, ComicImpactFrame, ComicPanelWipe, ComicTreatmentConfig, GradeConfig, LightVariationConfig, LightSweepConfig, ParallaxBackgroundConfig, ParallaxLayerRole, ProjectAsset, ShotParallaxMedia} from '../types';
import {MEDIA_FITS, array, assertKeys, fail, integer, number, numberInRange, oneOf, optionalNumber, optionalNumberInRange, record, text} from './primitives';
import {validateParallaxLayer, validateParallaxCharacters} from './parallaxLayers';


export const validateParallaxBackground = (
  value: unknown,
  field: string,
  assetById: ReadonlyMap<string, ProjectAsset>,
  fps: number,
): ParallaxBackgroundConfig => {
  const background = record(value, field);
  const kind = oneOf(background.kind, ['image', 'video'] as const, `${field}.kind`);
  if (kind === 'image') {
    assertKeys(
      background,
      ['kind', 'assetId', 'opacity', 'fit', 'positionX', 'positionY', 'scale', 'parallax', 'blur'],
      field,
    );
    const assetId = text(background.assetId, `${field}.assetId`);
    assertApprovedAssetKind(assetById, assetId, 'image', `${field}.assetId`);
    const parallax = numberInRange(background.parallax, `${field}.parallax`, 0, PARALLAX_BG_PARALLAX_MAX);
    return {
      kind: 'image',
      assetId,
      opacity: optionalNumberInRange(background.opacity, `${field}.opacity`, 1, 0, 1),
      fit: oneOf(background.fit === undefined ? 'cover' : background.fit, MEDIA_FITS, `${field}.fit`),
      positionX: optionalNumber(background.positionX, `${field}.positionX`, 0),
      positionY: optionalNumber(background.positionY, `${field}.positionY`, 0),
      scale: optionalNumberInRange(
        background.scale,
        `${field}.scale`,
        1,
        PARALLAX_BG_SCALE_MIN,
        PARALLAX_BG_SCALE_MAX,
      ),
      parallax,
      blur: optionalNumberInRange(background.blur, `${field}.blur`, 0, 0, PARALLAX_BLUR_MAX),
    };
  }
  const video = validateVideoSource(background, field, assetById, fps, [
    'kind',
    'opacity',
    'parallax',
    'blur',
  ]);
  return {
    ...video,
    kind: 'video',
    opacity: optionalNumberInRange(background.opacity, `${field}.opacity`, 1, 0, 1),
    parallax: numberInRange(background.parallax, `${field}.parallax`, 0, PARALLAX_BG_PARALLAX_MAX),
    blur: optionalNumberInRange(background.blur, `${field}.blur`, 0, 0, PARALLAX_BLUR_MAX),
  };
};

export const validateCameraMove = (value: unknown, field: string): CameraMoveConfig => {
  const camera = record(value, field);
  assertKeys(
    camera,
    ['kind', 'fromX', 'fromY', 'fromZoom', 'toX', 'toY', 'toZoom', 'easing'],
    field,
  );
  const kind = oneOf(
    camera.kind,
    ['pan', 'push-in', 'pull-back', 'hold'] as const,
    `${field}.kind`,
  );
  const limit = CAMERA_AMPLITUDE_LIMIT;
  const fromX = numberInRange(camera.fromX, `${field}.fromX`, -limit, limit);
  const fromY = numberInRange(camera.fromY, `${field}.fromY`, -limit, limit);
  const toX = numberInRange(camera.toX, `${field}.toX`, -limit, limit);
  const toY = numberInRange(camera.toY, `${field}.toY`, -limit, limit);
  const fromZoom = numberInRange(camera.fromZoom, `${field}.fromZoom`, 1, 2.5);
  const toZoom = numberInRange(camera.toZoom, `${field}.toZoom`, 1, 2.5);
  const easing = oneOf(
    camera.easing === undefined ? 'easeInOut' : camera.easing,
    ['linear', 'easeInOut'] as const,
    `${field}.easing`,
  );
  const travel = Math.abs(toX - fromX) + Math.abs(toY - fromY);
  const zoomDelta = toZoom - fromZoom;
  if (kind === 'pan') {
    if (Math.abs(zoomDelta) > 1e-9) fail(`${field}.kind pan requires a constant zoom`);
    if (travel < 1e-6) fail(`${field}.kind pan requires a non-zero horizontal or vertical pan`);
  } else if (kind === 'push-in') {
    if (!(zoomDelta > 1e-6)) fail(`${field}.kind push-in requires toZoom > fromZoom`);
  } else if (kind === 'pull-back') {
    if (!(zoomDelta < -1e-6)) fail(`${field}.kind pull-back requires toZoom < fromZoom`);
  } else if (travel > 1e-6 || Math.abs(zoomDelta) > 1e-6) {
    fail(`${field}.kind hold requires an unmoving camera`);
  }
  return {kind, fromX, fromY, fromZoom, toX, toY, toZoom, easing};
};

export const validateAtmosphere = (value: unknown, field: string): AtmosphereConfig => {
  const atmosphere = record(value, field);
  assertKeys(atmosphere, ['kind', 'intensity', 'windX'], field);
  return {
    kind: oneOf(
      atmosphere.kind === undefined ? 'none' : atmosphere.kind,
      ['rain', 'mist', 'rain-mist', 'none'] as const,
      `${field}.kind`,
    ),
    intensity: optionalNumberInRange(atmosphere.intensity, `${field}.intensity`, 0, 0, 1),
    windX: optionalNumberInRange(
      atmosphere.windX,
      `${field}.windX`,
      0,
      -PARALLAX_WIND_X_LIMIT,
      PARALLAX_WIND_X_LIMIT,
    ),
  };
};

export const validateLightSweep = (value: unknown, field: string): LightSweepConfig => {
  const sweep = record(value, field);
  assertKeys(sweep, ['intensity', 'fromX', 'toX', 'width', 'color'], field);
  const fromX = numberInRange(sweep.fromX, `${field}.fromX`, -1, 2);
  const toX = numberInRange(sweep.toX, `${field}.toX`, -1, 2);
  if (Math.abs(toX - fromX) < 1e-6) fail(`${field} must travel between fromX and toX`);
  return {
    intensity: numberInRange(sweep.intensity, `${field}.intensity`, 0, 1),
    fromX,
    toX,
    width: numberInRange(sweep.width, `${field}.width`, 0.02, 1),
    ...(sweep.color === undefined ? {} : {color: color(sweep.color, `${field}.color`)}),
  };
};

export const validateLightVariation = (value: unknown, field: string): LightVariationConfig => {
  const light = record(value, field);
  assertKeys(light, ['amplitude', 'frequency', 'phase', 'sweep'], field);
  return {
    amplitude: optionalNumberInRange(
      light.amplitude,
      `${field}.amplitude`,
      0,
      0,
      PARALLAX_LIGHT_AMPLITUDE_MAX,
    ),
    frequency: optionalNumberInRange(
      light.frequency,
      `${field}.frequency`,
      0,
      0,
      PARALLAX_LIGHT_FREQUENCY_MAX,
    ),
    phase: optionalNumberInRange(
      light.phase,
      `${field}.phase`,
      0,
      PARALLAX_LIGHT_PHASE_MIN,
      PARALLAX_LIGHT_PHASE_MAX,
    ),
    ...(light.sweep === undefined
      ? {}
      : {sweep: validateLightSweep(light.sweep, `${field}.sweep`)}),
  };
};

export const validateGrade = (value: unknown, field: string): Partial<GradeConfig> | undefined => {
  if (value === undefined) return undefined;
  const grade = record(value, field);
  assertKeys(
    grade,
    ['saturation', 'contrast', 'brightness', 'tint', 'tintOpacity', 'vignette', 'grain'],
    field,
  );
  const result: Partial<GradeConfig> = {};
  if (grade.saturation !== undefined) {
    result.saturation = numberInRange(grade.saturation, `${field}.saturation`, 0.2, 2.5);
  }
  if (grade.contrast !== undefined) {
    result.contrast = numberInRange(grade.contrast, `${field}.contrast`, 0.2, 2.5);
  }
  if (grade.brightness !== undefined) {
    result.brightness = numberInRange(grade.brightness, `${field}.brightness`, 0.4, 2.2);
  }
  if (grade.tint !== undefined) result.tint = color(grade.tint, `${field}.tint`);
  if (grade.tintOpacity !== undefined) {
    result.tintOpacity = numberInRange(grade.tintOpacity, `${field}.tintOpacity`, 0, 0.5);
  }
  if (grade.vignette !== undefined) {
    result.vignette = numberInRange(grade.vignette, `${field}.vignette`, 0, 1);
  }
  if (grade.grain !== undefined) {
    result.grain = numberInRange(grade.grain, `${field}.grain`, 0, 0.4);
  }
  return result;
};

export const validateComicTreatment = (
  value: unknown,
  field: string,
  shotLength: number,
  fps: number,
): Partial<ComicTreatmentConfig> => {
  const comic = record(value, field);
  assertKeys(
    comic,
    ['motionStepFps', 'halftone', 'speedLines', 'panel', 'impacts', 'wipes'],
    field,
  );
  const result: Partial<ComicTreatmentConfig> = {};
  if (comic.motionStepFps !== undefined) {
    const step = integer(comic.motionStepFps, `${field}.motionStepFps`, 1);
    if (step > fps) fail(`${field}.motionStepFps must not exceed the output fps ${fps}`);
    result.motionStepFps = step;
  }
  if (comic.halftone !== undefined) {
    result.halftone = numberInRange(comic.halftone, `${field}.halftone`, 0, 1);
  }
  if (comic.speedLines !== undefined) {
    result.speedLines = numberInRange(comic.speedLines, `${field}.speedLines`, 0, 1);
  }
  if (comic.panel !== undefined) {
    const panel = record(comic.panel, `${field}.panel`);
    assertKeys(panel, ['gutter', 'color', 'inset'], `${field}.panel`);
    const gutter = numberInRange(panel.gutter, `${field}.panel.gutter`, 0, 160);
    const inset = optionalNumberInRange(panel.inset, `${field}.panel.inset`, 0, 0, 0.2);
    result.panel = {
      gutter,
      inset,
      color: panel.color === undefined ? '#0a0a12' : color(panel.color, `${field}.panel.color`),
    };
  }
  if (comic.impacts !== undefined) {
    const raw = array(comic.impacts, `${field}.impacts`);
    if (raw.length > 8) fail(`${field}.impacts may contain at most 8 entries`);
    const impacts: ComicImpactFrame[] = [];
    let previous = -1;
    for (const [index, entry] of raw.entries()) {
      const impactField = `${field}.impacts[${index}]`;
      const impact = record(entry, impactField);
      assertKeys(impact, ['frame', 'intensity', 'color'], impactField);
      const frame = integer(impact.frame, `${impactField}.frame`, 0);
      if (frame >= shotLength) {
        fail(`${impactField}.frame must be inside the shot-local duration ${shotLength}`);
      }
      if (frame <= previous) fail(`${field}.impacts must have strictly increasing frames`);
      previous = frame;
      impacts.push({
        frame,
        intensity: numberInRange(impact.intensity, `${impactField}.intensity`, 0.05, 1),
        ...(impact.color === undefined
          ? {}
          : {color: color(impact.color, `${impactField}.color`)}),
      });
    }
    result.impacts = impacts;
  }
  if (comic.wipes !== undefined) {
    const raw = array(comic.wipes, `${field}.wipes`);
    if (raw.length > 8) fail(`${field}.wipes may contain at most 8 entries`);
    const wipes: ComicPanelWipe[] = [];
    let previous = -1;
    for (const [index, entry] of raw.entries()) {
      const wipeField = `${field}.wipes[${index}]`;
      const wipe = record(entry, wipeField);
      assertKeys(wipe, ['frame', 'direction', 'color', 'holdFrames'], wipeField);
      const frame = integer(wipe.frame, `${wipeField}.frame`, 0);
      if (frame >= shotLength) {
        fail(`${wipeField}.frame must be inside the shot-local duration ${shotLength}`);
      }
      if (frame <= previous) fail(`${field}.wipes must have strictly increasing frames`);
      previous = frame;
      wipes.push({
        frame,
        direction: oneOf(
          wipe.direction,
          ['left', 'right', 'up', 'down'] as const,
          `${wipeField}.direction`,
        ),
        holdFrames: optionalNumberInRange(wipe.holdFrames, `${wipeField}.holdFrames`, 2, 1, 12),
        ...(wipe.color === undefined ? {} : {color: color(wipe.color, `${wipeField}.color`)}),
      });
    }
    result.wipes = wipes;
  }
  return result;
};

export const validateParallaxMedia = (
  value: unknown,
  field: string,
  assetById: ReadonlyMap<string, ProjectAsset>,
  shotLength: number,
  fps: number,
): ShotParallaxMedia => {
  const media = record(value, field);
  assertKeys(
    media,
    ['kind', 'background', 'layers', 'characters', 'camera', 'atmosphere', 'light', 'grade', 'comic'],
    field,
  );
  const background = validateParallaxBackground(
    media.background,
    `${field}.background`,
    assetById,
    fps,
  );
  const rawLayers = array(media.layers, `${field}.layers`);
  if (rawLayers.length === 0) fail(`${field}.layers must contain at least one layer`);
  if (rawLayers.length > 16) fail(`${field}.layers must contain at most 16 layers`);
  const layers = rawLayers.map((layer, index) =>
    validateParallaxLayer(layer, `${field}.layers[${index}]`, assetById, shotLength),
  );
  const characters = validateParallaxCharacters(
    media.characters,
    `${field}.characters`,
    assetById,
    shotLength,
  );
  const orders = new Set<number>();
  for (const layer of layers) {
    if (orders.has(layer.order)) fail(`${field}.layers contains duplicate order ${layer.order}`);
    orders.add(layer.order);
  }
  for (const character of characters) {
    if (orders.has(character.order)) {
      fail(
        `${field} character ${character.characterId} reuses order ${character.order}; draw order must be unambiguous across layers and characters`,
      );
    }
    orders.add(character.order);
  }
  for (const role of ['midground', 'foreground'] as const) {
    if (!layers.some((layer) => layer.role === role)) {
      fail(`${field}.layers requires at least one ${role} layer for a valid two-and-a-half-D shot`);
    }
  }
  let previousRank = -1;
  const drawOrder: Array<{order: number; role: ParallaxLayerRole}> = [
    ...layers.map((layer) => ({order: layer.order, role: layer.role})),
    ...characters.map((character) => ({order: character.order, role: character.role})),
  ].sort((left, right) => left.order - right.order);
  for (const entry of drawOrder) {
    const rank = ROLE_ORDER[entry.role];
    if (rank < previousRank) {
      fail(
        `${field} draw order is wrong: ${entry.role} appears after a nearer depth tier; background, midground, subject, foreground must increase with order`,
      );
    }
    previousRank = rank;
  }
  const depths = [
    background.parallax,
    ...layers.map((layer) => layer.parallax),
    ...characters.map((character) => character.parallax),
  ];
  if (Math.max(...depths) - Math.min(...depths) < PARALLAX_DEPTH_SPAN_MIN) {
    fail(
      `${field} depth span must be at least ${PARALLAX_DEPTH_SPAN_MIN} between the nearest and farthest layer so parallax is measurable`,
    );
  }
  const camera = validateCameraMove(media.camera, `${field}.camera`);
  const atmosphere = validateAtmosphere(media.atmosphere, `${field}.atmosphere`);
  const light = validateLightVariation(media.light, `${field}.light`);
  const grade = validateGrade(media.grade, `${field}.grade`);
  const comic =
    media.comic === undefined
      ? undefined
      : validateComicTreatment(media.comic, `${field}.comic`, shotLength, fps);
  return {
    kind: 'parallax-2p5d',
    background,
    layers,
    ...(characters.length === 0 ? {} : {characters}),
    camera,
    atmosphere,
    light,
    ...(grade === undefined ? {} : {grade}),
    ...(comic === undefined ? {} : {comic}),
  };
};
