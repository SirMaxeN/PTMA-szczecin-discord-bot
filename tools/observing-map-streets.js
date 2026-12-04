import { VectorTile } from '@mapbox/vector-tile';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { PbfReader } from 'pbf';

const tileJson = 'https://tiles.openfreemap.org/planet';
const refreshAfter = 30 * 86400000;
const headers = { 'User-Agent': 'PTMA-Szczecin-Observing-Map/1.0' };
const roadClasses = new Set(['motorway', 'trunk', 'primary', 'secondary']);
const placeClasses = new Set(['city', 'town']);

function mercatorFraction({ lon, lat }) {
  return [(lon + 180) / 360, 0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI)];
}

async function request(url) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`OpenFreeMap returned HTTP ${response.status}.`);
  return response;
}

export async function readStreetMap(directory, sites, center) {
  const points = [center, ...sites].map(mercatorFraction);
  const min = [0, 1].map((axis) => Math.min(...points.map((point) => point[axis])));
  const max = [0, 1].map((axis) => Math.max(...points.map((point) => point[axis])));
  const span = Math.max(0.004, (max[0] - min[0]) * 1.4, (max[1] - min[1]) * 1.4);
  const zoom = Math.min(9, Math.floor(Math.log2(3 / span)));
  const count = 2 ** zoom;
  const axis = (index, edge) => Math.floor(((min[index] + max[index] + edge * span) * count) / 2);
  const cache = new URL('openfreemap-tiles/', directory);
  await mkdir(cache, { recursive: true });

  let template;
  const getTemplate = () => {
    template ??= (async () => {
      const { tiles } = await (await request(tileJson)).json();
      const url = tiles?.[0];
      if (!url?.startsWith(tileJson + '/')) throw new Error('Missing OpenFreeMap tile URL.');
      return url;
    })();
    return template;
  };

  async function getTile(x, y) {
    const file = new URL(`${zoom}-${x}-${y}.pbf`, cache);
    const previous = await readFile(file).catch(() => null);
    if (previous && Date.now() - (await stat(file)).mtimeMs < refreshAfter) return previous;
    try {
      const url = (await getTemplate())
        .replace('{z}', String(zoom))
        .replace('{x}', String(x))
        .replace('{y}', String(y));
      const bytes = Buffer.from(await (await request(url)).arrayBuffer());
      await writeFile(file, bytes);
      return bytes;
    } catch (error) {
      if (previous) return previous;
      throw error;
    }
  }

  const entries = [];
  for (let x = axis(0, -1); x <= axis(0, 1); x++) {
    for (let y = axis(1, -1); y <= axis(1, 1); y++) entries.push([x, y]);
  }
  const roads = [];
  const water = [];
  const places = new Map();
  for (let start = 0; start < entries.length; start += 4) {
    const batch = await Promise.all(
      entries.slice(start, start + 4).map(async ([x, y]) => {
        const tile = new VectorTile(new PbfReader(await getTile(x, y)));
        return { x, y, tile };
      }),
    );
    for (const { x, y, tile } of batch) {
      for (const [layerName, target, classes] of [
        ['water', water, null],
        ['transportation', roads, roadClasses],
      ]) {
        const layer = tile.layers[layerName];
        for (let index = 0; index < (layer?.length ?? 0); index++) {
          const feature = layer.feature(index);
          if (classes && !classes.has(feature.properties.class)) continue;
          target.push(feature.toGeoJSON(x, y, zoom).geometry);
        }
      }
      const layer = tile.layers.place;
      for (let index = 0; index < (layer?.length ?? 0); index++) {
        const feature = layer.feature(index);
        const { name, rank, class: kind } = feature.properties;
        if (!name || !placeClasses.has(kind)) continue;
        const { coordinates } = feature.toGeoJSON(x, y, zoom).geometry;
        places.set(name, { name, coordinates, rank: Number(rank) || 10 });
      }
    }
  }
  return { roads, water, places: [...places.values()].sort((a, b) => a.rank - b.rank) };
}
