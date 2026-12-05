import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertTypographyForProject,
  validateTypography,
} from '../src/config/validation/typography';
import {getTypographyOverlayPolicy, STYLE_BACKEND_CAPABILITIES} from '../src/style/catalog';
import {sampleTypography, typographyFontFamily} from '../src/render/typography';
import {probeFontFile} from '../src/media/fontProbe';
import type {ProjectAsset, Shot, TypographyOverlayConfig} from '../src/config/types';

const fontAsset: ProjectAsset = {
  id: 'FONT-1',
  kind: 'font',
  path: 'assets/fonts/inter.woff2',
  sha256: 'a'.repeat(64),
  source: 'user-supplied open font',
  rights: 'OFL 1.1',
  approval: 'approved',
};
const imageAsset: ProjectAsset = {...fontAsset, id: 'IMG-1', kind: 'image', path: 'assets/images/x.png'};
const assetById = new Map<string, ProjectAsset>([
  ['FONT-1', fontAsset],
  ['IMG-1', imageAsset],
]);

const validRaw = (): Record<string, unknown> => ({
  source: {kind: 'static', text: 'THE END'},
  textClass: 'end-card',
  fontAssetId: 'FONT-1',
  fontSizePx: 64,
  fontWeight: 700,
  letterSpacingPx: 0,
  lineHeight: 1.2,
  align: 'center',
  verticalAlign: 'middle',
  safeArea: {x: 0.1, y: 0.1, width: 0.8, height: 0.8},
  colorRole: 'night',
  animation: {kind: 'none'},
  maxChars: 40,
});

const build = (overrides: (raw: Record<string, unknown>) => void = () => {}): TypographyOverlayConfig => {
  const raw = validRaw();
  overrides(raw);
  return validateTypography(raw, 'shots[0].typography', assetById, 100);
};

const policyShot = (cfg: TypographyOverlayConfig, renderer = 'layered-canvas'): Shot => ({
  id: 'S1',
  startFrame: 0,
  endFrame: 100,
  renderer,
  params: {},
  typography: cfg,
});

test('a valid static end-card overlay validates against an approved font asset', () => {
  const cfg = build();
  assert.equal(cfg.fontAssetId, 'FONT-1');
  assert.equal(cfg.textClass, 'end-card');
  assert.deepEqual(cfg.source, {kind: 'static', text: 'THE END'});
});

test('lyrics source is refused because no style enables lyric subtitles', () => {
  assert.throws(
    () => build((raw) => { raw.source = {kind: 'lyrics', lineIds: ['L1']}; }),
    /lyrics.*not enabled|static text source/i,
  );
});

test('unknown or non-font assets are refused', () => {
  assert.throws(() => build((raw) => { raw.fontAssetId = 'NOPE'; }), /unknown asset/);
  assert.throws(() => build((raw) => { raw.fontAssetId = 'IMG-1'; }), /must reference a font asset/);
});

test('text, safe area, animation and unknown-key negative paths fail closed', () => {
  assert.throws(() => build((raw) => { (raw.source as {text: string}).text = 'bad\u0001char'; }), /control characters/);
  assert.throws(() => build((raw) => { raw.maxChars = 2; }), /exceeds maxChars/);
  assert.throws(() => build((raw) => { raw.safeArea = {x: 0.9, y: 0.1, width: 0.5, height: 0.5}; }), /must not exceed 1/);
  assert.throws(() => build((raw) => { raw.animation = {kind: 'fade', inFrames: 60, outFrames: 60}; }), /exceed the shot length/);
  assert.throws(() => build((raw) => { raw.textClass = 'not-a-class'; }), /must be one of/);
  assert.throws(() => build((raw) => { raw.unknownKey = true; }), /unsupported key|unknown/i);
});

