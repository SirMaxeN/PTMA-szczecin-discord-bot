import { readFileSync, statSync } from 'node:fs';
import { CameraCatalog } from './CameraCatalog.js';
import { ObservingMapHttp } from './ObservingMapHttp.js';

const assetRoot = new URL('../../public/activity/', import.meta.url);
const assets = new Map([
  ['', ['index.html', 'text/html; charset=utf-8']],
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/forecast/', ['forecast/index.html', 'text/html; charset=utf-8']],
  ['/forecast/timeline.js', ['forecast/timeline.js', 'text/javascript; charset=utf-8']],
  ['/forecast/live.js', ['forecast/live.js', 'text/javascript; charset=utf-8']],
  ['/forecast/styles.css', ['forecast/styles.css', 'text/css; charset=utf-8']],
]);

export class ActivityHttp {
  constructor({
    applicationId,
    basePath = '',
    streamPath,
    camerasFile,
    bannerFile,
    enabled = false,
    assetDirectory = assetRoot,
    forecast,
    forecastChannel,
    observingMap,
    activityView,
  }) {
    Object.assign(this, { applicationId, streamPath, enabled, assetDirectory, bannerFile });
    this.catalog = new CameraCatalog({ camerasFile, streamPath });
    this.forecast = forecast;
    this.forecastChannel = forecastChannel;
    this.observing = observingMap
      ? new ObservingMapHttp(observingMap, assetDirectory, applicationId)
      : null;
    this.activityView = activityView;
    this.prefixes = [`${basePath.replace(/\/$/, '')}/activity`, '/activity'];
  }
  async handle(request, response) {
    const path = request.url.split('?')[0];
    const prefix = this.prefixes.find((prefix) => path === prefix || path.startsWith(`${prefix}/`));
    if (!prefix) return false;
    if (!['GET', 'HEAD'].includes(request.method)) {
      this.send(response, 405, 'text/plain', 'Method not allowed');
      return true;
    }
    const suffix = path.slice(prefix.length).replace(/^\/forecast\/v-[a-f0-9]{16}\//, '/forecast/');
    const query = new URLSearchParams(request.url.split('?')[1]);
    if (this.observing && (suffix === '/observing-map' || suffix.startsWith('/observing-map/')))
      return this.observing.handle(request, response, suffix, query, prefix);
    if (suffix === '') {
      response.writeHead(308, { Location: `${prefix}/`, 'Cache-Control': 'no-store' });
      response.end();
      return true;
    }
    if (path === `${prefix}/forecast/`) {
      try {
        const version = readFileSync(new URL('forecast/version.txt', this.assetDirectory), 'utf8');
        if (/^[a-f0-9]{16}$/.test(version)) {
          response.writeHead(308, { Location: `./v-${version}/`, 'Cache-Control': 'no-store' });
          response.end();
          return true;
        }
      } catch {
        // The unversioned address serves development builds that omit the manifest.
      }
    }
    if (suffix === '/config.json') {
      const channel = query.get('channel');
      const view = this.observing && this.activityView?.(channel);
      const map = !!(
        this.observing &&
        (view === 'map' || query.get('mode') === 'ptma-observing-map')
      );
      const forecast = !!(
        this.forecast &&
        !map &&
        (view === 'forecast' || (!view && channel && channel === this.forecastChannel?.()))
      );
      let cameras = [];
      try {
        if (!forecast && !map) cameras = this.catalog.list();
      } catch {
        if (!forecast && !map) {
          this.send(
            response,
            503,
            'application/json',
            JSON.stringify({ error: 'Activity cameras are not configured' }),
          );
          return true;
        }
      }
      this.send(
        response,
        200,
        'application/json; charset=utf-8',
        JSON.stringify({
          applicationId: this.applicationId,
          cameras,
          enabled: this.enabled,
          ...(forecast ? { forecast: true } : {}),
          ...(map ? { map: true } : {}),
        }),
        request.method === 'HEAD',
      );
      return true;
    }
    if (suffix === '/forecast/data.json' && this.enabled && this.forecast) {
      try {
        const { metadata } = await this.forecast.snapshot();
        this.send(
          response,
          200,
          'application/json; charset=utf-8',
          JSON.stringify(metadata),
          request.method === 'HEAD',
        );
      } catch {
        this.send(response, 503, 'application/json', '{}', request.method === 'HEAD');
      }
      return true;
    }
    const forecastImage = /^\/forecast\/(labels|timeline|legends)\.png$/.exec(suffix);
    if (forecastImage && this.enabled && this.forecast) {
      const image = this.forecast.image(query.get('v'), forecastImage[1]);
      this.send(
        response,
        image ? 200 : 404,
        image ? 'image/png' : 'text/plain',
        image ?? 'Not found',
        request.method === 'HEAD',
      );
      return true;
    }
    const asset = assets.get(suffix);
    if (suffix === '/panel-banner.png' && this.bannerFile) {
      try {
        if (statSync(this.bannerFile).size > 8 * 1024 * 1024)
          throw new Error('Banner is too large');
        const bytes = readFileSync(this.bannerFile);
        if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
          throw new Error('Invalid PNG');
        this.send(response, 200, 'image/png', bytes, request.method === 'HEAD');
      } catch {
        this.send(response, 503, 'text/plain', 'Banner unavailable');
      }
      return true;
    }
    if (!asset) {
      this.send(response, 404, 'text/plain', 'Not found');
      return true;
    }
    try {
      const bytes = readFileSync(new URL(asset[0], this.assetDirectory));
      this.send(response, 200, asset[1], bytes, request.method === 'HEAD');
    } catch {
      this.send(response, 503, 'text/plain', 'Activity assets have not been built');
    }
    return true;
  }
  send(response, status, contentType, body, head = false) {
    response.writeHead(status, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'none'",
    });
    response.end(head ? undefined : body);
  }
}
