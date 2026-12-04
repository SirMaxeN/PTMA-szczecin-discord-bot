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
import { parseMeteoblue, valueAt } from '../src/weather/sources.js';
import { SkyForecast } from '../src/weather/SkyForecast.js';
import { observingConditions, observingWindows } from '../src/weather/observingWindows.js';
import { lunarSkyImpact, relativeMoonBrightness } from '../src/weather/lunarBrightness.js';
import { windDirection, windImpact } from '../src/weather/surfaceWind.js';
import { skyForecastMessage } from '../src/discord/messages/skyForecast.js';
import { renderSkyChart } from '../src/discord/messages/skyChart.js';
import { Commands } from '../src/discord/Commands.js';
import { Database } from '../src/storage/Database.js';

const H = 3600;
const day0 = Date.UTC(2026, 11, 1) / 1000; // 1 Dec 2026 00:00 UTC
const sunset = (day) => day0 + day * 86400 + 15 * H; // 15:00 UTC
const sunrise = (day) => day0 + day * 86400 + 7 * H; // 07:00 UTC

const clearObservingWeather = {
  layers: [2, 2, 5],
  seeing: 4,
  humidity: 70,
  hasCloudLayers: true,
  hasPrecipitation: true,
  rainShare: 0,
};

test('daylight can show the Moon and a favorable Sun, while cloud cover suppresses solar windows', () => {
  const calculate = (day, highCloud) => {
    const first = Date.UTC(2026, 11, day, 14) / 1000;
    const end = first + 17 * H;
    const hours = Array.from({ length: 24 }, (_, index) => ({
      ...clearObservingWeather,
      time: first + index * H,
      layers: [2, 2, index >= 17 ? highCloud : 5],
      daylight: index >= 17,
    }));
    return { start: first + 45 * 60, end, hours, place: 'Szczecin' };
  };
  const clear = calculate(3, 5);
  const windows = observingWindows(clear, 53.43, 14.55);
  assert.ok(windows.moon.some((window) => window.end > clear.end && !window.blocked));
  assert.ok(windows.solar.length > 0);
  assert.ok(
    windows.solar.every(
      (window) => window.start >= clear.end && !window.conditional && !window.blocked,
    ),
  );
  assert.ok(
    windows.planets.every((planet) => planet.windows.every((window) => window.end <= clear.end)),
  );
  const chart = renderSkyChart({ ...clear, observingWindows: windows }, null);
  assert.match(chart, /filtr słoneczny na przodzie optyki/);
  assert.match(chart, new RegExp(`${windows.illumination}% tarczy`));
  assert.match(chart, />Blask Księżyca<\/text>/);
  assert.match(chart, /100% = pełnia/);
  assert.doesNotMatch(chart, /Tarcza oświetlona|Jasność vs pełnia/);

  const cloudy = calculate(3, 65);
  const cloudyWindows = observingWindows(cloudy, 53.43, 14.55);
  assert.deepEqual(cloudyWindows.solar, []);
  assert.ok(cloudyWindows.moon.some((window) => window.end > cloudy.end && window.conditional));
  const cloudyChart = renderSkyChart({ ...cloudy, observingWindows: cloudyWindows }, null);
  assert.match(cloudyChart, />Słońce<\/text>/);
  assert.doesNotMatch(cloudyChart, /<title>Słońce [^<]+niesprzyjające/);

  const newMoon = observingWindows(calculate(9, 5), 53.43, 14.55);
  assert.deepEqual(newMoon.moon, []);
  assert.ok(newMoon.solar.length > 0);
});

test('the solar disk can qualify low above the horizon even with poor seeing', () => {
  const cloudyButUsable = {
    ...clearObservingWeather,
    layers: [24, 30, 45],
    seeing: 1,
    humidity: 93,
  };
  assert.equal(observingConditions(cloudyButUsable, 5).solar, true);
  assert.equal(observingConditions(cloudyButUsable, 0).solar, false);
  assert.equal(observingConditions({ ...cloudyButUsable, layers: [92, 0, 3] }, 15).solar, false);
  assert.equal(observingConditions({ ...cloudyButUsable, rainShare: 0.15 }, 15).solar, false);
});

test('high clouds and poor seeing affect visual detail and deep sky independently', () => {
  const highCloud = observingConditions({ ...clearObservingWeather, layers: [3, 5, 65] }, -22);
  assert.equal(highCloud.visual.conditional, true);
  assert.equal(highCloud.deepSky, null);
  assert.equal(highCloud.imaging, null);
  const poorSeeing = observingConditions({ ...clearObservingWeather, seeing: 1 }, -22);
  assert.equal(poorSeeing.visual.conditional, true);
  assert.equal(poorSeeing.deepSky.conditional, false);
  assert.deepEqual(
    observingConditions({ ...clearObservingWeather, hasCloudLayers: false }, -22),
    {},
  );
});

