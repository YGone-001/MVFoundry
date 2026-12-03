// Generates the synthetic fixtures used by the factory examples.
// All audio is a locally synthesized sine tone; all images are procedural.
// No third-party or copyrighted media is involved.

import {createHash} from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {writeRgbaPng} from './support/png.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const examples = path.resolve(here, '..', 'examples', 'projects');

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

const examplesReal = realpathSync(examples);

// Fixture writes are engine-owned static paths. Reject links or paths that
// escape the examples directory before creating anything.
const assertFixtureTarget = (file) => {
  const absolute = path.resolve(file);
  if (!absolute.startsWith(examplesReal + path.sep)) {
    throw new Error(`Fixture path escapes examples: ${absolute}`);
  }
  let current = examplesReal;
  for (const segment of path.relative(examplesReal, absolute).split(path.sep)) {
    current = path.join(current, segment);
    if (!existsSync(current)) break;
    if (lstatSync(current).isSymbolicLink()) {
      throw new Error(`Fixture path contains a link: ${current}`);
    }
    if (!realpathSync(current).startsWith(examplesReal + path.sep)) {
      throw new Error(`Fixture path escapes examples: ${current}`);
    }
  }
};

const writeWav = (file, seconds, frequency) => {
  const sampleRate = 48000;
  const channels = 1;
  const bits = 16;
  const samples = Math.round(seconds * sampleRate);
  const dataSize = samples * channels * (bits / 8);
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels * (bits / 8), 28);
  buffer.writeUInt16LE(channels * (bits / 8), 32);
  buffer.writeUInt16LE(bits, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  const fadeSamples = Math.round(sampleRate * 0.02);
  for (let i = 0; i < samples; i++) {
    const fadeIn = Math.min(1, i / fadeSamples);
    const fadeOut = Math.min(1, (samples - 1 - i) / fadeSamples);
    const value = Math.sin((2 * Math.PI * frequency * i) / sampleRate) * 0.2 * fadeIn * fadeOut;
    buffer.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
  }

  assertFixtureTarget(file);
  mkdirSync(path.dirname(file), {recursive: true});
  writeFileSync(file, buffer);
  return {file, samples, sampleRate, dataSize};
};

const fixturePaint = (width, height) => (x, y) => {
  const k = y / (height - 1);
  let r = Math.round(18 + 30 * k);
  let g = Math.round(48 + 120 * (1 - k));
  let b = Math.round(68 + 80 * (1 - k));
  const dx = x - width / 2;
  const dy = y - height * 0.42;
  const distance = Math.sqrt(dx * dx + dy * dy);
  if (distance < 180) {
    const glow = 1 - distance / 180;
    r = Math.min(255, r + Math.round(80 * glow));
    g = Math.min(255, g + Math.round(40 * glow));
  }
  if (x % 120 === 0 || y % 120 === 0) {
    r = Math.min(255, r + 18);
    g = Math.min(255, g + 18);
    b = Math.min(255, b + 18);
  }
  return [r, g, b, 255];
};

const writePng = (file, width, height) => {
  assertFixtureTarget(file);
  writeRgbaPng(file, {width, height, paint: fixturePaint(width, height)});
};

const pixelWav = path.join(examples, 'synthetic-pixel-demo', 'source', 'audio', 'tone-2s.wav');
const layeredWav = path.join(examples, 'synthetic-layered-demo', 'source', 'audio', 'tone-1.5s.wav');
const layeredImage = path.join(examples, 'synthetic-layered-demo', 'assets', 'images', 'bg.png');
const modulePixelWav = path.join(
  examples,
  'synthetic-module-pixel-demo',
  'source',
  'audio',
  'tone-2s.wav',
);
const moduleLayeredWav = path.join(
  examples,
  'synthetic-module-layered-demo',
  'source',
  'audio',
  'tone-1.5s.wav',
);
const moduleLayeredImage = path.join(
  examples,
  'synthetic-module-layered-demo',
  'assets',
  'images',
  'bg.png',
);

writeWav(pixelWav, 2, 440);
writeWav(layeredWav, 1.5, 330);
writePng(layeredImage, 1080, 1350);
writeWav(modulePixelWav, 2, 440);
writeWav(moduleLayeredWav, 1.5, 330);
writePng(moduleLayeredImage, 900, 1600);

console.log(JSON.stringify({
  'synthetic-pixel-demo': {
    audio: {path: 'source/audio/tone-2s.wav', sha256: sha256(pixelWav)},
  },
  'synthetic-layered-demo': {
    audio: {path: 'source/audio/tone-1.5s.wav', sha256: sha256(layeredWav)},
    image: {path: 'assets/images/bg.png', sha256: sha256(layeredImage)},
  },
  'synthetic-module-pixel-demo': {
    audio: {path: 'source/audio/tone-2s.wav', sha256: sha256(modulePixelWav)},
  },
  'synthetic-module-layered-demo': {
    audio: {path: 'source/audio/tone-1.5s.wav', sha256: sha256(moduleLayeredWav)},
    image: {path: 'assets/images/bg.png', sha256: sha256(moduleLayeredImage)},
  },
}, null, 2));
