import {getStyleMediaRoute, styleMediaRouteSupports, type MediaRendererKind, type VisualStyleProfile} from '../../style/catalog';
import type {ProjectAsset, ShotHybridMedia, ShotMediaConfig, ShotVideoMedia} from '../types';
import {array, assertKeys, fail, number, oneOf, record} from './primitives';
import {validateVideoSource, validateHybridLayer, validateOverlay} from './mediaCore';
import {validateParallaxMedia} from './parallaxScene';


export const mediaRendererNeedsCapability = (
  media: ShotMediaConfig,
): ReadonlyArray<'image-plate' | 'video-plate' | 'comic-treatment'> => {
  if (media.kind === 'parallax-2p5d') {
    const needs: Array<'image-plate' | 'video-plate' | 'comic-treatment'> = [
      media.background.kind === 'video' ? 'video-plate' : 'image-plate',
    ];
    if (media.comic !== undefined) needs.push('comic-treatment');
    return needs;
  }
  return ['video-plate'];
};

export const assertMediaRendererStyle = (
  renderer: MediaRendererKind,
  media: ShotMediaConfig | undefined,
  profile: VisualStyleProfile | undefined,
  label: string,
): void => {
  if (!profile) return;
  const route = getStyleMediaRoute(profile, renderer);
  if (!route) {
    fail(
      `${label} uses renderer ${renderer}, which style ${profile.id} does not declare; declared media routes: ${profile.mediaRoutes.map((entry) => entry.renderer).join(', ') || 'none'}`,
    );
  }
  if (!media) {
    fail(
      `${label} uses renderer ${renderer} without shot media; media renderers require an explicit media declaration`,
    );
  }
  for (const capability of mediaRendererNeedsCapability(media)) {
    if (!styleMediaRouteSupports(route, capability)) {
      fail(
        `${label} style ${profile.id} media route ${renderer} does not support ${capability}; declared: ${route.capabilities.join(', ') || 'none'}`,
      );
    }
  }
};

export const validateMedia = (
  value: unknown,
  field: string,
  renderer: string,
  assetById: ReadonlyMap<string, ProjectAsset>,
  shotLength: number,
  fps: number,
): ShotMediaConfig => {
  const media = record(value, field);
  const kind = oneOf(media.kind, ['video', 'hybrid', 'parallax-2p5d'] as const, `${field}.kind`);
  if (kind !== renderer) {
    fail(`${field}.kind must match renderer "${renderer}", received "${kind}"`);
  }
  if (kind === 'video') {
    return {
      kind: 'video',
      ...validateVideoSource(media, field, assetById, fps, ['kind']),
    } satisfies ShotVideoMedia;
  }
  if (kind === 'parallax-2p5d') {
    return validateParallaxMedia(value, field, assetById, shotLength, fps);
  }
  assertKeys(media, ['kind', 'video', 'layers', 'overlay'], field);
  const video = validateVideoSource(media.video, `${field}.video`, assetById, fps);
  const rawLayers = array(media.layers, `${field}.layers`);
  if (rawLayers.length === 0) fail(`${field}.layers must contain at least one layer`);
  if (rawLayers.length > 16) fail(`${field}.layers must contain at most 16 layers`);
  const layers = rawLayers.map((layer, index) =>
    validateHybridLayer(layer, `${field}.layers[${index}]`, assetById, shotLength),
  );
  const orders = new Set<number>();
  for (const layer of layers) {
    if (orders.has(layer.order)) fail(`${field}.layers contains duplicate order ${layer.order}`);
    orders.add(layer.order);
  }
  const overlay = validateOverlay(media.overlay, `${field}.overlay`);
  return {kind: 'hybrid', video, layers, overlay} satisfies ShotHybridMedia;
};
