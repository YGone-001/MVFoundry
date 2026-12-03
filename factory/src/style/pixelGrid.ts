/**
 * The integer pixel grid a style requires.
 *
 * `retro-pixel` is documented as a low-resolution stage — "480x270 or 320x180
 * design grid, 4x nearest-neighbour" at 12 fps. A project module that declares
 * the style but renders at output resolution does not honour that contract, so
 * the scaffold, the gallery seeder and the render verifier all derive the grid
 * from this one rule instead of each hardcoding `output`/`pixelated: false`.
 */
export const RETRO_PIXEL_STYLE = 'retro-pixel';
export const RETRO_PIXEL_SAMPLING_FPS = 12;
export const RETRO_PIXEL_SCALE = 4;

export type PixelGrid = {
  internalWidth: number;
  internalHeight: number;
  samplingFps: number;
};

/**
 * Returns the integer grid for a style, or null when the style does not need
 * one. Odd output dimensions cannot carry an exact 4x grid; the largest scale
 * that divides both dimensions exactly (down to 2x) is used instead, and null
 * means no exact grid exists at all.
 */
export const pixelGridForStyle = (
  styleId: string,
  output: {width: number; height: number},
): PixelGrid | null => {
  if (styleId !== RETRO_PIXEL_STYLE) return null;
  for (let scale = RETRO_PIXEL_SCALE; scale >= 2; scale -= 1) {
    if (output.width % scale === 0 && output.height % scale === 0) {
      return {
        internalWidth: output.width / scale,
        internalHeight: output.height / scale,
        samplingFps: RETRO_PIXEL_SAMPLING_FPS,
      };
    }
  }
  return null;
};
