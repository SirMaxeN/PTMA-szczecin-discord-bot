const profiles = {
  visual: { limited: [20, 30], poor: [30, 45] },
  imaging: { limited: [12, 20], poor: [20, 30] },
};

/** Wind speed and gusts in km/h. A missing input is not the same as calm. */
export function windImpact(wind, profile = 'visual') {
  if (!wind) return null;
  const { speed, gust } = wind;
  const { limited, poor } = profiles[profile];
  if (speed >= poor[0] || gust >= poor[1]) return 'poor';
  if (speed >= limited[0] || gust >= limited[1]) return 'limited';
  return Number.isFinite(speed) && Number.isFinite(gust) ? 'favorable' : null;
}

export function windDirection(pairs) {
  let north = 0;
  let east = 0;
  let total = 0;
  for (const [direction, weight] of pairs) {
    if (!Number.isFinite(direction) || !(weight > 0)) continue;
    const radians = (direction * Math.PI) / 180;
    north += Math.cos(radians) * weight;
    east += Math.sin(radians) * weight;
    total += weight;
  }
  if (!total || Math.hypot(north, east) / total < 0.5) return null;
  return ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
}
