import type {
  ProjectAsset,
  Shot,
  TypographyAnimation,
  TypographyOverlayConfig,
  TypographyRect,
  TypographySource,
} from '../types';
import {getTypographyOverlayPolicy} from '../../style/catalog';
import {MEDIA_RENDERERS, assertKeys, fail, integer, number, oneOf, record, text} from './primitives';

const TEXT_CLASSES = ['end-card', 'title', 'label', 'caption', 'calligraphy', 'bitmap-label'] as const;
const FONT_WEIGHTS = [400, 500, 600, 700, 800, 900] as const;
const ALIGNS = ['left', 'center', 'right'] as const;
const VERTICAL_ALIGNS = ['top', 'middle', 'bottom'] as const;
const MAX_TEXT_LENGTH = 500;
const CONTROL_CHARS = /[\u0000-\u0009\u000b-\u001f\u007f]/;

const inUnit = (value: number, field: string): number => {
  if (!(value >= 0 && value <= 1)) fail(`${field} must be between 0 and 1, received ${value}`);
  return value;
};

const validateRect = (value: unknown, field: string): TypographyRect => {
  const raw = record(value, field);
  assertKeys(raw, ['x', 'y', 'width', 'height'], field);
  const x = inUnit(number(raw.x, `${field}.x`), `${field}.x`);
  const y = inUnit(number(raw.y, `${field}.y`), `${field}.y`);
  const width = inUnit(number(raw.width, `${field}.width`), `${field}.width`);
  const height = inUnit(number(raw.height, `${field}.height`), `${field}.height`);
  if (width < 0.05 || height < 0.05) fail(`${field} must be at least 0.05 wide and high`);
  if (x + width > 1 + 1e-9) fail(`${field}.x + width must not exceed 1`);
  if (y + height > 1 + 1e-9) fail(`${field}.y + height must not exceed 1`);
  return {x, y, width, height};
};

const validateSource = (value: unknown, field: string): TypographySource => {
  const raw = record(value, field);
  const kind = oneOf(raw.kind, ['static', 'lyrics'] as const, `${field}.kind`);
  if (kind === 'lyrics') {
    fail(
      `${field}.kind "lyrics" is not enabled: no registered style declares lyricSubtitles; use a static text source`,
    );
  }
  assertKeys(raw, ['kind', 'text'], field);
  const value_ = text(raw.text, `${field}.text`);
  if (value_.length > MAX_TEXT_LENGTH) fail(`${field}.text must be at most ${MAX_TEXT_LENGTH} characters`);
  if (CONTROL_CHARS.test(value_)) fail(`${field}.text must not contain control characters`);
  return {kind: 'static', text: value_};
};

const validateAnimation = (
  value: unknown,
  field: string,
  shotLength: number,
): TypographyAnimation => {
  const raw = record(value, field);
  const kind = oneOf(raw.kind, ['none', 'fade', 'typewriter'] as const, `${field}.kind`);
  if (kind === 'none') {
    assertKeys(raw, ['kind'], field);
    return {kind: 'none'};
  }
  if (kind === 'fade') {
    assertKeys(raw, ['kind', 'inFrames', 'outFrames'], field);
    const inFrames = integer(raw.inFrames, `${field}.inFrames`, 0);
    const outFrames = integer(raw.outFrames, `${field}.outFrames`, 0);
    if (inFrames + outFrames > shotLength) {
      fail(`${field} fade frames (${inFrames}+${outFrames}) exceed the shot length ${shotLength}`);
    }
    return {kind: 'fade', inFrames, outFrames};
  }
  assertKeys(raw, ['kind', 'perCharFrames', 'outFrames'], field);
  const perCharFrames = integer(raw.perCharFrames, `${field}.perCharFrames`, 1);
  const outFrames = integer(raw.outFrames, `${field}.outFrames`, 0);
  if (outFrames > shotLength) fail(`${field}.outFrames exceeds the shot length ${shotLength}`);
  return {kind: 'typewriter', perCharFrames, outFrames};
};

/**
 * Structural + local validation of one shot's typography overlay. Style-policy,
 * palette and output-height checks happen in `assertTypographyForProject` once
 * the style is resolved at the project level.
 */
