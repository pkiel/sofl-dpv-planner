// The min gas (open circuit) and bailout (CCR) formula every tool uses. Feet, minutes.
const CLIMB_FT_MIN = 10;

/** Pressure at a depth, in atmospheres. */
export const ata = depthFt => depthFt / 33 + 1;

/**
 * Min gas or bailout up to `toFt`, as consumption x average ATA x time: `extraMin` to solve the problem (and
 * switch gas) plus the climb at 10 ft/min, all at the average of the two depths. Multiply ataMin by SAC for cu ft.
 */
export function climbOut(maxDepthFt, toFt, extraMin) {
  const avgFt = (maxDepthFt + toFt) / 2;
  const min = extraMin + (maxDepthFt - toFt) / CLIMB_FT_MIN;
  return { min, avgFt, avgAta: ata(avgFt), ataMin: min * ata(avgFt) };
}
