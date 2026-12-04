// Downloads the OpenFreeMap resources used by the observing map into the server's
// basemap cache, so members do not wait for tiles on first view. Run it manually:
//   node --env-file-if-exists=.env scripts/prefetch-basemap.js [--max-zoom 11]
// OpenFreeMap allows user-started offline downloads of at most 3,000 tiles and 50 MB
// each, with at most four parallel requests and an identifying User-Agent. The tiles
// are therefore fetched in downloads that respect those limits.
import { resolve, sep } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { ObservingBasemap } from '../src/activity/ObservingBasemap.js';
import { center, radiusKm } from '../src/activity/observingMap.js';
import { lightResolutions, lightTileRange, readLightTile } from '../tools/observing-map-light.js';

const maxTiles = 3000;
const maxBytes = 50 * 1024 * 1024;
const parallel = 4;
// Leaflet zoom 12 is MapLibre zoom 11 with 512 px vector tiles.
const zoomArgument = process.argv.indexOf('--max-zoom');
const maxZoom = zoomArgument > 0 ? Number(process.argv[zoomArgument + 1]) : 11;
if (!Number.isInteger(maxZoom) || maxZoom < 0 || maxZoom > 13)
  throw new Error('Invalid --max-zoom.');

const directory = resolve(process.env.OBSERVING_MAP_DIRECTORY || './data/observing-map');
const cache = pathToFileURL(resolve(directory, 'basemap-cache') + sep);
const basemap = new ObservingBasemap(fetch, cache);

let bytes = 0;
const fetchPath = (path) =>
  basemap.serve(path, (status, type, body) => {
    if (status !== 200) throw new Error(`${path} returned ${status}.`);
    bytes += body?.length ?? 0;
    return body;
  });

const json = async (path) => JSON.parse(String(await fetchPath(path)));
const style = await json('/styles/dark');
const tileJson = await json('/planet');
const template = tileJson.tiles[0].replace('https://tiles.openfreemap.org', '');
const sprite = new URL(style.sprite).pathname;
const extras = [];
for (const suffix of ['.json', '.png', '@2x.json', '@2x.png']) extras.push(sprite + suffix);
const fonts = new Set();
for (const layer of style.layers)
  for (const font of layer.layout?.['text-font'] ?? []) fonts.add(font);
for (const font of fonts)
  for (const range of ['0-255', '256-511', '8192-8447'])
    extras.push(`/fonts/${encodeURIComponent(font)}/${range}.pbf`);
for (const path of extras) await fetchPath(path).catch(() => {});

function distanceKm(lat, lon) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((lat - center.lat) * rad) / 2) ** 2 +
    Math.cos(center.lat * rad) *
      Math.cos(lat * rad) *
      Math.sin(((lon - center.lon) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
const lonOf = (x, n) => (x / n) * 360 - 180;
const latOf = (y, n) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
const tiles = [];
for (let z = 0; z <= maxZoom; z++) {
  const n = 2 ** z;
  const column = (lon) => Math.floor(((lon + 180) / 360) * n);
  const row = (lat) =>
    Math.floor((0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI)) * n);
  for (let x = column(7); x <= column(24); x++)
    for (let y = row(58); y <= row(48); y++) {
      // Nearest point of the tile to the map centre decides whether it is visible.
      const lat = Math.min(Math.max(center.lat, latOf(y + 1, n)), latOf(y, n));
      const lon = Math.min(Math.max(center.lon, lonOf(x, n)), lonOf(x + 1, n));
      if (distanceKm(lat, lon) <= radiusKm)
        tiles.push(template.replace('{z}', z).replace('{x}', x).replace('{y}', y));
    }
}

const missing = [];
for (const path of tiles) if (!(await basemap.isFresh(path))) missing.push(path);
console.log(`${tiles.length} tiles up to zoom ${maxZoom}; ${missing.length} to download.`);
let download = 1;
let count = 0;
let failed = 0;
bytes = 0;
for (let start = 0; start < missing.length; start += parallel) {
  if (count + parallel > maxTiles || bytes >= maxBytes) {
    console.log(
      `Download ${download} complete: ${count} tiles, ${(bytes / 1048576).toFixed(1)} MB.`,
    );
    download++;
    count = 0;
    bytes = 0;
    await wait(30000);
  }
  const results = await Promise.allSettled(missing.slice(start, start + parallel).map(fetchPath));
  count += results.length;
  failed += results.filter(({ status }) => status === 'rejected').length;
}
console.log(`Download ${download} complete: ${count} tiles, ${(bytes / 1048576).toFixed(1)} MB.`);
// The light atlas for the wider European view is stored once in the versioned atlas cache.
const atlasTiles = [];
for (const level of lightResolutions) {
  const range = lightTileRange(level);
  for (let x = range.x[0]; x <= range.x[1]; x++)
    for (let y = range.y[0]; y <= range.y[1]; y++) atlasTiles.push([level, x, y]);
}
for (let start = 0; start < atlasTiles.length; start += parallel) {
  const results = await Promise.allSettled(
    atlasTiles
      .slice(start, start + parallel)
      .map(([level, x, y]) => readLightTile(pathToFileURL(directory + sep), level, x, y)),
  );
  failed += results.filter(({ status }) => status === 'rejected').length;
}
console.log(`Light atlas: ${atlasTiles.length} tiles for the European view.`);
if (failed) {
  console.error(`${failed} tiles failed; run the script again to retry them.`);
  process.exitCode = 1;
}
