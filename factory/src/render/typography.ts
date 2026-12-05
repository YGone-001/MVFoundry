import type {TypographyOverlayConfig} from '../config/types';
import {getStyleProfile} from '../style/catalog';

/**
 * A single text draw instruction produced by the deterministic sampler. All
 * geometry is in canvas pixels; the sampler is a pure function of the shot-local
 * integer frame, so the same frame always yields the same instructions.
 */
export type TypographyDrawOp = {
  text: string;
  x: number;
  y: number;
  font: string;
  fill: string;
  alpha: number;
  align: 'left' | 'center' | 'right';
};

/** Stable CSS font-family name for an approved font asset, shared by loader and renderer. */
export const typographyFontFamily = (fontAssetId: string): string =>
  `MVFont_${fontAssetId.replace(/[^A-Za-z0-9_-]/g, '_')}`;

const RESERVED_COLORS: Readonly<Record<string, string>> = Object.freeze({
  foreground: '#ffffff',
  accent: '#ffcc33',
  muted: 'rgba(255,255,255,0.6)',
});

export const resolveTypographyColor = (styleId: string | undefined, role: string): string => {
  if (/^#[0-9a-f]{6}$/i.test(role)) return role;
  const profile = getStyleProfile(styleId);
  if (profile) {
    const token = profile.palette.find((entry) => entry.role === role);
    if (token) return token.value;
  }
  return RESERVED_COLORS[role] ?? '#ffffff';
};

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

export const sampleTypography = (
  cfg: TypographyOverlayConfig,
  localFrame: number,
  shotLength: number,
  family: string,
  fill: string,
  canvasWidth: number,
  canvasHeight: number,
): TypographyDrawOp[] => {
  if (cfg.source.kind !== 'static') return [];
  const full = cfg.source.text;

  let alpha = 1;
  let visible = full;
  const animation = cfg.animation;
  if (animation.kind === 'fade') {
    const inAlpha = animation.inFrames > 0 ? clamp(localFrame / animation.inFrames, 0, 1) : 1;
    const outAlpha =
      animation.outFrames > 0 ? clamp((shotLength - 1 - localFrame) / animation.outFrames, 0, 1) : 1;
    alpha = clamp(Math.min(inAlpha, outAlpha), 0, 1);
  } else if (animation.kind === 'typewriter') {
    const shown = clamp(Math.floor(localFrame / animation.perCharFrames), 0, full.length);
    visible = full.slice(0, shown);
  }
  if (visible.length === 0) return [];

  const fontSize = cfg.fontSizePx;
  const lineStep = fontSize * cfg.lineHeight;
  const lines = visible.split('\n');
  const safeX = cfg.safeArea.x * canvasWidth;
  const safeY = cfg.safeArea.y * canvasHeight;
  const safeW = cfg.safeArea.width * canvasWidth;
  const safeH = cfg.safeArea.height * canvasHeight;

  const x = cfg.align === 'left' ? safeX : cfg.align === 'center' ? safeX + safeW / 2 : safeX + safeW;
  const blockHeight = lineStep * lines.length;
  const top =
    cfg.verticalAlign === 'top'
      ? safeY
      : cfg.verticalAlign === 'middle'
        ? safeY + (safeH - blockHeight) / 2
        : safeY + safeH - blockHeight;

  const font = `${cfg.fontWeight} ${fontSize}px ${family}`;
  return lines.map((line, index) => ({
    text: line,
    x,
    y: top + index * lineStep,
    font,
    fill,
    alpha,
    align: cfg.align,
  }));
};

/** Draw the sampled overlay onto a Canvas2D context. Engine-side, no DOM access. */
export const drawTypography = (
  ctx: CanvasRenderingContext2D,
  cfg: TypographyOverlayConfig,
  localFrame: number,
  shotLength: number,
  canvasWidth: number,
  canvasHeight: number,
  styleId: string | undefined,
): void => {
  const family = typographyFontFamily(cfg.fontAssetId);
  const fill = resolveTypographyColor(styleId, cfg.colorRole);
  const ops = sampleTypography(cfg, localFrame, shotLength, family, fill, canvasWidth, canvasHeight);
  if (ops.length === 0) return;
  ctx.save();
  ctx.textBaseline = 'top';
  const spacing = (ctx as {letterSpacing?: string}).letterSpacing;
  for (const op of ops) {
    ctx.globalAlpha = op.alpha;
    ctx.font = op.font;
    ctx.fillStyle = op.fill;
    ctx.textAlign = op.align;
    if (spacing !== undefined) (ctx as {letterSpacing?: string}).letterSpacing = `${cfg.letterSpacingPx}px`;
    ctx.fillText(op.text, op.x, op.y);
  }
  ctx.restore();
};
