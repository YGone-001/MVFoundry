const gcd = (a: number, b: number): number => {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
};

/**
 * Scales CI preview/master output dimensions to half resolution (even integers)
 * while locking optional `visual.pixel` internal dimensions to the exact scaled output aspect.
 */
export const applyCiProfileScaling = <
  T extends {
    output: {width: number; height: number};
    visual?: {pixel?: {internalWidth: number; internalHeight: number; samplingFps: number}};
  },
>(
  config: T,
  scale = 0.5,
): T => {
  const nextWidth = Math.max(2, Math.round((config.output.width * scale) / 2) * 2);
  const nextHeight = Math.max(2, Math.round((config.output.height * scale) / 2) * 2);
  config.output.width = nextWidth;
  config.output.height = nextHeight;
  if (config.visual?.pixel) {
    const divisor = gcd(nextWidth, nextHeight);
    const unitW = nextWidth / divisor;
    const unitH = nextHeight / divisor;
    const minMultiplier = Math.max(1, Math.ceil(8 / Math.min(unitW, unitH)));
    const targetMultiplier = Math.round((config.visual.pixel.internalWidth * scale) / unitW);
    const k = Math.max(minMultiplier, targetMultiplier);
    config.visual.pixel.internalWidth = unitW * k;
    config.visual.pixel.internalHeight = unitH * k;
  }
  return config;
};
