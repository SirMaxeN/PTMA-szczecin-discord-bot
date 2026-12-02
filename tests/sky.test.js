import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODELS,
  bestWindow,
  buildNight,
  moonIllumination,
  seeingScore,
  jetScore,
  effectiveCloud,
  selectNight,
  moonAltitude,
} from '../src/weather/nightForecast.js';
import { SOURCE_WEIGHTS, parseMeteoblue, parseTomorrow, valueAt } from '../src/weather/sources.js';
import { SkyForecast } from '../src/weather/SkyForecast.js';
import { skyForecastMessage } from '../src/discord/messages/skyForecast.js';
import { Commands } from '../src/discord/Commands.js';

const H = 3600;
const day0 = Date.UTC(2026, 11, 1) / 1000; // 1 Dec 2026 00:00 UTC
const sunset = (day) => day0 + day * 86400 + 15 * H; // 15:00 UTC
const sunrise = (day) => day0 + day * 86400 + 7 * H; // 07:00 UTC

/** Synthetic multi-model forecast: every model reports the given values per hour. */
function forecast(cloudAt, rainAt = () => 0, humidityAt = () => 70) {
  const time = Array.from({ length: 72 }, (_, index) => day0 - 86400 + index * H);
  const hourly = { time };
  for (const model of MODELS) {
    hourly[`cloud_cover_low_${model}`] = time.map(cloudAt);
    hourly[`cloud_cover_mid_${model}`] = time.map(() => 0);
    hourly[`cloud_cover_high_${model}`] = time.map(() => 0);
    hourly[`precipitation_${model}`] = time.map(rainAt);
    hourly[`relative_humidity_2m_${model}`] = time.map(humidityAt);
  }
  return {
    hourly,
    daily: { sunrise: [-1, 0, 1].map(sunrise), sunset: [-1, 0, 1].map(sunset) },
  };
}

test('the night in progress is kept until sunrise, then the next one is used', () => {
  const data = forecast(() => 0);
  assert.equal(selectNight(data, new Date((day0 + 3 * H) * 1000)).start, sunset(-1));
  assert.equal(selectNight(data, new Date((day0 + 12 * H) * 1000)).start, sunset(0));
});

test('24 hours from sunset: night hours are scored, daylight hours are not', () => {
  const night = buildNight(
    forecast(() => 5),
    null,
    new Date((day0 + 12 * H) * 1000),
  );
  assert.equal(night.hours.length, 24);
  assert.equal(night.hours[0].time, sunset(0));
  const dark = night.hours.filter((hour) => !hour.daylight);
  const light = night.hours.filter((hour) => hour.daylight);
  assert.equal(dark.length, 16);
  assert.ok(dark.every((hour) => hour.score === 5));
  assert.ok(light.every((hour) => hour.score === null));
  assert.equal(bestWindow(night.hours).length, 16);
});

test('clouds, rain, humidity and seeing lower the score', () => {
  const now = new Date((day0 + 12 * H) * 1000);
  const at = (data, astro) => buildNight(data, astro, now).hours[0];
  assert.equal(at(forecast(() => 20)).score, 4);
  assert.equal(at(forecast(() => 60)).score, 2);
  assert.equal(at(forecast(() => 90)).score, 1);
  assert.equal(
    at(
      forecast(
        () => 0,
        () => 0.5,
      ),
    ).score,
    1,
  );
  assert.equal(
    at(
      forecast(
        () => 0,
        () => 0.5,
      ),
    ).rainShare,
    1,
  );
  assert.equal(
    at(
      forecast(
        () => 0,
        () => 0,
        () => 97,
      ),
    ).score,
    4,
  );
  const init = new Date(sunset(0) * 1000).toISOString().replace(/\D/g, '').slice(0, 10);
  const astro = { init, dataseries: [{ timepoint: 0, seeing: 8 }] };
  assert.equal(
    at(
      forecast(() => 0),
      astro,
    ).seeing,
    1,
  );
  assert.equal(
    at(
      forecast(() => 0),
      astro,
    ).score,
    4,
  );
  // A calm jet stream lifts a poor 7Timer! class to the average of both sources.
  const calm = forecast(() => 0);
  for (const model of MODELS)
    calm.hourly[`wind_speed_250hPa_${model}`] = calm.hourly.time.map(() => 50);
  assert.equal(at(calm, astro).seeing, 3);
  assert.equal(at(calm, null).seeing, 4);
  assert.equal(jetScore(200), 1);
  assert.equal(seeingScore(1), 5);
  assert.equal(seeingScore(9), null);
});

