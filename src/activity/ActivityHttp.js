import { readFileSync, statSync } from 'node:fs';
import { CameraCatalog } from './CameraCatalog.js';

const assetRoot = new URL('../../public/activity/', import.meta.url);
const assets = new Map([
  ['', ['index.html', 'text/html; charset=utf-8']],
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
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
  }) {
    Object.assign(this, { applicationId, streamPath, enabled, assetDirectory, bannerFile });
    this.catalog = new CameraCatalog({ camerasFile, streamPath });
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
    const suffix = path.slice(prefix.length);
    if (suffix === '') {
      response.writeHead(308, { Location: `${prefix}/`, 'Cache-Control': 'no-store' });
      response.end();
      return true;
    }
    if (suffix === '/config.json') {
      let cameras;
      try {
        cameras = this.catalog.list();
      } catch {
        this.send(
          response,
          503,
          'application/json',
          JSON.stringify({ error: 'Activity cameras are not configured' }),
        );
        return true;
      }
      this.send(
        response,
        200,
        'application/json; charset=utf-8',
        JSON.stringify({
          applicationId: this.applicationId,
          cameras,
          enabled: this.enabled,
        }),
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
