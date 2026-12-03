import {assertApprovedAssetKind} from './assets';
import {LAYER_MOTION_LIMIT, PARALLAX_BLUR_MAX, ROLE_PARALLAX_RANGES} from '../../scenes/parallaxMath';
import type {LayerMotionConfig, ParallaxCharacterConfig, ParallaxCharacterIdleConfig, ParallaxLayerConfig, ParallaxPoseKeyframe, ProjectAsset} from '../types';
import {MEDIA_FITS, PARALLAX_ROLES, array, assertKeys, fail, integer, number, numberInRange, oneOf, optionalNumber, optionalNumberInRange, record, text} from './primitives';


export const validateLayerMotion = (value: unknown, field: string): LayerMotionConfig => {
  const motion = record(value, field);
  assertKeys(
    motion,
    [
      'translateXFrom',
      'translateXTo',
      'translateYFrom',
      'translateYTo',
      'fromFrame',
      'toFrame',
      'easing',
    ],
    field,
  );
  const translateXFrom = numberInRange(
    motion.translateXFrom,
    `${field}.translateXFrom`,
    -LAYER_MOTION_LIMIT,
    LAYER_MOTION_LIMIT,
  );
  const translateXTo = numberInRange(
    motion.translateXTo,
    `${field}.translateXTo`,
    -LAYER_MOTION_LIMIT,
    LAYER_MOTION_LIMIT,
  );
  const translateYFrom = numberInRange(
    motion.translateYFrom,
    `${field}.translateYFrom`,
    -LAYER_MOTION_LIMIT,
    LAYER_MOTION_LIMIT,
  );
  const translateYTo = numberInRange(
    motion.translateYTo,
    `${field}.translateYTo`,
    -LAYER_MOTION_LIMIT,
    LAYER_MOTION_LIMIT,
  );
  const fromFrame =
    motion.fromFrame === undefined ? undefined : integer(motion.fromFrame, `${field}.fromFrame`, 0);
  const toFrame =
    motion.toFrame === undefined ? undefined : integer(motion.toFrame, `${field}.toFrame`, 0);
  if (fromFrame !== undefined && toFrame !== undefined && fromFrame >= toFrame) {
    fail(`${field} requires fromFrame < toFrame`);
  }
  if (
    Math.abs(translateXFrom - translateXTo) < 1e-9 &&
    Math.abs(translateYFrom - translateYTo) < 1e-9
  ) {
    fail(`${field} declares no movement; omit motion for a static layer`);
  }
  return {
    translateXFrom,
    translateXTo,
    translateYFrom,
    translateYTo,
    ...(fromFrame === undefined ? {} : {fromFrame}),
    ...(toFrame === undefined ? {} : {toFrame}),
    easing: oneOf(
      motion.easing === undefined ? 'easeInOut' : motion.easing,
      ['linear', 'easeInOut'] as const,
      `${field}.easing`,
    ),
  };
};

