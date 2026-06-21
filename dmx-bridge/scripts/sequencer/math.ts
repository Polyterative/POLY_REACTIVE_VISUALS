export function mulberry32(initialSeed: number) {
  let value = initialSeed >>> 0;
  return () => {
    value += 0x6D2B79F5;
    let result = value;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

export function clampByte(value: number) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export function toDMXIntensity(value: number) {
  return clampByte(value * 255);
}

export function clampUnit(value: number) {
  return Math.max(0, Math.min(1, value));
}

export function lerp(from: number, to: number, amount: number) {
  return from + ((to - from) * amount);
}

export function smoothingAmount(deltaMs: number, timeMs: number) {
  if (timeMs <= 0) {
    return 1;
  }
  return clampUnit(1 - Math.exp(-deltaMs / timeMs));
}

export function interpolateHue(from: number, to: number, progress: number) {
  const delta = ((((to - from) % 256) + 384) % 256) - 128;
  return clampByte((from + (delta * progress) + 256) % 256);
}
