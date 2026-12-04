const origin = 'https://tiles.openfreemap.org';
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
    if (x >= column(7) && x <= column(24) && y >= row(58) && y <= row(48)) return type;
  }
  return null;
}

function resource(path) {
  if (path === '/styles/dark' || path === '/planet') return ['application/json', 3600];
  if (/^\/sprites\/ofm_[\da-f]+\/ofm(?:@2x)?\.json$/.test(path)) return ['application/json', 86400];
  if (/^\/sprites\/ofm_[\da-f]+\/ofm(?:@2x)?\.png$/.test(path)) return ['image/png', 86400];
  if (/^\/fonts\/[A-Za-z0-9,%+-]{1,120}\/\d{1,5}-\d{1,5}\.pbf$/.test(path))
    return ['application/x-protobuf', 86400];
  const tile = allowedTile(path);
  return tile && [tile, 86400];
}

export class ObservingBasemap {
  constructor(fetchImpl = fetch) {
    this.fetchImpl = fetchImpl;
    this.pending = 0;
  }

  async serve(path, send) {
    const match = resource(path);
    if (!match) return send(404, 'text/plain', 'Not found');
    if (this.pending >= 24) return send(429, 'text/plain', 'Basemap busy');
    const [type, maxAge] = match;
    this.pending++;
    try {
      const response = await this.fetchImpl(origin + path, {
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'PTMA-Szczecin-Observing-Map/1.0' },
      });
      if (!response.ok) return send(503, 'text/plain', 'Basemap unavailable');
      const body = Buffer.from(await response.arrayBuffer());
      return send(200, type, body, `public, max-age=${maxAge}`);
    } finally {
      this.pending--;
    }
  }
}
