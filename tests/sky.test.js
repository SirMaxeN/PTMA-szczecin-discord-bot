import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODELS,
  bestWindow,
  buildNight,
  moonIllumination,
  seeingScore,
  selectNight,
} from '../src/weather/nightForecast.js';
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
    hourly[`cloud_cover_${model}`] = time.map(cloudAt);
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
  assert.equal(seeingScore(1), 5);
  assert.equal(seeingScore(9), null);
});

test('disagreeing models mark the hour as uncertain', () => {
  const data = forecast(() => 0);
  data.hourly[`cloud_cover_${MODELS[0]}`] = data.hourly.time.map(() => 100);
  data.hourly[`cloud_cover_${MODELS[1]}`] = data.hourly.time.map(() => 100);
  data.hourly[`cloud_cover_${MODELS[2]}`] = data.hourly.time.map(() => 100);
  const [hour] = buildNight(data, null, new Date((day0 + 12 * H) * 1000)).hours;
  assert.ok(hour.uncertain);
});

test('moon illumination follows the lunar cycle', () => {
  assert.ok(moonIllumination(Date.UTC(2000, 0, 6, 18, 14) / 1000) < 0.01);
  assert.ok(moonIllumination(Date.UTC(2000, 0, 21, 4, 40) / 1000) > 0.99);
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
  assert.match(message.content, /godz chmury deszcz seeing ocena/);
  assert.match(message.content, /Najlepiej: \*\*/);
  assert.match(message.content, /100%/);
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