test('thin high cirrus lowers the score less than low cloud', () => {
  const data = forecast(() => 0);
  for (const model of MODELS)
    data.hourly[`cloud_cover_high_${model}`] = data.hourly.time.map(() => 40);
  const [hour] = buildNight(data, null, new Date((day0 + 12 * H) * 1000)).hours;
  assert.deepEqual(hour.layers, [0, 0, 40]);
  assert.equal(hour.cloud, 20);
  assert.equal(hour.score, 4);
  assert.equal(Math.round(effectiveCloud(50, 50, 0)), 75);
});

test('disagreeing models mark the hour as uncertain', () => {
  const data = forecast(() => 0);
  data.hourly[`cloud_cover_low_${MODELS[0]}`] = data.hourly.time.map(() => 100);
  data.hourly[`cloud_cover_low_${MODELS[1]}`] = data.hourly.time.map(() => 100);
  data.hourly[`cloud_cover_low_${MODELS[2]}`] = data.hourly.time.map(() => 100);
  const [hour] = buildNight(data, null, new Date((day0 + 12 * H) * 1000)).hours;
  assert.ok(hour.uncertain);
});

test('moon illumination follows the lunar cycle', () => {
  assert.ok(moonIllumination(Date.UTC(2000, 0, 6, 18, 14) / 1000) < 0.01);
  assert.ok(moonIllumination(Date.UTC(2000, 0, 21, 4, 40) / 1000) > 0.99);
  // Full moon of 21 Jan 2000: high at local midnight in Szczecin, below the horizon at noon.
  assert.ok(moonAltitude(Date.UTC(2000, 0, 20, 23) / 1000, 53.43, 14.55) > 40);
  assert.ok(moonAltitude(Date.UTC(2000, 0, 21, 11) / 1000, 53.43, 14.55) < 0);
});

/** meteoblue response in its own shape: 3-hour cloud layers, UTC timestamps. */
function meteoblueBody(low) {
  const time = Array.from({ length: 24 }, (_, index) => day0 - 86400 + index * 3 * H);
  return {
    data_3h: {
      time,
      lowclouds: time.map(() => low),
      midclouds: time.map(() => 0),
      highclouds: time.map(() => 0),
      totalcloudcover: time.map(() => low),
    },
  };
}

test('meteoblue and Tomorrow.io are averaged in, meteoblue weighted most', () => {
  const now = new Date((day0 + 12 * H) * 1000);
  const meteoblue = parseMeteoblue(meteoblueBody(100));
  assert.equal(valueAt(meteoblue, 'low', sunset(0) + H), 100);
  const [hour] = buildNight(
    forecast(() => 0),
    null,
    now,
    { sources: [meteoblue] },
  ).hours;
  const share = SOURCE_WEIGHTS.meteoblue / (SOURCE_WEIGHTS.meteoblue + 15.5);
  assert.equal(hour.cloud, Math.round(100 * share));
  assert.equal(hour.models, MODELS.length + 1);
  const tomorrow = parseTomorrow({
    timelines: {
      hourly: Array.from({ length: 72 }, (_, index) => ({
        time: new Date((day0 - 86400 + index * H) * 1000).toISOString(),
        values: {
          cloudCover: 80,
          cloudBase: 8,
          precipitationProbability: 100,
          humidity: 70,
          temperature: 20,
        },
      })),
    },
  });
  const [both] = buildNight(
    forecast(() => 0),
    null,
    now,
    { sources: [tomorrow] },
  ).hours;
  // A cloud base of 8 km is cirrus, so 80 % counts as 40 %.
  assert.equal(
    both.cloud,
    Math.round((40 * SOURCE_WEIGHTS.tomorrow) / (SOURCE_WEIGHTS.tomorrow + 15.5)),
  );
  assert.equal(both.rainShare, SOURCE_WEIGHTS.tomorrow / (SOURCE_WEIGHTS.tomorrow + 15.5));
  assert.equal(parseMeteoblue({}), null);
  assert.equal(parseTomorrow({}), null);
});

