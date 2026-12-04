import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { ForecastActivity } from '../src/activity/ForecastActivity.js';
import { DarkSkySites } from '../src/activity/DarkSkySites.js';
import { Database } from '../src/storage/Database.js';
import { fileURLToPath } from 'node:url';
import { renderObservingMapCard } from '../src/discord/messages/observingMapCard.js';
import { withForecastGuide } from '../scripts/forecast-guide.js';
import { mapSample } from './observing-map-data.js';
import { readLightOverlay } from './observing-map-light.js';
import { readStreetMap } from './observing-map-streets.js';

const root = new URL('../', import.meta.url);
const directory = new URL('local-artifacts/observing-map/', root);
await mkdir(directory, { recursive: true });

const refreshInterval = 3 * 3600000;
let current;
let pending;
const light = await readLightOverlay(directory).catch((error) => {
  console.error('Light atlas unavailable:', error.message);
  return null;
});
async function overview() {
  const now = new Date();
  const slot = Math.floor(now.getTime() / refreshInterval);
  if (current?.slot === slot) return current;
  pending ??= (async () => {
    const { data, sources } = await mapSample(directory, now);
    const streets = await readStreetMap(directory, data.sites, data.center).catch((error) => {
      console.error('Street tiles unavailable:', error.message);
      return null;
    });
    const png = await renderObservingMapCard(data, light, streets);
    await writeFile(new URL('night-card.png', directory), png);
    current = {
      slot,
      data: {
        ...data,
        light: light && {
          bounds: light.bounds,
          credit: light.credit,
          legend: light.legend,
          source: light.source,
        },
      },
      png,
      forecasts: new Map([...sources].map(([id, source]) => [id, new ForecastActivity(source)])),
    };
    return current;
  })().finally(() => {
    pending = null;
  });
  return pending;
}

await overview();
if (process.argv.includes('--card-only')) {
  console.log('Generated local-artifacts/observing-map/night-card.png');
  process.exit(0);
}

const view = new URL('activity/forecast/', root);
const map = new URL('activity/observing-map/', root);
const leaflet = new URL('node_modules/leaflet/dist/', root);
const maplibre = new URL('node_modules/maplibre-gl/dist/', root);
const text = 'text/html; charset=utf-8';
const css = 'text/css; charset=utf-8';
const js = 'text/javascript; charset=utf-8';
const json = 'application/json; charset=utf-8';
const png = 'image/png';
const mapPage = new URL('index.html', map);
const cardPage = await readFile(new URL('card.html', map));
const forecastPage = withForecastGuide(await readFile(new URL('index.html', view), 'utf8'));
const files = new Map([
  ['/map.js', [new URL('map.js', map), js]],
  ['/weather-field.js', [new URL('weather-field.js', map), js]],
  ['/styles.css', [new URL('styles.css', map), css]],
  ['/vendor/leaflet.mjs', [new URL('leaflet-src.esm.js', leaflet), js]],
  ['/leaflet.css', [new URL('leaflet.css', leaflet), css]],
  ['/maplibre-gl.css', [new URL('maplibre-gl.css', maplibre), css]],
  ...['maplibre-gl.mjs', 'maplibre-gl-shared.mjs', 'maplibre-gl-worker.mjs'].map((file) => [
    `/vendor/${file}`,
    [new URL(file, maplibre), js],
  ]),
  [
    '/vendor/leaflet-maplibre-gl.mjs',
    [new URL('node_modules/@maplibre/maplibre-gl-leaflet/dist/leaflet-maplibre-gl.mjs', root), js],
  ],
]);
const forecastFiles = new Map([
  ['styles.css', css],
  ['live.js', js],
  ['timeline.js', js],
]);
const sqm = process.env.DARKSKYSITES_API_KEY?.trim()
  ? new DarkSkySites(
      new Database(fileURLToPath(new URL('sky-brightness.sqlite', directory))),
      process.env.DARKSKYSITES_API_KEY,
    )
  : null;
if (sqm) {
  const refreshBrightness = () =>
    sqm
      .refresh(async () => {
        const { data } = await overview();
        return [...data.sites, ...data.regions];
      })
      .catch((error) => console.error('Sky brightness preview update failed.', error.message));
  void refreshBrightness();
  setInterval(refreshBrightness, 3600000).unref();
}
function send(response, status, type, content, cacheControl = 'no-store') {
  response.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(content);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  const path = url.pathname;
  try {
    if (path === '/') return send(response, 200, text, cardPage);
    if (path === '/activity/') return send(response, 200, text, await readFile(mapPage));
    if (files.has(path)) {
      const [file, type] = files.get(path);
      return send(response, 200, type, await readFile(file));
    }
    if (path === '/map.json') {
      const { data } = await overview();
      const sqmReadings = sqm?.readings([...data.regions, ...data.sites]) ?? {};
      return send(response, 200, json, JSON.stringify({ ...data, sqm: Boolean(sqm), sqmReadings }));
    }
    if (path === '/night-card.png') return send(response, 200, png, (await overview()).png);
    if (path === '/light.png' && light)
      return send(response, 200, png, light.image, 'public, max-age=2592000');
    if (path === '/sqm.json' && sqm) {
      const { data } = await overview();
      const id = url.searchParams.get('id');
      const target =
        data.sites.find((site) => site.id === id) ??
        data.regions.find((region) => region.id === id);
      if (target) return send(response, 200, json, JSON.stringify(sqm.cached(target)));
    }
    const match = /^\/forecast\/(region-(?:75-[-\d]+|ptma-[\da-f]{12}))\/([a-z.]+)?$/.exec(path);
    if (match) {
      const [, id, asset] = match;
      const forecast = (await overview()).forecasts.get(id);
      if (forecast) {
        if (!asset) return send(response, 200, text, forecastPage);
        if (forecastFiles.has(asset))
          return send(
            response,
            200,
            forecastFiles.get(asset),
            await readFile(new URL(asset, view)),
          );
        if (asset === 'data.json') {
          const { metadata } = await forecast.snapshot();
          return send(
            response,
            200,
            json,
            JSON.stringify({ ...metadata, statusLabel: 'Tryb testowy · dane przykładowe' }),
          );
        }
        const key = /^(labels|timeline|legends)\.png$/.exec(asset)?.[1];
        const image = key && forecast.image(url.searchParams.get('v'), key);
        if (image) return send(response, 200, png, image);
      }
    }
    send(response, 404, 'text/plain', 'Not found');
  } catch (error) {
    console.error(error.message);
    send(response, 503, 'text/plain', 'Observing map unavailable');
  }
});
server.listen(4174, '127.0.0.1', () =>
  console.log('Observing map preview: http://127.0.0.1:4174/'),
);
