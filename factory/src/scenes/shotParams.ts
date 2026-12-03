/**
 * `shot.params` is a per-renderer channel, not a free-form bag.
 *
 * Every built-in renderer reads a closed set of keys. Anything else used to be
 * dropped silently by the validator, so a typo (`backgroud`, `accnet`, `bar`)
 * produced a shot that rendered with defaults and no error. This table is the
 * single source of truth for both the configuration validator and the planning
 * director, so the director cannot emit keys the renderer will not read.
 *
 * Declared project modules use `shot.moduleParams`, which is validated against
 * the module's own parameter schema. They may still read the shared scene params
 * (`background`, `accent`, `secondary`, `assetId`, `motion`), so a `project:*`
 * renderer accepts the full set.
 */
import {PROJECT_SCENE_RENDERER_PREFIX} from './external/constants';

export const SHOT_PARAM_KEYS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'pixel-canvas': Object.freeze(['background', 'accent', 'secondary', 'bars', 'motion', 'label']),
  'layered-canvas': Object.freeze([
    'background',
    'accent',
    'secondary',
    'assetId',
    'motion',
    'label',
    'washTop',
    'washBottom',
    'overlayOpacity',
    'lineOpacity',
    'grainOpacity',
  ]),
  // `assetId` stays listed for media renderers so the shot validator can keep
  // emitting its specific "use media.assetId" message instead of a generic
  // unsupported-key error. It is still rejected for them.
  video: Object.freeze(['background', 'assetId']),
  hybrid: Object.freeze(['background', 'accent', 'assetId']),
  'parallax-2p5d': Object.freeze(['background', 'assetId']),
});

export const ALL_SHOT_PARAM_KEYS: readonly string[] = Object.freeze([
  'background',
  'accent',
  'secondary',
  'assetId',
  'label',
  'bars',
  'motion',
  'washTop',
  'washBottom',
  'overlayOpacity',
  'lineOpacity',
  'grainOpacity',
]);

/**
 * Keys a renderer may read. Declared project modules get the full set; an
 * unknown renderer is also given the full set, because the renderer itself is
 * rejected later when the registry lookup fails.
 */
export const shotParamKeysFor = (renderer: string): readonly string[] =>
  renderer.startsWith(PROJECT_SCENE_RENDERER_PREFIX)
    ? ALL_SHOT_PARAM_KEYS
    : SHOT_PARAM_KEYS[renderer] ?? ALL_SHOT_PARAM_KEYS;

/** Keys present in `params` that the renderer will never read, sorted for stable messages. */
export const unsupportedShotParamKeys = (
  params: Record<string, unknown>,
  renderer: string,
): string[] => {
  const allowed = shotParamKeysFor(renderer);
  return Object.keys(params)
    .filter((key) => !allowed.includes(key))
    .sort();
};