test('temperature and moonlight columns are filled', () => {
  const data = forecast(() => 0);
  for (const model of MODELS)
    data.hourly[`temperature_2m_${model}`] = data.hourly.time.map(() => -3);
  const night = buildNight(data, null, new Date((day0 + 12 * H) * 1000), {
    latitude: 53.43,
    longitude: 14.55,
  });
  assert.ok(night.hours.every((hour) => hour.temperature === -3));
  assert.ok(night.hours.every((hour) => hour.moonlight >= 0 && hour.moonlight <= 100));
  const moonlit = parseMeteoblue({
    data_1h: { time: data.hourly.time, moonlight_clearsky: data.hourly.time.map(() => 42) },
  });
  const [hour] = buildNight(data, null, new Date((day0 + 12 * H) * 1000), {
    sources: [moonlit],
  }).hours;
  assert.equal(hour.moonlight, 42);
});

test('message is a private table within the Discord limit', () => {
  const night = buildNight(
    forecast(
      (time) => (time < sunset(0) + 4 * H ? 0 : 100),
      (time) => (time > sunset(0) + 10 * H ? 1 : 0),
    ),
    null,
    new Date((day0 + 12 * H) * 1000),
  );
  const message = skyForecastMessage({ ...night, place: 'Testowo', seeing: false });
  assert.equal(message.flags, 64);
  assert.ok(message.content.length <= 2000);
  assert.match(message.content, /godz +°C +N\/Ś\/W % +opad +see +Ks% ocena/);
  assert.match(message.content, /Najlepiej: \*\*/);
  assert.match(message.content, /100\/0\/0/);
  assert.match(message.content, /☀️/);
});

test('forecast responses are cached and a stale copy covers an outage', async () => {
  const cache = new Map();
  const store = {
    weatherCache: (key) => cache.get(key),
    saveWeatherCache: (key, body) => cache.set(key, { fetched: Date.now(), body }),
  };
  let calls = 0;
  let failing = false;
  const data = forecast(() => 0);
  const fetchImpl = async (url) => {
    calls++;
    if (failing) throw new Error('offline');
    const body = url.includes('7timer') ? { init: '2026120112', dataseries: [] } : data;
    return new Response(JSON.stringify(body));
  };
  const sky = new SkyForecast(store, { latitude: 1, longitude: 2, place: 'P', fetch: fetchImpl });
  const now = new Date((day0 + 12 * H) * 1000);
  await sky.night(now);
  await sky.night(now);
  assert.equal(calls, 2);
  for (const entry of cache.values()) entry.fetched -= 2 * H * 1000;
  failing = true;
  assert.equal((await sky.night(now)).hours.length, 24);
  assert.throws(() => new SkyForecast(store, { latitude: NaN, longitude: 2 }), /SKY_LATITUDE/);
  // Keyed providers: the key goes in the request only, never into the cache.
  cache.clear();
  failing = false;
  const requested = [];
  const keyed = new SkyForecast(store, {
    latitude: 1,
    longitude: 2,
    place: 'P',
    meteoblue: { key: 'SECRET-MB' },
    tomorrow: { key: 'SECRET-TM' },
    fetch: async (url) => {
      requested.push(url);
      if (url.includes('tomorrow.io')) throw new Error('down');
      return fetchImpl(url);
    },
  });
  const night = await keyed.night(now);
  assert.equal(requested.length, 4);
  assert.ok(requested.some((url) => url.includes('apikey=SECRET-MB')));
  assert.ok([...cache.keys()].every((key) => !key.includes('SECRET')));
  assert.equal(night.hours.length, 24);
});

test('/niebo answers any member privately, only on the configured server', async () => {
  const forecastStub = {
    night: async () =>
      buildNight(
        forecast(() => 0),
        null,
        new Date((day0 + 12 * H) * 1000),
      ),
  };
  const commands = new Commands({}, {}, {}, '1', null, {
    night: async () => ({ ...(await forecastStub.night()), place: 'P', seeing: true }),
  });
  const member = { user: { id: 'u' }, permissions: '0', roles: [] };
  const result = await commands.handle({ type: 2, guild_id: '1', member, data: { name: 'niebo' } });
  assert.equal(result.response.type, 5);
  assert.equal(result.response.data.flags, 64);
  assert.match((await result.complete()).content, /Niebo · P/);
  const other = await commands.handle({ type: 2, guild_id: '2', member, data: { name: 'niebo' } });
  assert.match(other.data.content, /skonfigurowanym serwerze/);
  const unconfigured = new Commands({}, {}, {}, '1');
  const missing = await unconfigured.handle({
    type: 2,
    guild_id: '1',
    member,
    data: { name: 'niebo' },
  });
  assert.match(missing.data.content, /nie jest jeszcze skonfigurowana/);
});
