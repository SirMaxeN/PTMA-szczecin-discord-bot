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
        const name = `tile_${resolution}_${x}_${y}.png`;
        const file = new URL(name, cache);
        let bytes;
        try {
          bytes = await readFile(file);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          const response = await fetch(new URL(name, atlas), {
            signal: AbortSignal.timeout(20000),
          });
          if (!response.ok) throw new Error(`The light atlas returned HTTP ${response.status}.`);
          bytes = Buffer.from(await response.arrayBuffer());
          await writeFile(file, bytes);
        }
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