export const validateParallaxLayer = (
  value: unknown,
  field: string,
  assetById: ReadonlyMap<string, ProjectAsset>,
  shotLength: number,
): ParallaxLayerConfig => {
  const layer = record(value, field);
  assertKeys(
    layer,
    [
      'assetId',
      'role',
      'order',
      'parallax',
      'opacity',
      'fit',
      'positionX',
      'positionY',
      'scale',
      'visibleFromFrame',
      'visibleToFrame',
      'motion',
      'blur',
    ],
    field,
  );
  const assetId = text(layer.assetId, `${field}.assetId`);
  assertApprovedAssetKind(assetById, assetId, 'layer', `${field}.assetId`);
  const role = oneOf(layer.role, PARALLAX_ROLES, `${field}.role`);
  const range = ROLE_PARALLAX_RANGES[role];
  const parallax = numberInRange(layer.parallax, `${field}.parallax`, range.min, range.max);
  const order = integer(layer.order, `${field}.order`, 0);
  if (order > 31) fail(`${field}.order must be at most 31`);
  const opacity = optionalNumberInRange(layer.opacity, `${field}.opacity`, 1, 0, 1);
  const blur = optionalNumberInRange(layer.blur, `${field}.blur`, 0, 0, PARALLAX_BLUR_MAX);
  const fit = oneOf(layer.fit === undefined ? 'cover' : layer.fit, MEDIA_FITS, `${field}.fit`);
  const positionX = optionalNumber(layer.positionX, `${field}.positionX`, 0);
  const positionY = optionalNumber(layer.positionY, `${field}.positionY`, 0);
  const scale = optionalNumber(layer.scale, `${field}.scale`, 1);
  if (!(scale > 0) || scale > 20) fail(`${field}.scale must be greater than 0 and at most 20`);
  const visibleFromFrame = integer(layer.visibleFromFrame ?? 0, `${field}.visibleFromFrame`, 0);
  const visibleToFrame = integer(
    layer.visibleToFrame ?? shotLength,
    `${field}.visibleToFrame`,
    0,
  );
  if (visibleFromFrame >= visibleToFrame) fail(`${field} visibility range must be non-empty`);
  if (visibleToFrame > shotLength) {
    fail(`${field}.visibleToFrame exceeds the shot-local duration ${shotLength}`);
  }
  const motion =
    layer.motion === undefined ? undefined : validateLayerMotion(layer.motion, `${field}.motion`);
  return {
    assetId,
    role,
    order,
    parallax,
    opacity,
    fit,
    positionX,
    positionY,
    scale,
    visibleFromFrame,
    visibleToFrame,
    blur,
    ...(motion === undefined ? {} : {motion}),
  };
};

export const validateParallaxIdle = (
  value: unknown,
  field: string,
): ParallaxCharacterIdleConfig => {
  const idle = record(value, field);
  assertKeys(idle, ['amplitude', 'periodFrames'], field);
  return {
    amplitude: numberInRange(idle.amplitude, `${field}.amplitude`, 0, 0.06),
    periodFrames: numberInRange(idle.periodFrames, `${field}.periodFrames`, 8, 240),
  };
};

/**
 * A character pose sequence is the authored performance. It must tile the shot
 * exactly: no gap, no overlap and no substitute for an unapproved drawing.
 */
