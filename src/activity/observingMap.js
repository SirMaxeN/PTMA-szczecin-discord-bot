export const radiusKm = 300;
export const center = { lat: 53.4285, lon: 14.5528 };
const earthKm = 6371;
const radians = Math.PI / 180;
const origin = center.lat * radians;
const sinOrigin = Math.sin(origin);
const cosOrigin = Math.cos(origin);

// Azimuthal equidistant coordinates keep distances from Szczecin in kilometers.
export function toLocation([x, y]) {
  const distance = Math.hypot(x, y);
  if (!distance) return { ...center };
  const arc = distance / earthKm;
  const lat = Math.asin(Math.cos(arc) * sinOrigin + (y * Math.sin(arc) * cosOrigin) / distance);
  const lon = Math.atan2(
    x * Math.sin(arc),
    distance * cosOrigin * Math.cos(arc) - y * sinOrigin * Math.sin(arc),
  );
  return { lat: lat / radians, lon: center.lon + lon / radians };
}

export function toKilometers({ lat, lon }) {
  const latitude = lat * radians;
  const longitude = (lon - center.lon) * radians;
  const dot = sinOrigin * Math.sin(latitude) + cosOrigin * Math.cos(latitude) * Math.cos(longitude);
  const arc = Math.acos(Math.max(-1, Math.min(1, dot)));
  if (arc < 1e-8) return [0, 0];
  const scale = (earthKm * arc) / Math.sin(arc);
  return [
    scale * Math.cos(latitude) * Math.sin(longitude),
    scale * (cosOrigin * Math.sin(latitude) - sinOrigin * Math.cos(latitude) * Math.cos(longitude)),
  ];
}

const ring = Array.from({ length: 240 }, (_, index) => {
  const angle = (index * 2 * Math.PI) / 240;
  return [radiusKm * Math.cos(angle), radiusKm * Math.sin(angle)];
});
const geoRing = (points) =>
  [...points, points[0]].map((point) => {
    const { lat, lon } = toLocation(point);
    return [lon, lat];
  });
export const boundary = geoRing(ring);

function clip(points, normal, bound) {
  const clipped = [];
  for (const [index, point] of points.entries()) {
    const previous = points[(index + points.length - 1) % points.length];
    const side = point[0] * normal[0] + point[1] * normal[1] - bound;
    const previousSide = previous[0] * normal[0] + previous[1] * normal[1] - bound;
    const inside = side >= 0;
    const previousInside = previousSide >= 0;
    if (inside !== previousInside) {
      const ratio = previousSide / (previousSide - side);
      clipped.push(previous.map((value, dimension) => value + ratio * (point[dimension] - value)));
    }
    if (inside) clipped.push(point);
  }
  return clipped;
}

export function forecastGrid(step) {
  const samples = [];
  const edge = Math.floor(radiusKm / step) * step;
  for (let y = edge; y >= -edge; y -= step) {
    for (let x = -edge; x <= edge; x += step) {
      if (Math.hypot(x, y) > radiusKm) continue;
      samples.push([x, y]);
    }
  }
  return samples.map(([x, y]) => {
    let polygon = ring;
    for (const [otherX, otherY] of samples) {
      if (x === otherX && y === otherY) continue;
      const normal = [x - otherX, y - otherY];
      const bound = (x ** 2 + y ** 2 - otherX ** 2 - otherY ** 2) / 2;
      polygon = clip(polygon, normal, bound);
    }
    return {
      id: `region-${step}-${x}-${y}`,
      xy: [x, y],
      ...toLocation([x, y]),
      geometry: { type: 'Polygon', coordinates: [geoRing(polygon)] },
    };
  });
}

export function siteFootprint([x, y], neighbors, distanceKm) {
  let polygon = Array.from({ length: 48 }, (_, index) => {
    const angle = (index * 2 * Math.PI) / 48;
    return [x + distanceKm * Math.cos(angle), y + distanceKm * Math.sin(angle)];
  });
  for (const [otherX, otherY] of neighbors) {
    const normal = [x - otherX, y - otherY];
    if (normal[0] === 0 && normal[1] === 0) continue;
    const bound = (x ** 2 + y ** 2 - otherX ** 2 - otherY ** 2) / 2;
    polygon = clip(polygon, normal, bound);
  }
  return [geoRing(polygon)];
}

export function nearestRegion(location, regions) {
  const [x, y] = toKilometers(location);
  if (Math.hypot(x, y) > radiusKm + 1e-6) return null;
  let nearest = null;
  let distance = Infinity;
  for (const region of regions) {
    if (containsLocation(region.geometry, location)) return region;
    const candidate = Math.hypot(region.xy[0] - x, region.xy[1] - y);
    if (candidate < distance) {
      nearest = region;
      distance = candidate;
    }
  }
  return nearest;
}

function inRing(ring, lon, lat) {
  let inside = false;
  for (let index = 1; index < ring.length; index++) {
    const [west, south] = ring[index - 1];
    const [east, north] = ring[index];
    const epsilon = 1e-10;
    if (
      Math.abs((east - west) * (lat - south) - (north - south) * (lon - west)) <= epsilon &&
      lon >= Math.min(west, east) - epsilon &&
      lon <= Math.max(west, east) + epsilon &&
      lat >= Math.min(south, north) - epsilon &&
      lat <= Math.max(south, north) + epsilon
    )
      return true;
    if (
      south > lat !== north > lat &&
      lon < west + ((east - west) * (lat - south)) / (north - south)
    ) {
      inside = !inside;
    }
  }
  return inside;
}

export function containsLocation(geometry, { lon, lat }) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons.some(
    ([outer, ...holes]) => inRing(outer, lon, lat) && !holes.some((hole) => inRing(hole, lon, lat)),
  );
}
