import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';

const origin = 'https://tiles.openfreemap.org';
const day = 86400000;
// The style and TileJSON pin a dated tile version, so a month-old snapshot stays consistent.
const freshFor = 30 * day;
// Older copies remain a fallback while OpenFreeMap is unreachable, then they are pruned.
const keepFor = 60 * day;
const tilePaths = [
  [
    /^\/planet\/\d{8}_\d{6}_[a-z]{2}\/(\d{1,2})\/(\d{1,4})\/(\d{1,4})\.pbf$/,
    'application/x-protobuf',
  ],
  [/^\/natural_earth\/ne2sr\/(\d{1,2})\/(\d{1,4})\/(\d{1,4})\.png$/, 'image/png'],
];

function allowedTile(path) {
  for (const [pattern, type] of tilePaths) {
    const match = pattern.exec(path);
    if (!match) continue;
    const [, zoom, x, y] = match.map(Number);
    if (zoom > 13) return null;
    const size = 2 ** zoom;
    const column = (lon) => Math.floor(((lon + 180) * size) / 360);
    const row = (lat) =>
      Math.floor((0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI)) * size);
    // Europe, so members can pan beyond the 300 km circle.
    if (x >= column(-12) && x <= column(42) && y >= row(71) && y <= row(34)) return type;
  }
  return null;
}

function resource(path) {
  if (path === '/styles/dark' || path === '/planet') return ['application/json', 3600];
  if (/^\/sprites\/ofm_[\da-f]+\/ofm(?:@2x)?\.json$/.test(path))
    return ['application/json', 2592000];
  if (/^\/sprites\/ofm_[\da-f]+\/ofm(?:@2x)?\.png$/.test(path)) return ['image/png', 2592000];
  if (/^\/fonts\/[A-Za-z0-9,%+-]{1,120}\/\d{1,5}-\d{1,5}\.pbf$/.test(path))
    return ['application/x-protobuf', 2592000];
  const tile = allowedTile(path);
  return tile && [tile, 2592000];
}

export class ObservingBasemap {
  /**
   * Proxies OpenFreeMap resources for the map's own origin. With a cache directory,
   * resources fetched for real map views are kept on disk for 30 days. Nothing is
   * prefetched: the cache only holds what members have actually displayed.
   */
  constructor(fetchImpl = fetch, cacheDirectory = null) {
    Object.assign(this, { fetchImpl, cacheDirectory });
    this.pending = 0;
    this.prunedAt = 0;
  }

  async serve(path, send) {
    const match = resource(path);
    if (!match) return send(404, 'text/plain', 'Not found');
    const [type, maxAge] = match;
    const file = this.cacheFile(path);
    const cached = file && (await this.read(file));
    if (cached && Date.now() - cached.saved < freshFor)
      return send(200, type, cached.body, `public, max-age=${maxAge}`);
    if (this.pending >= 24) {
      if (cached) return send(200, type, cached.body, `public, max-age=${maxAge}`);
      return send(429, 'text/plain', 'Basemap busy');
    }
    this.pending++;
    try {
      const response = await this.fetchImpl(origin + path, {
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'PTMA-Szczecin-Observing-Map/1.0' },
      });
      if (!response.ok) throw new Error(`OpenFreeMap returned HTTP ${response.status}.`);
      const body = Buffer.from(await response.arrayBuffer());
      if (file) await this.write(file, body).catch(() => {});
      return send(200, type, body, `public, max-age=${maxAge}`);
    } catch {
      if (cached) return send(200, type, cached.body, `public, max-age=${maxAge}`);
      return send(503, 'text/plain', 'Basemap unavailable');
    } finally {
      this.pending--;
      this.prune();
    }
  }

  cacheFile(path) {
    return this.cacheDirectory
      ? new URL(createHash('sha256').update(path).digest('hex'), this.cacheDirectory)
      : null;
  }

  /** True when a fresh copy of the resource is already on disk. */
  async isFresh(path) {
    const cached = await this.read(this.cacheFile(path));
    return Boolean(cached && Date.now() - cached.saved < freshFor);
  }

  async read(file) {
    if (!file) return null;
    try {
      const [body, info] = await Promise.all([readFile(file), stat(file)]);
      return { body, saved: info.mtimeMs };
    } catch {
      return null;
    }
  }

  async write(file, body) {
    await mkdir(this.cacheDirectory, { recursive: true });
    const temporary = new URL(`${file.pathname.split('/').pop()}.${process.pid}.tmp`, file);
    await writeFile(temporary, body);
    await rename(temporary, file);
  }

  /** Removes copies older than the fallback period, at most once a day. */
  prune() {
    if (!this.cacheDirectory || Date.now() - this.prunedAt < day) return;
    this.prunedAt = Date.now();
    (async () => {
      for (const name of await readdir(this.cacheDirectory)) {
        const file = new URL(name, this.cacheDirectory);
        const { mtimeMs } = await stat(file);
        if (Date.now() - mtimeMs >= keepFor) await unlink(file);
      }
    })().catch(() => {});
  }
}
