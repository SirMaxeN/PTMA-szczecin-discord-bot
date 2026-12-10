import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { ObservingBasemap } from './ObservingBasemap.js';
import { readLightTile } from '../../tools/observing-map-light.js';

const assets = new Map([
  ['/', ['observing-map/index.html', 'text/html']],
  ['/map.js', ['observing-map/map.js', 'text/javascript']],
  ['/weather-field.js', ['observing-map/weather-field.js', 'text/javascript']],
  ...['styles.css', 'leaflet.css', 'maplibre-gl.css'].map((name) => [
    `/${name}`,
    [`observing-map/${name}`, 'text/css'],
  ]),
  ...[
    'leaflet',
    'leaflet-maplibre-gl',
    'maplibre-gl',
    'maplibre-gl-shared',
    'maplibre-gl-worker',
  ].map((name) => [`/vendor/${name}.mjs`, [`observing-map/vendor/${name}.mjs`, 'text/javascript']]),
]);
const detailFiles = new Map([
  ['', ['forecast/index.html', 'text/html']],
  ['live.js', ['forecast/live.js', 'text/javascript']],
  ['timeline.js', ['forecast/timeline.js', 'text/javascript']],
  ['styles.css', ['forecast/styles.css', 'text/css']],
]);
const json = 'application/json';
const png = 'image/png';

export class ObservingMapHttp {
  constructor(map, directory, applicationId) {
    Object.assign(this, { map, directory, applicationId });
    this.basemap = new ObservingBasemap(
      fetch,
      map.directory ? new URL('basemap-cache/', map.directory) : null,
    );
  }

  async handle(request, response, suffix, query, prefix) {
    let path = suffix.slice('/observing-map'.length);
    if (path === '' || path === '/') {
      response.writeHead(302, {
        Location: `https://discord.com/activities/${this.applicationId}?custom_id=ptma-observing-map`,
        'Cache-Control': 'no-store',
      });
      response.end();
      return true;
    }
    if (path.startsWith('/view/')) path = path.slice('/view'.length);
    else if (path !== '/night-card.png') {
      response.writeHead(404, { 'Cache-Control': 'no-store' });
      response.end();
      return true;
    }
    const send = (status, type, body, cache = 'no-store') => {
      response.writeHead(status, {
        'Content-Type': type.startsWith('text/') ? type + '; charset=utf-8' : type,
        'Cache-Control': cache,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'none'",
      });
      response.end(request.method === 'HEAD' ? undefined : body);
      return true;
    };
    const serve = async ([file, type]) =>
      send(200, type, await readFile(new URL(file, this.directory)));
    try {
      if (assets.has(path)) return await serve(assets.get(path));
      if (path.startsWith('/basemap/'))
        return await this.basemap.serve(path.slice('/basemap'.length), send);
      const lightTile = /^\/light\/([3-6])\/(\d{1,3})\/(\d{1,3})\.png$/.exec(path);
      if (lightTile) {
        const [level, x, y] = lightTile.slice(1).map(Number);
        const bytes = await readLightTile(this.map.directory, level, x, y);
        return bytes
          ? send(200, png, bytes, 'public, max-age=2592000')
          : send(404, 'text/plain', 'Not found');
      }
      const forecast = /^\/forecast\/(region-(?:75-[-\d]+|ptma-[\da-f]{12}))\/([a-z.]+)?$/.exec(
        path,
      );
      if (!forecast && !['/map.json', '/night-card.png', '/light.png', '/sqm.json'].includes(path))
        return send(404, 'text/plain', 'Not found');
      const { data, png: card, forecasts } = await this.map.overview();
      if (path === '/map.json') {
        const sqmReadings = this.map.sqm?.readings([...data.regions, ...data.sites]) ?? {};
        const sqmVersion = createHash('sha256')
          .update(JSON.stringify(sqmReadings))
          .digest('hex')
          .slice(0, 16);
        return query.get('since') === String(data.updated) &&
          query.get('clock') === String(data.clock) &&
          query.get('sqm') === sqmVersion
          ? send(204, json)
          : send(200, json, JSON.stringify({ ...data, sqmReadings, sqmVersion }));
      }
      if (path === '/night-card.png') return send(200, png, card);
      if (path === '/light.png' && this.map.light)
        return send(200, png, this.map.light.image, 'public, max-age=2592000');
      if (path === '/sqm.json' && this.map.sqm) {
        const id = query.get('id');
        const target =
          data.sites.find((site) => site.id === id) ??
          data.regions.find((region) => region.id === id);
        if (target) return send(200, json, JSON.stringify(this.map.sqm.cached(target)));
      }
      if (forecast) {
        const timeline = forecasts.get(forecast[1]);
        const name = forecast[2] ?? '';
        if (timeline && detailFiles.has(name)) return await serve(detailFiles.get(name));
        if (timeline && name === 'data.json') {
          const { metadata } = await timeline.snapshot();
          return send(
            200,
            json,
            JSON.stringify({ ...metadata, statusLabel: 'Prognoza regionalna · Open-Meteo' }),
          );
        }
        const image = name.match(/^(labels|timeline|legends)\.png$/)?.[1];
        const bytes = image && timeline?.image(query.get('v'), image);
        if (bytes) return send(200, png, bytes);
      }
      return send(404, 'text/plain', 'Not found');
    } catch (error) {
      console.error('Observing map request failed.', error.name);
      return send(503, 'text/plain', 'Observing map unavailable');
    }
  }
}
