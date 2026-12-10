import assert from 'node:assert/strict';
import test from 'node:test';
import { DarkSkySites } from '../src/activity/DarkSkySites.js';
import { ObservingMapPosts } from '../src/discord/ObservingMapPosts.js';
import { Database } from '../src/storage/Database.js';
import { Commands } from '../src/discord/Commands.js';
import { ActivityHttp } from '../src/activity/ActivityHttp.js';
import { ObservingBasemap } from '../src/activity/ObservingBasemap.js';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { nightSummary } from '../tools/observing-map-data.js';
import {
  containsLocation,
  forecastGrid,
  nearestRegion,
  toKilometers,
  toLocation,
} from '../src/activity/observingMap.js';

test('the 75 km cells cover the 300 km disk and a point selects its own cell', () => {
  const cells = forecastGrid(75);
  assert.equal(cells.length, 49);
  for (const cell of cells) {
    assert.ok(containsLocation(cell.geometry, cell));
    for (const [lon, lat] of cell.geometry.coordinates[0]) {
      assert.ok(Math.hypot(...toKilometers({ lat, lon })) <= 300.00001);
    }
  }
  for (const point of [
    [240, 171],
    [-132, -260],
    [50, 15],
    [199, -213],
  ]) {
    const location = toLocation(point);
    assert.ok(containsLocation(nearestRegion(location, cells).geometry, location));
  }
  assert.equal(nearestRegion(toLocation([304, 0]), cells), null);
});

test('map colors switch to the next window or the remaining score after expiry', () => {
  const start = Date.parse('2026-12-08T22:00:00+01:00');
  const hour = 3600;
  const clock = (offset) => new Date(start + offset * 1000);
  const night = {
    start: start / 1000,
    end: start / 1000 + 7 * hour,
    hours: [5, 5, 2, 4, 4, 1, 1].map((score, i) => ({ time: start / 1000 + i * hour, score })),
  };
  assert.equal(nightSummary(night, clock(2 * hour - 1)).label, '23:00–00:00');
  assert.deepEqual(nightSummary(night, clock(2 * hour)), {
    type: 'window',
    label: '01:00–03:00',
    score: 4,
  });
  assert.deepEqual(nightSummary(night, clock(5 * hour)), {
    type: 'score',
    label: '1/5',
    score: 1,
  });
  assert.deepEqual(nightSummary(night, clock(7 * hour)), {
    type: 'daylight',
    score: null,
    label: 'Po wschodzie',
  });
  const nearSunrise = {
    ...night,
    end: night.end + 300,
    hours: [...night.hours, { time: night.end, score: 5 }],
  };
  assert.deepEqual(nightSummary(nearSunrise, clock(7 * hour)), {
    type: 'score',
    score: 5,
    label: '5/5',
  });
  const missingNextNight = { ...night, hours: [], previousSunrise: night.start - hour };
  assert.equal(nightSummary(missingNextNight, clock(-30 * 60)).type, 'daylight');
  assert.equal(nightSummary(missingNextNight, clock(0)).label, 'Brak danych');
});

test('DarkSkySites preloads unique points once and serves them from SQLite without the key', async () => {
  const entries = new Map();
  let allowed = true;
  let calls = 0;
  const database = {
    weatherCache: (key) => entries.get(key),
    acquire(name, owner, ttl) {
      assert.equal(name, 'darkskysites:refresh');
      assert.ok(owner);
      assert.equal(ttl, 3600000);
      const acquired = allowed;
      allowed = false;
      return acquired;
    },
    saveWeatherCache(key, body) {
      assert.doesNotMatch(key + body, /fake-api-key/);
      entries.set(key, { fetched: Date.now(), body });
    },
  };
  const service = new DarkSkySites(database, 'fake-api-key', async (url, options) => {
    calls += 1;
    assert.equal(url.searchParams.get('lat'), '53.42000');
    assert.equal(options.headers['x-api-key'], 'fake-api-key');
    return Response.json({ sqm: 18.3, dataset: { month: 10, year: 2026 } });
  });
  const point = { id: 'site-one', lat: 53.42, lon: 14.55 };
  const outline = { ...point, id: 'region-one' };
  const loadCatalog = async () => [point, outline];
  assert.deepEqual(service.readings([point, outline]), {});
  await Promise.all([service.refresh(loadCatalog), service.refresh(loadCatalog)]);
  assert.equal(service.cached(point).sqm, 18.3);
  assert.equal(service.cached(point).month, 10);
  assert.deepEqual(service.readings([point, outline]), {
    'site-one': { sqm: 18.3, year: 2026, month: 10, stale: false },
    'region-one': { sqm: 18.3, year: 2026, month: 10, stale: false },
  });
  allowed = true;
  await service.refresh(loadCatalog);
  assert.equal(calls, 1);
});

