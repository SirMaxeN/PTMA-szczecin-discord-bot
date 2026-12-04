/** Krisciunas–Schaefer phase curve, normalized to the modeled full Moon. */
export function relativeMoonBrightness(phaseAngle) {
  const angle = Math.abs(phaseAngle);
  return 10 ** (-0.4 * (0.026 * angle + 4e-9 * angle ** 4));
}

/** Qualitative background impact when no target or local extinction is specified. */
export function lunarSkyImpact(relativeBrightness, altitude) {
  if (altitude <= 0) return 'low';
  const influence = relativeBrightness * Math.sin((altitude * Math.PI) / 180);
  if (influence >= 0.22) return 'high';
  if (influence >= 0.06) return 'moderate';
  return 'low';
}