export const validateParallaxCharacters = (
  value: unknown,
  field: string,
  assetById: ReadonlyMap<string, ProjectAsset>,
  shotLength: number,
): ParallaxCharacterConfig[] => {
  const raw = value === undefined ? [] : array(value, field);
  if (raw.length === 0) return [];
  if (raw.length > 4) fail(`${field} must contain at most 4 characters`);
  const characters = raw.map((entry, index) => {
    const entryField = `${field}[${index}]`;
    const character = record(entry, entryField);
    assertKeys(
      character,
      [
        'characterId',
        'role',
        'order',
        'parallax',
        'anchorX',
        'anchorY',
        'pivotX',
        'pivotY',
        'height',
        'breathe',
        'sway',
        'poses',
      ],
      entryField,
    );
    const characterId = text(character.characterId, `${entryField}.characterId`);
    if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(characterId)) {
      fail(`${entryField}.characterId must be a lowercase id`);
    }
    if (character.role !== 'subject') {
      fail(`${entryField}.role must be "subject"; other roles are static layers`);
    }
    const order = integer(character.order, `${entryField}.order`, 0);
    if (order > 31) fail(`${entryField}.order must be at most 31`);
    const range = ROLE_PARALLAX_RANGES.subject;
    const parallax = numberInRange(character.parallax, `${entryField}.parallax`, range.min, range.max);
    const anchorX = numberInRange(character.anchorX, `${entryField}.anchorX`, -0.25, 1.25);
    const anchorY = numberInRange(character.anchorY, `${entryField}.anchorY`, 0, 1.6);
    const pivotX = numberInRange(character.pivotX, `${entryField}.pivotX`, 0, 1);
    const pivotY = numberInRange(character.pivotY, `${entryField}.pivotY`, 0, 1);
    const height = numberInRange(character.height, `${entryField}.height`, 0.1, 2);
    const breathe =
      character.breathe === undefined
        ? undefined
        : validateParallaxIdle(character.breathe, `${entryField}.breathe`);
    const sway =
      character.sway === undefined
        ? undefined
        : validateParallaxIdle(character.sway, `${entryField}.sway`);

    const rawPoses = array(character.poses, `${entryField}.poses`);
    if (rawPoses.length === 0) fail(`${entryField}.poses must declare at least one pose`);
    if (rawPoses.length > 24) fail(`${entryField}.poses must declare at most 24 poses`);
    const poses: ParallaxPoseKeyframe[] = rawPoses.map((poseValue, poseIndex) => {
      const poseField = `${entryField}.poses[${poseIndex}]`;
      const pose = record(poseValue, poseField);
      assertKeys(
        pose,
        ['assetId', 'fromFrame', 'toFrame', 'transition', 'fadeFrames', 'offsetX', 'offsetY', 'scale', 'opacity'],
        poseField,
      );
      const assetId = text(pose.assetId, `${poseField}.assetId`);
      assertApprovedAssetKind(assetById, assetId, 'layer', `${poseField}.assetId`);
      const fromFrame = integer(pose.fromFrame, `${poseField}.fromFrame`, 0);
      const toFrame = integer(pose.toFrame, `${poseField}.toFrame`, 0);
      if (toFrame <= fromFrame) fail(`${poseField} range must be non-empty`);
      if (toFrame > shotLength) {
        fail(`${poseField}.toFrame exceeds the shot-local duration ${shotLength}`);
      }
      const transition = oneOf(
        pose.transition === undefined ? 'cut' : pose.transition,
        ['cut', 'crossfade'] as const,
        `${poseField}.transition`,
      );
      const fadeFrames =
        transition === 'cut'
          ? optionalNumberInRange(pose.fadeFrames, `${poseField}.fadeFrames`, 0, 0, 0)
          : numberInRange(pose.fadeFrames ?? 4, `${poseField}.fadeFrames`, 2, 12);
      if (fadeFrames >= toFrame - fromFrame) {
        fail(`${poseField}.fadeFrames must stay inside its own pose range`);
      }
      return {
        assetId,
        fromFrame,
        toFrame,
        transition,
        fadeFrames,
        offsetX: numberInRange(pose.offsetX ?? 0, `${poseField}.offsetX`, -0.7, 0.7),
        offsetY: numberInRange(pose.offsetY ?? 0, `${poseField}.offsetY`, -0.5, 0.5),
        scale: numberInRange(pose.scale ?? 1, `${poseField}.scale`, 0.5, 2.5),
        opacity: numberInRange(pose.opacity ?? 1, `${poseField}.opacity`, 0, 1),
      };
    });
    let cursor = 0;
    for (const [poseIndex, pose] of poses.entries()) {
      if (pose.fromFrame !== cursor) {
        fail(
          `${entryField}.poses[${poseIndex}] starts at ${pose.fromFrame} but the previous pose ended at ${cursor}; poses must tile the shot`,
        );
      }
      cursor = pose.toFrame;
    }
    if (cursor !== shotLength) {
      fail(`${entryField}.poses end at ${cursor} but the shot lasts ${shotLength} frames`);
    }
    return {
      characterId,
      role: 'subject' as const,
      order,
      parallax,
      anchorX,
      anchorY,
      pivotX,
      pivotY,
      height,
      ...(breathe === undefined ? {} : {breathe}),
      ...(sway === undefined ? {} : {sway}),
      poses,
    };
  });
  const ids = new Set<string>();
  for (const character of characters) {
    if (ids.has(character.characterId)) {
      fail(`${field} contains duplicate characterId ${character.characterId}`);
    }
    ids.add(character.characterId);
  }
  return characters;
};