test('relative lunar light uses the phase curve and sky impact also uses altitude', () => {
  const quarter = relativeMoonBrightness(90);
  assert.ok(quarter > 0.08 && quarter < 0.1);
  assert.equal(relativeMoonBrightness(0), 1);
  assert.equal(lunarSkyImpact(1, -1), 'low');
  assert.equal(lunarSkyImpact(quarter, 60), 'moderate');
  assert.equal(lunarSkyImpact(quarter, 10), 'low');
  assert.equal(lunarSkyImpact(1, 45), 'high');
  const moonlit = observingConditions(clearObservingWeather, -22, 'high');
  assert.equal(moonlit.visual.conditional, false);
  assert.equal(moonlit.deepSky.conditional, true);
  assert.equal(moonlit.imaging, null);
});

test('wind distinguishes visual and imaging limits, and combines direction circularly', () => {
  const wind = { speed: 14, gust: 28 };
  assert.equal(windImpact(wind), 'favorable');
  assert.equal(windImpact(wind, 'imaging'), 'limited');
  assert.equal(
    observingConditions({ ...clearObservingWeather, wind }, -22).imaging.conditional,
    true,
  );
  assert.equal(
    observingConditions({ ...clearObservingWeather, wind: { speed: 18, gust: 45 } }, -22).visual,
    null,
  );
  assert.equal(windImpact({ speed: null, gust: null }), null);
  assert.ok(
    Math.cos(
      (windDirection([
        [350, 1],
        [10, 1],
      ]) *
        Math.PI) /
        180,
    ) > 0.99,
  );
  assert.equal(
    windDirection([
      [90, 1],
      [270, 1],
    ]),
    null,
  );
});

test('a provider gust is attributed to the preceding hour and caps the general score', () => {
  const data = forecast(() => 0);
  const hours = data.hourly.time;
  const gustTimestamp = sunset(0) + H;
  for (const model of MODELS) {
    data.hourly[`wind_speed_10m_${model}`] = hours.map(() => 14);
    data.hourly[`wind_direction_10m_${model}`] = hours.map(() => 315);
    data.hourly[`wind_gusts_10m_${model}`] = hours.map((time) =>
      time === gustTimestamp ? 45 : 10,
    );
  }
  const [first, second] = buildNight(data, null, new Date((day0 + 12 * H) * 1000)).hours;
  assert.deepEqual(first.wind, { speed: 14, gust: 45, direction: 315 });
  assert.equal(first.score, 2);
  assert.equal(second.wind.gust, 10);
  assert.equal(second.score, 5);
});

test('Szczecin observing windows account for lunar phase, darkness and visible planets', () => {
  const calculate = (day, weather = clearObservingWeather) => {
    const start = Date.UTC(2026, 11, day, 15) / 1000;
    const hours = Array.from({ length: 16 }, (_, index) => ({
      ...weather,
      time: start + index * H,
    }));
    return observingWindows({ start, end: start + 16 * H, hours }, 53.43, 14.55);
  };
  const newMoon = calculate(9);
  assert.equal(newMoon.phaseIcon, 'newMoon');
  assert.equal(newMoon.moonWarning, false);
  assert.deepEqual(newMoon.moon, []);
  assert.ok(newMoon.imaging.length > 0);
  assert.ok(newMoon.planets.some(({ name }) => name === 'Saturn'));
  const mercury = newMoon.planets.find(({ name }) => name === 'Merkury');
  assert.ok(mercury.windows.every((window) => window.blocked));
  const overcast = calculate(9, { ...clearObservingWeather, layers: [100, 100, 100] });
  assert.ok(
    overcast.planets
      .find(({ name }) => name === 'Saturn')
      .windows.every((window) => window.blocked),
  );
  const missing = calculate(9, { ...clearObservingWeather, hasCloudLayers: false });
  assert.ok(
    missing.planets.find(({ name }) => name === 'Saturn').windows.some((window) => window.unknown),
  );
  const fullMoon = calculate(24);
  assert.equal(fullMoon.phaseIcon, 'fullMoon');
  assert.equal(fullMoon.moonWarning, true);
  assert.ok(fullMoon.moon.length > 0);
  assert.ok(fullMoon.deepSky.some(({ conditional }) => conditional));
  assert.deepEqual(fullMoon.imaging, []);
});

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
  assert.equal(bestWindow(dark.map((hour) => ({ ...hour, score: 3 }))), null);
  assert.equal(bestWindow(dark.map((hour) => ({ ...hour, score: 4 }))).score, 4);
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