test('DarkSkySites honors provider backoff and continues to display saved readings', async () => {
  const database = new Database(':memory:');
  try {
    const saved = { id: 'saved', lat: 53.42, lon: 14.55 };
    const missing = { ...saved, id: 'missing', lat: 53.41 };
    database.saveWeatherCache(
      'https://darkskysites.com/api/sqm?lat=53.42000&lng=14.55000',
      JSON.stringify({ sqm: 21, year: 2026, month: 10 }),
    );
    let calls = 0;
    const service = new DarkSkySites(database, 'fake-key', async () => {
      calls++;
      return Response.json({ retryAfterSeconds: 86400 }, { status: 429 });
    });
    const loadCatalog = async () => [saved, missing];
    await service.refresh(loadCatalog);
    await service.refresh(loadCatalog);
    assert.ok(
      Number(database.weatherCache('darkskysites:retry-after').body) > Date.now() + 3600000,
    );
    assert.equal(calls, 1);
    assert.equal(service.cached(saved).sqm, 21);
    assert.equal(service.cached(missing), null);
  } finally {
    database.close();
  }
});

test('map setup inherits the weather channel and the publisher edits one production card', async () => {
  const database = new Database(':memory:');
  const guild = '123';
  const calls = [];
  const cacheModes = [];
  let timestamp = 0;
  const discord = {
    nonce: () => 'map-post',
    request: async (route, method, payload, files) => {
      calls.push({ route, method, payload, files });
      return { id: '98' };
    },
  };
  const map = {
    async overview(_now, _weatherFetchedAt, cacheOnly) {
      cacheModes.push(cacheOnly);
      return { data: { updated: timestamp, sample: false }, png: Buffer.from('png') };
    },
  };
  const publisher = new ObservingMapPosts(database, discord, map);
  const command = new Commands(database, {}, discord, guild, null, null, undefined, publisher);
  const interaction = (action) => ({
    type: 3,
    guild_id: guild,
    member: { user: { id: '42' }, permissions: '8' },
    data: { custom_id: `setup:42:${action}` },
  });
  try {
    database.configureWeatherPost(guild, { channel: '456' });
    const setup = await command.handle(interaction('map'));
    assert.match(setup.data.content, /<#456>.*wspólny z prognozą/);
    await publisher.run(new Date(timestamp));
    assert.equal(calls.length, 0);
    await command.handle(interaction('map-on'));
    await publisher.run(new Date(timestamp));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].route, 'channels/456/messages');
    assert.equal(calls[0].payload.flags, 4096);
    assert.deepEqual(calls[0].payload.allowed_mentions, { parse: [] });
    const button = calls[0].payload.components[0].components[0];
    assert.equal(button.custom_id, 'observing-map:open');
    assert.equal(button.label, 'Otwórz interaktywną mapę obserwacyjną');
    assert.equal(button.style, 1);
    assert.equal(button.url, undefined);
    await publisher.run(new Date(timestamp + 60000));
    assert.equal(calls.length, 1);
    await publisher.run(new Date(3600000));
    assert.equal(calls[1].method, 'PATCH');
    assert.deepEqual(cacheModes, [false, true]);
    timestamp = 3 * 3600000;
    await publisher.run(new Date(timestamp));
    assert.equal(calls[2].method, 'PATCH');
    assert.equal(calls[2].route, 'channels/456/messages/98');
    assert.deepEqual(cacheModes, [false, true, false]);
    await command.handle(interaction('map-off'));
    timestamp *= 2;
    await publisher.run(new Date(timestamp));
    assert.equal(calls.length, 3);
  } finally {
    database.close();
  }
});

