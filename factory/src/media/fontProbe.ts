import {readFileSync} from 'node:fs';
import {MediaError} from '../errors';

/**
 * Structural font check for approved `font` assets. It recognises TrueType /
 * OpenType / WOFF / WOFF2 magic bytes so the engine never trusts a file
 * extension, matching the media-probe policy. It does not attempt to parse glyph
 * tables; decoder compatibility is proven by an actual render.
 */
const isTtfOrOtf = (buffer: Buffer): boolean => {
  if (buffer.length < 4) return false;
  const tag = buffer.toString('ascii', 0, 4);
  const sfnt =
    buffer[0] === 0x00 && buffer[1] === 0x01 && buffer[2] === 0x00 && buffer[3] === 0x00;
  return sfnt || tag === 'OTTO' || tag === 'true' || tag === 'typ1';
};

export const probeFontFile = (absolutePath: string, assetId: string): void => {
  const buffer = readFileSync(absolutePath);
  if (buffer.length < 4) throw new MediaError(`Font asset ${assetId} is too small to be a font`);
  const tag = buffer.toString('ascii', 0, 4);
  if (tag === 'wOFF' || tag === 'wOF2') return;
  if (isTtfOrOtf(buffer)) return;
  throw new MediaError(
    `Font asset ${assetId} is not a recognised TrueType/OpenType/WOFF/WOFF2 file`,
  );
};