test('all available weather models are averaged with the highest weight for meteoblue', () => {
  const now = new Date((day0 + 12 * H) * 1000);
  const meteoblue = parseMeteoblue({
    data_3h: {
      time: [sunset(0)],
      lowclouds: [100],
      midclouds: [0],
      highclouds: [0],
      temperature: [0],
      precipitation_probability: [0],
    },
  });
  assert.equal(valueAt(meteoblue, 'low', sunset(0) + H), 100);
  assert.equal(meteoblue.weight, 12);
  const data = forecast(
    () => 0,
    () => 1,
  );
  for (const model of MODELS)
    data.hourly[`temperature_2m_${model}`] = data.hourly.time.map(() => 10);
  const [hour, , fallback] = buildNight(data, null, now, { sources: [meteoblue] }).hours;
  const meteoblueShare = 12 / (12 + 15.5);
  assert.equal(hour.cloud, Math.round(100 * meteoblueShare));
  assert.deepEqual(hour.layers, [Math.round(100 * meteoblueShare), 0, 0]);
  assert.equal(hour.temperature, Math.round(10 * (1 - meteoblueShare)));
  assert.ok(Math.abs(hour.rainShare - (1 - meteoblueShare)) < 1e-12);
  assert.equal(hour.uncertain, true);
  assert.equal(hour.models, MODELS.length + 1);
  assert.equal(fallback.cloud, 0);
  assert.equal(fallback.temperature, 10);
  assert.equal(fallback.rainShare, 1);
  assert.equal(fallback.models, MODELS.length);
  assert.equal(parseMeteoblue({}), null);
});

test('lunar disk percentages are local and omitted below the horizon', () => {
  const data = forecast(() => 0);
  for (const model of MODELS)
    data.hourly[`temperature_2m_${model}`] = data.hourly.time.map(() => -3);
  const night = buildNight(data, null, new Date((day0 + 12 * H) * 1000), {
    latitude: 53.43,
    longitude: 14.55,
  });
  assert.ok(night.hours.every((hour) => hour.temperature === -3));
  assert.ok(night.hours.some((hour) => hour.moonlight === null));
  assert.ok(night.hours.some((hour) => hour.moonlight > 0));
  assert.ok(
    night.hours.every(
      (hour) => hour.moonlight === null || (hour.moonlight >= 0 && hour.moonlight <= 100),
    ),
  );
  const moonlit = parseMeteoblue({
    data_1h: { time: data.hourly.time, moonlight_clearsky: data.hourly.time.map(() => 42) },
  });
  const [hour] = buildNight(data, null, new Date((day0 + 12 * H) * 1000), {
    sources: [moonlit],
    latitude: 53.43,
    longitude: 14.55,
  }).hours;
  assert.equal(hour.moonlight, night.hours[0].moonlight);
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
  const locks = new Database(':memory:');
  const store = {
    weatherCache: (key) => cache.get(key),
    saveWeatherCache: (key, body) => cache.set(key, { fetched: Date.now(), body }),
    acquire: locks.acquire.bind(locks),
    release: locks.release.bind(locks),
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
  const [first, second] = await Promise.all([sky.views(now), sky.views(now)]);
  assert.equal(first.rolling.chartStart, day0 + 12 * H);
  assert.equal(first.rolling.hours.length, 24);
  assert.equal(first.rolling.hours[0].time, first.rolling.chartStart);
  assert.equal(first.rolling.hours.at(-1).time, first.rolling.chartStart + 23 * H);
  assert.equal(first.rolling.hours[0].daylight, true);
  assert.ok(first.refreshedNight);
  assert.equal(second.refreshedNight, null);
  assert.match(renderSkyChart(first.rolling, now), /24 godziny od teraz/);
  assert.match(renderSkyChart(first.rolling, now), /Bieżąca godzina/);
  assert.equal(calls, 2);
  for (const entry of cache.values()) entry.fetched -= 4 * H * 1000;
  failing = true;
  const stale = await sky.views(now);
  assert.equal(stale.rolling.forecastStale, true);
  assert.equal(stale.refreshedNight, null);
  assert.equal((await sky.night(now)).hours.length, 24);
  assert.equal(calls, 3);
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
    fetch: async (url) => {
      requested.push(url);
      if (url.includes('my.meteoblue.com')) return new Response(JSON.stringify(meteoblueBody(14)));
      return fetchImpl(url);
    },
  });
  const night = await keyed.night(now);
  assert.equal(requested.length, 3);
  assert.deepEqual(night.sources, ['meteoblue']);
  assert.ok(requested.some((url) => url.includes('apikey=SECRET-MB')));
  assert.ok([...cache.keys()].every((key) => !key.includes('SECRET')));
  assert.equal(night.hours.length, 24);
  locks.close();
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
    views: async () => ({
      rolling: { ...(await forecastStub.night()), place: 'P', seeing: true },
      refreshedNight: null,
    }),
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