test('style policy enforces renderer family, text class, palette role and font size', () => {
  const palette = {night: '#07101c'};
  // Positive: cinematic allows end-card, palette role night, canvas renderer.
  assertTypographyForProject({shot: policyShot(build()), label: 'shots[0]', styleId: 'cinematic-illustration-2p5d', paletteRoles: palette, outputHeight: 1080});

  // Renderer family: media renderers are refused.
  assert.throws(
    () => assertTypographyForProject({shot: policyShot(build(), 'video'), label: 'shots[0]', styleId: 'cinematic-illustration-2p5d', paletteRoles: palette, outputHeight: 1080}),
    /only supported on Canvas renderers/,
  );

  // Text class not allowed by the style.
  assert.throws(
    () => assertTypographyForProject({shot: policyShot(build((raw) => { raw.textClass = 'caption'; })), label: 'shots[0]', styleId: 'cinematic-illustration-2p5d', paletteRoles: palette, outputHeight: 1080}),
    /not allowed by style/,
  );

  // Unknown palette role.
  assert.throws(
    () => assertTypographyForProject({shot: policyShot(build((raw) => { raw.colorRole = 'unknownRole'; })), label: 'shots[0]', styleId: 'cinematic-illustration-2p5d', paletteRoles: palette, outputHeight: 1080}),
    /not a palette role/,
  );

  // No selected style requires an explicit #rrggbb colour instead of a palette role.
  assert.throws(
    () => assertTypographyForProject({shot: policyShot(build()), label: 'shots[0]', styleId: undefined, paletteRoles: palette, outputHeight: 1080}),
    /#rrggbb/,
  );

  // Font size above the output-height bound.
  assert.throws(
    () => assertTypographyForProject({shot: policyShot(build((raw) => { raw.fontSizePx = 300; })), label: 'shots[0]', styleId: 'cinematic-illustration-2p5d', paletteRoles: palette, outputHeight: 1080}),
    /fontSizePx .* exceeds the maximum/,
  );
});

test('every registered style allows static text but none enables lyric subtitles', () => {
  for (const id of ['cinematic-illustration-2p5d', 'anime-motion-comic', 'ink-watercolor', 'editorial-motion-graphics', 'stylized-3d-diorama', 'retro-pixel']) {
    const policy = getTypographyOverlayPolicy(id);
    assert.equal(policy.allowed, true, `${id} should allow static text`);
    assert.equal(policy.lyricSubtitles, false, `${id} must not enable lyric subtitles`);
    assert.ok(policy.textClasses.length > 0, `${id} should allow at least one text class`);
  }
  const unknown = getTypographyOverlayPolicy('does-not-exist');
  assert.equal(unknown.allowed, false);
});

test('svg, html and three backends remain BLOCKED_CAPABILITY', () => {
  for (const backend of ['svg', 'html', 'three']) {
    const entry = STYLE_BACKEND_CAPABILITIES.find((item) => item.backend === backend);
    assert.ok(entry, `${backend} must be listed`);
    assert.equal(entry?.status, 'BLOCKED_CAPABILITY');
  }
});

test('the typography sampler is deterministic across identical frames', () => {
  const cfg = build();
  const family = typographyFontFamily('FONT-1');
  const a = sampleTypography(cfg, 5, 100, family, '#ffffff', 1920, 1080);
  const b = sampleTypography(cfg, 5, 100, family, '#ffffff', 1920, 1080);
  assert.deepEqual(a, b);
  assert.equal(a.length, 1);
  assert.equal(a[0].text, 'THE END');
  assert.match(a[0].font, /^700 64px MVFont_FONT-1$/);
});

test('typewriter reveals characters by the shot-local frame and fade alpha rises', () => {
  const typo = build((raw) => {
    (raw.source as {text: string}).text = 'ABCDEF';
    raw.maxChars = 10;
    raw.animation = {kind: 'typewriter', perCharFrames: 2, outFrames: 0};
  });
  const family = typographyFontFamily('FONT-1');
  assert.equal(sampleTypography(typo, 0, 100, family, '#fff', 800, 600).length, 0);
  const shown = sampleTypography(typo, 4, 100, family, '#fff', 800, 600);
  assert.equal(shown[0].text, 'AB');

  const fade = build((raw) => { raw.animation = {kind: 'fade', inFrames: 10, outFrames: 0}; });
  assert.equal(sampleTypography(fade, 0, 100, family, '#fff', 800, 600)[0].alpha, 0);
  assert.equal(sampleTypography(fade, 10, 100, family, '#fff', 800, 600)[0].alpha, 1);
});

test('the font probe accepts WOFF2 magic and refuses non-font bytes', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mvfoundry-font-'));
  try {
    const good = path.join(dir, 'good.woff2');
    writeFileSync(good, Buffer.from('wOF2' + 'rest-of-bytes', 'ascii'));
    assert.doesNotThrow(() => probeFontFile(good, 'FONT-1'));
    const bad = path.join(dir, 'bad.txt');
    writeFileSync(bad, Buffer.from('this is not a font'));
    assert.throws(() => probeFontFile(bad, 'FONT-2'), /not a recognised/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