test('the night card opens the map Activity independently from the forecast in the same channel', async (t) => {
  const previous = process.env.ACTIVITY_ENABLED;
  process.env.ACTIVITY_ENABLED = 'true';
  t.after(() => {
    if (previous === undefined) delete process.env.ACTIVITY_ENABLED;
    else process.env.ACTIVITY_ENABLED = previous;
  });
  const database = new Database(':memory:');
  t.after(() => database.close());
  database.configureWeatherPost('123', { channel: '456' });
  database.configureMapPost('123', { enabled: 1 });
  database.saveMapPostState('123', { id: '98', channel: '456' });
  const forecast = {};
  const map = {};
  const commands = new Commands(database, {}, {}, '123', null, forecast, undefined, { map });
  const base = {
    type: 3,
    guild_id: '123',
    channel_id: '456',
    application_id: '789',
    member: { user: { id: '42' } },
    message: { id: '98', author: { id: '789', bot: true } },
  };
  const request = (custom_id, overrides = {}) =>
    commands.handle({ ...base, data: { custom_id }, ...overrides });
  const activity = new ActivityHttp({
    applicationId: '789',
    enabled: true,
    forecast,
    observingMap: map,
    streamPath: '/camera/index.m3u8',
    forecastChannel: () => '456',
    activityView: (channel) => database.activityView(channel),
  });
  const server = createServer((req, res) => activity.handle(req, res));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/activity/`;
  const config = async () => (await fetch(url + 'config.json?channel=456')).json();
  assert.equal((await config()).forecast, true);
  assert.equal((await request('observing-map:open', { guild_id: '999' })).type, 4);
  assert.deepEqual(await request('observing-map:open'), { type: 12 });
  assert.equal((await config()).map, true);
  assert.deepEqual(await request('sky:timeline'), { type: 12 });
  assert.equal((await config()).forecast, true);
  assert.deepEqual(await request('allsky:open'), { type: 12 });
  assert.equal((await config()).forecast, undefined);
  const legacy = await fetch(url + 'observing-map/', { redirect: 'manual' });
  assert.equal(
    legacy.headers.get('location'),
    'https://discord.com/activities/789?custom_id=ptma-observing-map',
  );
  const deepLink = await (
    await fetch(url + 'config.json?channel=456&mode=ptma-observing-map')
  ).json();
  assert.equal(deepLink.map, true);
});

test('the Activity basemap accepts regional OpenFreeMap resources and rejects arbitrary paths', async () => {
  const fetched = [];
  const basemap = new ObservingBasemap(async (url, options) => {
    fetched.push(url);
    assert.equal(options.redirect, 'error');
    return new Response('tile');
  });
  const status = (code) => code;
  assert.equal(await basemap.serve('/styles/dark', status), 200);
  assert.equal(await basemap.serve('/fonts/Noto%20Sans/0-255.pbf', status), 200);
  assert.equal(await basemap.serve('/planet/20261122_124456_pt/0/0/0.pbf', status), 200);
  assert.equal(await basemap.serve('/planet/20261122_124456_pt/9/0/0.pbf', status), 404);
  assert.equal(await basemap.serve('//other.test/styles/dark', status), 404);
  assert.deepEqual(fetched, [
    'https://tiles.openfreemap.org/styles/dark',
    'https://tiles.openfreemap.org/fonts/Noto%20Sans/0-255.pbf',
    'https://tiles.openfreemap.org/planet/20261122_124456_pt/0/0/0.pbf',
  ]);
});

test('the Activity basemap keeps viewed resources on disk for 30 days and serves them while offline', async () => {
  const { mkdtemp, rm, readdir, utimes } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const folder = await mkdtemp(join(tmpdir(), 'basemap-'));
  try {
    let online = true;
    let requests = 0;
    const basemap = new ObservingBasemap(
      async () => {
        requests++;
        return online ? new Response('tile') : new Response('', { status: 503 });
      },
      pathToFileURL(folder + '/'),
    );
    const served = [];
    const send = (code, type, body) => (served.push([code, String(body)]), code);
    const tile = '/planet/20261122_124456_pt/5/17/10.pbf';
    assert.equal(await basemap.serve(tile, send), 200);
    assert.equal(await basemap.serve(tile, send), 200);
    assert.equal(requests, 1);

    const [name] = (await readdir(folder)).filter((file) => !file.endsWith('.tmp'));
    const monthAgo = new Date(Date.now() - 31 * 86400000);
    await utimes(join(folder, name), monthAgo, monthAgo);
    online = false;
    assert.equal(await basemap.serve(tile, send), 200);
    assert.equal(requests, 2);
    assert.deepEqual(served.at(-1), [200, 'tile']);
    assert.equal(await basemap.serve('/planet/20261122_124456_pt/5/18/10.pbf', send), 503);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('the European light atlas serves only its own resolutions and extent', async () => {
  const { lightTileRange, readLightTile } = await import('../tools/observing-map-light.js');
  const directory = new URL('./not-used/', import.meta.url);
  assert.deepEqual(lightTileRange(6), { x: [29, 39], y: [13, 25] });
  assert.equal(await readLightTile(directory, 7, 60, 40), null);
  assert.equal(await readLightTile(directory, 6, 1, 1), null);
  assert.equal(await readLightTile(directory, 3, 9, 9), null);
});
