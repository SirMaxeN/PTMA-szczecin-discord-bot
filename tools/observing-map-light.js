import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { boundary } from '../src/activity/observingMap.js';

const atlas = 'https://djlorenz.github.io/astronomy/image_tiles/tiles2025/';
const resolution = 6;
const tileSize = 1024;
const worldSize = 2 ** resolution * tileSize;
const projection = ([lon, lat]) => [
  ((lon + 180) / 360) * worldSize,
  (0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI)) * worldSize,
];
const unproject = (x, y) => [
  (x / worldSize) * 360 - 180,
  (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / worldSize))) * 180) / Math.PI,
];

// Wider view for panning beyond the 300 km circle. The atlas has 1024 px tiles at
// resolutions 3 to 6, which Leaflet shows at map zooms 5 to 8.
export const europeBounds = { west: -12, east: 42, south: 34, north: 71 };
export const lightResolutions = [3, 4, 5, 6];

function tileName(level, x, y) {
  return `tile_${level}_${x}_${y}.png`;
}

/** Reads an atlas tile from the versioned disk cache, downloading it once. */
async function tileBytes(cache, name) {
  const file = new URL(name, cache);
  try {
    return await readFile(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  // The atlas omits tiles that contain only sea; remember them instead of asking again.
  const missing = new URL(`${name}.missing`, cache);
  if (
    await readFile(missing).then(
      () => true,
      () => false,
    )
  )
    return null;
  const response = await fetch(new URL(name, atlas), { signal: AbortSignal.timeout(20000) });
  if (response.status === 404) {
    await writeFile(missing, '');
    return null;
  }
  if (!response.ok) throw new Error(`The light atlas returned HTTP ${response.status}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await writeFile(file, bytes);
  return bytes;
}

/** Tile column and row ranges covering the wider European view at one resolution. */
export function lightTileRange(level) {
  const count = 2 ** level;
  const column = (lon) => Math.floor(((lon + 180) / 360) * count);
  const row = (lat) =>
    Math.floor((0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI)) * count);
  return {
    x: [column(europeBounds.west), column(europeBounds.east)],
    y: [row(europeBounds.north), row(europeBounds.south)],
  };
}

/** Returns one atlas tile of the European view, or null outside it. */
export async function readLightTile(directory, level, x, y) {
  if (!lightResolutions.includes(level)) return null;
  const range = lightTileRange(level);
  if (x < range.x[0] || x > range.x[1] || y < range.y[0] || y > range.y[1]) return null;
  const cache = new URL('lorenz-2025/', directory);
  await mkdir(cache, { recursive: true });
  return tileBytes(cache, tileName(level, x, y));
}

export async function readLightOverlay(directory) {
  const cache = new URL('lorenz-2025/', directory);
  await mkdir(cache, { recursive: true });
  const points = boundary.map(projection);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const left = Math.floor(Math.min(...xs));
  const right = Math.ceil(Math.max(...xs));
  const top = Math.floor(Math.min(...ys));
  const bottom = Math.ceil(Math.max(...ys));
  const entries = [];
  for (let x = Math.floor(left / tileSize); x <= Math.floor((right - 1) / tileSize); x++) {
    for (let y = Math.floor(top / tileSize); y <= Math.floor((bottom - 1) / tileSize); y++) {
      entries.push([x, y]);
    }
  }
  const tiles = new Map(
    await Promise.all(
      entries.map(async ([x, y]) => {
        const bytes = await tileBytes(cache, tileName(resolution, x, y));
        if (!bytes) throw new Error('The regional light atlas tile is missing.');
        return [`${x}/${y}`, PNG.sync.read(bytes)];
      }),
    ),
  );
  const result = new PNG({ width: right - left, height: bottom - top });
  for (const [x, y] of entries) {
    const tile = tiles.get(`${x}/${y}`);
    const sourceLeft = Math.max(left, x * tileSize);
    const sourceTop = Math.max(top, y * tileSize);
    const sourceRight = Math.min(right, (x + 1) * tileSize);
    const sourceBottom = Math.min(bottom, (y + 1) * tileSize);
    PNG.bitblt(
      tile,
      result,
      sourceLeft - x * tileSize,
      sourceTop - y * tileSize,
      sourceRight - sourceLeft,
      sourceBottom - sourceTop,
      sourceLeft - left,
      sourceTop - top,
    );
  }
  for (let alpha = 3; alpha < result.data.length; alpha += 4) {
    result.data[alpha] = Math.round(result.data[alpha] * 0.72);
  }
  const [west, north] = unproject(left, top);
  const [east, south] = unproject(right, bottom);
  return {
    image: PNG.sync.write(result),
    bounds: { west, north, east, south },
    year: 2025,
    credit: 'David Lorenz · Light Pollution Atlas 2025',
    source: 'https://djlorenz.github.io/astronomy/lp/',
    legend: 'https://djlorenz.github.io/astronomy/lp/colors.html',
  };
}