export const validateTypography = (
  value: unknown,
  field: string,
  assetById: ReadonlyMap<string, ProjectAsset>,
  shotLength: number,
): TypographyOverlayConfig => {
  const raw = record(value, field);
  assertKeys(
    raw,
    [
      'source',
      'textClass',
      'fontAssetId',
      'fontSizePx',
      'fontWeight',
      'letterSpacingPx',
      'lineHeight',
      'align',
      'verticalAlign',
      'safeArea',
      'colorRole',
      'animation',
      'maxChars',
    ],
    field,
  );
  const source = validateSource(raw.source, `${field}.source`);
  const textClass = oneOf(raw.textClass, TEXT_CLASSES, `${field}.textClass`);
  const fontAssetId = text(raw.fontAssetId, `${field}.fontAssetId`);
  const font = assetById.get(fontAssetId);
  if (!font) fail(`${field}.fontAssetId references unknown asset ${fontAssetId}`);
  if (font.approval !== 'approved') {
    fail(`${field}.fontAssetId references asset ${fontAssetId} with approval ${font.approval}`);
  }
  if (font.kind !== 'font') fail(`${field}.fontAssetId must reference a font asset, received ${font.kind}`);
  const fontSizePx = integer(raw.fontSizePx, `${field}.fontSizePx`, 1);
  const fontWeightRaw = number(raw.fontWeight, `${field}.fontWeight`);
  if (!(FONT_WEIGHTS as readonly number[]).includes(fontWeightRaw)) {
    fail(`${field}.fontWeight must be one of ${FONT_WEIGHTS.join(', ')}`);
  }
  const fontWeight = fontWeightRaw as (typeof FONT_WEIGHTS)[number];
  const letterSpacingPx = number(raw.letterSpacingPx, `${field}.letterSpacingPx`);
  if (letterSpacingPx < -5 || letterSpacingPx > 50) fail(`${field}.letterSpacingPx must be between -5 and 50`);
  const lineHeight = number(raw.lineHeight, `${field}.lineHeight`);
  if (lineHeight < 1 || lineHeight > 2) fail(`${field}.lineHeight must be between 1 and 2`);
  const align = oneOf(raw.align, ALIGNS, `${field}.align`);
  const verticalAlign = oneOf(raw.verticalAlign, VERTICAL_ALIGNS, `${field}.verticalAlign`);
  const safeArea = validateRect(raw.safeArea, `${field}.safeArea`);
  const colorRole = text(raw.colorRole, `${field}.colorRole`);
  const animation = validateAnimation(raw.animation, `${field}.animation`, shotLength);
  const maxChars = integer(raw.maxChars, `${field}.maxChars`, 1);
  if (maxChars > MAX_TEXT_LENGTH) fail(`${field}.maxChars must be at most ${MAX_TEXT_LENGTH}`);
  if (source.kind === 'static' && source.text.length > maxChars) {
    fail(`${field}.source.text length ${source.text.length} exceeds maxChars ${maxChars}`);
  }
  return {
    source,
    textClass,
    fontAssetId,
    fontSizePx,
    fontWeight,
    letterSpacingPx,
    lineHeight,
    align,
    verticalAlign,
    safeArea,
    colorRole,
    animation,
    maxChars,
  };
};

const RESERVED_COLOR_ROLES = new Set(['foreground', 'accent', 'muted']);

/**
 * Cross-field validation once the visual style and output size are known:
 * renderer family, style permission, text class, palette role and font size.
 */
export const assertTypographyForProject = (input: {
  shot: Shot;
  label: string;
  styleId: string | undefined;
  paletteRoles: Readonly<Record<string, string>>;
  outputHeight: number;
}): void => {
  const {shot, label, styleId, paletteRoles, outputHeight} = input;
  const typography = shot.typography;
  if (!typography) return;
  if (MEDIA_RENDERERS.has(shot.renderer)) {
    fail(`${label}.typography is only supported on Canvas renderers, not ${shot.renderer}`);
  }
  const HEX_COLOR = /^#[0-9a-f]{6}$/i;
  if (styleId) {
    const policy = getTypographyOverlayPolicy(styleId);
    if (!policy.allowed) fail(`${label}.typography is not allowed by visual.style ${styleId}`);
    if (!policy.textClasses.includes(typography.textClass)) {
      fail(
        `${label}.typography.textClass ${typography.textClass} is not allowed by style ${styleId}; allowed: ${policy.textClasses.join(', ')}`,
      );
    }
    if (typography.source.kind === 'lyrics' && !policy.lyricSubtitles) {
      fail(`${label}.typography uses lyric subtitles, which style ${styleId} forbids`);
    }
    const role = typography.colorRole;
    if (!RESERVED_COLOR_ROLES.has(role) && paletteRoles[role] === undefined && !HEX_COLOR.test(role)) {
      fail(`${label}.typography.colorRole ${role} is not a palette role of style ${styleId} or a #rrggbb colour`);
    }
  } else {
    if (typography.source.kind === 'lyrics') {
      fail(`${label}.typography lyric subtitles require a visual.style that declares lyricSubtitles`);
    }
    if (!HEX_COLOR.test(typography.colorRole)) {
      fail(`${label}.typography.colorRole must be an explicit #rrggbb colour when no visual.style is selected`);
    }
  }
  const maxFont = Math.min(Math.floor(outputHeight * 0.25), 400);
  if (typography.fontSizePx > maxFont) {
    fail(`${label}.typography.fontSizePx ${typography.fontSizePx} exceeds the maximum ${maxFont}`);
  }
};
