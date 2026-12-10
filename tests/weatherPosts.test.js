import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from '../src/storage/Database.js';
import { Commands } from '../src/discord/Commands.js';
import { goodWeatherWindow, WeatherPosts } from '../src/weather/WeatherPosts.js';

import { renderSkyChart, renderSkyTimelinePng } from '../src/discord/messages/skyChart.js';
import { renderAlertCard } from '../src/discord/messages/alertCard.js';

const sample = JSON.parse(
  readFileSync(new URL('./fixtures/sky-forecast-sample.json', import.meta.url)),
);
const hour = 3600;
const date = (seconds) => new Date(seconds * 1000);

test('good weather requires four consecutive full night slots scored at least four', () => {
  const hours = [4, 5, 4, 5, 4, 4].map((score, index) => ({ time: index * hour, score }));
  const night = { start: 0, end: 6 * hour, hours };
  assert.deepEqual(goodWeatherWindow(night, 4, 2 * hour), { start: 0, end: 6 * hour, length: 6 });
  assert.equal(
    goodWeatherWindow({ ...night, hours: hours.filter((_, i) => i !== 3) }, 4, 0),
    undefined,
  );
  assert.equal(goodWeatherWindow({ ...night, start: 1, end: 5 * hour - 1 }, 4, 0), undefined);
  assert.equal(goodWeatherWindow(night, 4, night.end), undefined);
});

test('equal forecast windows keep the advertised interval and longer windows take preference', () => {
  const night = { start: 0, end: 10 * hour };
  const scores = [4, 4, 5, 5, 3, 5, 5, 4, 4, 3];
  night.hours = scores.map((score, index) => ({ time: index * hour, score }));
  const current = { start: 5 * hour, end: 9 * hour, length: 4 };
  assert.deepEqual(goodWeatherWindow(night, 4, 0, current), current);
  night.hours[4].score = 4;
  assert.deepEqual(goodWeatherWindow(night, 4, 0, current), {
    start: 0,
    end: 9 * hour,
    length: 9,
  });
});

test('a changing forecast edits one alert, then deletes it when conditions no longer qualify', async () => {
  const requests = [];
  const discord = {
    nonce: (_, key) => key,
    async request(path, method, body, files) {
      requests.push({ path, method, body, files });
      return { id: 'existing-alert' };
    },
  };
  const job = new WeatherPosts(null, discord, null);
  const settings = { guild: '1', channel: '2', alerts: 1, duration: 4 };
  const state = {};
  const start = sample.start + 5 * hour;
  const evaluate = (length) =>
    job.alert(
      settings,
      state,
      {
        ...sample,
        hours: sample.hours.map((slot) => ({
          ...slot,
          score: slot.time >= start && slot.time < start + length * hour ? 4 : 2,
        })),
      },
      sample.start,
      () => {},
    );

  await evaluate(4);
  await evaluate(6);
  assert.equal(state.alert.end, start + 6 * hour);
  assert.match(requests[1].body.content, /6 godz/);
  assert.equal(requests[1].files[0].contentType, 'image/png');
  await evaluate(5);
  assert.equal(state.alert.end, start + 5 * hour);
  await evaluate(3);
  assert.equal(state.alert, null);
  await evaluate(5);
  assert.deepEqual(
    requests.map(({ method, path }) => [method, path]),
    [
      ['POST', 'channels/2/messages'],
      ['PATCH', 'channels/2/messages/existing-alert'],
      ['PATCH', 'channels/2/messages/existing-alert'],
      ['DELETE', 'channels/2/messages/existing-alert'],
    ],
  );
});

test('setup enables a weather channel and the persistent job edits one silent card and expires one alert', async (t) => {
  const previousActivity = process.env.ACTIVITY_ENABLED;
  process.env.ACTIVITY_ENABLED = 'true';
  t.after(() => {
    if (previousActivity === undefined) delete process.env.ACTIVITY_ENABLED;
    else process.env.ACTIVITY_ENABLED = previousActivity;
  });
  const directory = mkdtempSync(join(tmpdir(), 'weather-posts-'));
  const database = new Database(join(directory, 'state.sqlite'));
  const cron = new Database(join(directory, 'state.sqlite'));
  t.after(() => {
    database.close();
    cron.close();
    rmSync(directory, { recursive: true });
  });

  const requests = [];
  let deletedCard = false;
  const discord = {
    validateChannel: async (guild, channel) => assert.deepEqual([guild, channel], ['1', '2']),
    nonce: (_, key) => key,
    async request(path, method, body, files) {
      requests.push({ path, method, body, files });
      if (deletedCard && method === 'PATCH' && path.endsWith('/1')) {
        deletedCard = false;
        throw Object.assign(new Error('Unknown Message'), { status: 404, code: 10008 });
      }
      return { id: String(requests.length) };
    },
  };
  let fetches = 0;
  let night = sample;
  const forecast = {
    views: async () => {
      fetches++;
      return { rolling: night, refreshedNight: null };
    },
    night: async () => {
      fetches++;
      return night;
    },
  };
  const bot = new Commands(database, null, discord, '1', null, forecast);
  const channelSelect = await bot.handle({
    type: 3,
    guild_id: '1',
    member: { user: { id: '3' }, permissions: '8' },
    data: { custom_id: 'setup:3:weather-channel', values: ['2'] },
  });
  assert.equal(channelSelect.response.type, 5);
  assert.match((await channelSelect.complete()).content, /<#2>/);
  assert.equal(database.weatherPost('1').duration, 4);

  const webJob = new WeatherPosts(database, discord, forecast);
  const cronJob = new WeatherPosts(cron, discord, forecast);
  await Promise.all([webJob.run(date(sample.start)), cronJob.run(date(sample.start))]);
  assert.equal(fetches, 1);
  assert.deepEqual(
    requests.map(({ method }) => method),
    ['POST', 'POST'],
  );
  assert.equal(requests[0].body.flags, 4096);
  assert.equal(requests[0].files[0].contentType, 'image/png');
  assert.deepEqual(requests[0].body.embeds, []);
  const [timelineRow, openRow, guideRow] = requests[0].body.components;
  assert.equal(timelineRow.components[0].custom_id, 'sky:timeline');
  assert.equal(timelineRow.components[0].label, 'Prognoza 14-dniowa');
  const openButton = openRow.components[0];
  assert.equal(openButton.custom_id, 'sky:open');
  assert.equal(openButton.label, 'Pokaż prognozę na 24 h od teraz · tylko dla Ciebie');
  assert.equal(guideRow.components[0].custom_id, 'sky:guide');
  assert.doesNotMatch(requests[0].body.content, /zobaczysz tylko Ty/);
  assert.match(requests[1].body.content, /dobre warunki do obserwacji/);
  assert.equal(requests[1].files[0].contentType, 'image/png');
  assert.equal(requests[1].body.embeds[0].image.url, 'attachment://okno-obserwacyjne.png');
  assert.deepEqual(requests[1].body.allowed_mentions, { parse: [] });
  const privateForecast = await bot.handle({
    type: 3,
    guild_id: '1',
    member: { user: { id: '4' }, permissions: '0' },
    data: { custom_id: openButton.custom_id },
  });
  assert.deepEqual(privateForecast.response, { type: 5, data: { flags: 64 } });
  const forecastReply = await privateForecast.complete();
  assert.equal(forecastReply.files[0].contentType, 'image/png');
  assert.deepEqual(forecastReply.components, [guideRow]);
  assert.equal(fetches, 2);

  await cronJob.run(date(sample.start + 3 * hour - 1));
  assert.equal(fetches, 2);
  await cronJob.run(date(sample.start + 3 * hour));
  assert.equal(requests[2].path, 'channels/2/messages/1');
  assert.equal(requests[2].method, 'PATCH');
  assert.equal(requests[2].body.attachments.length, 1);
  assert.deepEqual(requests[2].body.embeds, []);

  deletedCard = true;
  await webJob.run(date(sample.start + 6 * hour));
  assert.deepEqual(
    requests.slice(3).map(({ method }) => method),
    ['PATCH', 'POST'],
  );
  assert.equal(requests[4].body.flags, 4096);

  night = { ...sample, forecastStale: true };
  const end = JSON.parse(database.weatherPost('1').state).alert.end;
  await cronJob.run(date(end));
  assert.deepEqual(
    requests.slice(5).map(({ path, method }) => [path, method]),
    [['channels/2/messages/2', 'DELETE']],
  );
  assert.equal(JSON.parse(database.weatherPost('1').state).alert, null);

  const state = JSON.parse(database.weatherPost('1').state);
  const productionAlert = { channel: '2', id: 'real-alert' };
  database.saveWeatherPostState('1', { ...state, alert: productionAlert });
  const click = async (action, id) => {
    const result = await bot.handle({
      type: 3,
      guild_id: '1',
      id,
      member: { user: { id: '3' }, permissions: '8' },
      data: { custom_id: `setup:3:${action}` },
    });
    assert.equal(result.response.type, 6);
    return result.complete();
  };
  night = sample;
  assert.match((await click('weather-test-update', '10')).content, /Zaktualizowano post/);
  assert.equal(requests.at(-1).method, 'PATCH');
  assert.equal(requests.at(-1).path, `channels/2/messages/${state.card.id}`);
  assert.match((await click('weather-test-alert', '11')).content, /Wysłano alert testowy/);
  assert.match(requests.at(-1).body.content, /Testowy alert pogodowy/);
  assert.match(requests.at(-1).body.content, /wylosowany fragment aktualnej prognozy/);
  assert.equal(requests.at(-1).files[0].contentType, 'image/png');
  assert.deepEqual(requests.at(-1).body.allowed_mentions, { parse: [] });
  const testAlert = JSON.parse(database.weatherPost('1').state).testAlert;
  assert.match((await click('weather-test-remove', '12')).content, /Usunięto alert testowy/);
  assert.equal(requests.at(-1).method, 'DELETE');
  assert.equal(requests.at(-1).path, `channels/2/messages/${testAlert.id}`);
  assert.deepEqual(JSON.parse(database.weatherPost('1').state).alert, productionAlert);

  const beforeSync = JSON.parse(database.weatherPost('1').state);
  const requestCount = requests.length;
  await Promise.all([
    webJob.syncCard('1', { ...sample, forecastFetchedAt: 100 }),
    cronJob.syncCard('1', { ...sample, forecastFetchedAt: 100 }),
  ]);
  await cronJob.syncCard('1', { ...sample, forecastFetchedAt: 100 });
  await cronJob.syncCard('1', { ...sample, forecastFetchedAt: 101, forecastStale: true });
  assert.deepEqual(
    requests.slice(requestCount).map(({ path, method }) => [path, method]),
    [[`channels/2/messages/${beforeSync.card.id}`, 'PATCH']],
  );
  const synced = JSON.parse(database.weatherPost('1').state);
  assert.equal(synced.cardFetchedAt, 100);
  assert.equal(synced.cardUpdated, beforeSync.cardUpdated);
  assert.deepEqual(synced.alert, productionAlert);
});

test('the public chart edits from cached weather on the hour and hides its marker at sunrise', async (t) => {
  const database = new Database(':memory:');
  t.after(() => database.close());
  database.configureWeatherPost('1', { channel: '2', alerts: 0 });
  const start = sample.start;
  const sunrise = start + 2 * hour + 300;
  const night = { ...sample, end: sunrise, nextSunset: null, forecastFetchedAt: start * 1000 };
  const next = {
    ...night,
    start: start + 24 * hour,
    end: sunrise + 24 * hour,
    until: sample.until + 24 * hour,
    hours: sample.hours.map((slot) => ({ ...slot, time: slot.time + 24 * hour })),
  };
  let fetches = 0;
  const cachedCalls = [];
  const discordCalls = [];
  const forecast = {
    async night() {
      fetches++;
      return night;
    },
    async cachedNight(clock) {
      cachedCalls.push(+clock / 1000);
      return +clock / 1000 >= sunrise ? next : night;
    },
  };
  const discord = {
    nonce: () => 'forecast',
    async request(path, method, _payload, files) {
      discordCalls.push({ path, method, png: files[0].data });
      return { id: 'existing' };
    },
  };
  const job = new WeatherPosts(database, discord, forecast);
  const at = Math.floor(start / hour) * hour + hour;
  await job.run(date(start));
  await job.run(date(at));
  await job.run(date(at + 60));
  assert.equal(JSON.parse(database.weatherPost('1').state).cardMarker, at);
  await job.run(date(sunrise));
  assert.equal(JSON.parse(database.weatherPost('1').state).cardMarker, null);
  assert.equal(fetches, 1);
  assert.deepEqual(cachedCalls, [at, sunrise]);
  assert.deepEqual(
    discordCalls.map(({ path, method }) => [path, method]),
    [
      ['channels/2/messages', 'POST'],
      ['channels/2/messages/existing', 'PATCH'],
      ['channels/2/messages/existing', 'PATCH'],
    ],
  );
  assert.notDeepEqual(discordCalls[0].png, discordCalls[1].png);
  assert.doesNotMatch(renderSkyChart(next, date(sunrise)), /Bieżąca godzina/);
});

test('the alert chart draws two hours of context and highlights the selected interval', () => {
  const start = sample.start + 7 * hour;
  const end = start + 4 * hour;
  const svg = renderSkyChart(sample, date(start), { start, end, length: 4, test: true });
  assert.match(svg, /OKNO TESTOWE/);
  assert.match(svg, /Fragment prognozy · 2 grudnia 21:00 – 3 grudnia 05:00/);
  const clipped = renderSkyChart(sample, date(sample.start), {
    start: sample.start,
    end: sample.start + hour,
    length: 1,
  });
  assert.match(clipped, /Fragment prognozy · 2 grudnia 16:00 – 2 grudnia 19:00/);
  assert.match(clipped, /Bieżąca godzina/);
  assert.doesNotMatch(renderSkyChart(sample, null), /Bieżąca godzina/);
  assert.doesNotMatch(renderSkyChart(sample, null, { start, end, length: 4 }), /Bieżąca godzina/);
});

test('the chart labels cached source data in Warsaw time independently of render time', () => {
  const forecast = {
    ...sample,
    forecastFetchedAt: Date.UTC(2026, 11, 3, 10, 5),
    chartUpdatedAt: Date.UTC(2026, 11, 3, 11, 30),
  };
  const svg = renderSkyChart(forecast, date(sample.end));
  assert.match(svg, /Wykres z 3 grudnia o 12:30 · Dane Open-Meteo pobrano · 3 grudnia o 11:05/);
  assert.match(svg, /M 466 150 L 466 607" stroke="#9ab4d8" stroke-width="3"/);
  assert.match(svg, /y="150"[^>]+fill="#d9efff" fill-opacity="0.22"/);
  assert.ok(svg.indexOf('>Wysokie<') < svg.indexOf('>Średnie<'));
  assert.ok(svg.indexOf('>Średnie<') < svg.indexOf('>Niskie<'));
  assert.match(svg, /Blask Księżyca · szacunek jasności z kąta fazowego/);
});

test('the continuous forecast uses one aligned set of labels and standalone legends', async () => {
  const { labels, timeline, legends, sidebarBands } = await renderSkyTimelinePng(
    {
      ...sample,
      chartStart: sample.start,
      hours: [
        ...sample.hours,
        ...sample.hours.map((slot) => ({ ...slot, time: slot.time + 24 * hour })),
      ],
    },
    date(sample.end),
  );
  assert.equal(labels.readUInt32BE(16), 175);
  assert.equal(timeline.readUInt32BE(16), 2 * 873);
  assert.equal(timeline.readUInt32BE(20), labels.readUInt32BE(20));
  assert.ok(sidebarBands.every(({ inkWidth }) => inkWidth > 0 && inkWidth <= 175));
  assert.equal(legends.readUInt32BE(16), 1080);
});

test('a new alert waits for the configured morning time and lists the map sites with a window', async () => {
  const requests = [];
  const discord = {
    nonce: (_, key) => key,
    async request(path, method, body, files) {
      requests.push({ path, method, body, files });
      return { id: 'alert' };
    },
  };
  const job = new WeatherPosts(null, discord, null);
  job.map = {
    async overview() {
      return {
        data: {
          nightStart: sample.start,
          sites: [
            {
              number: 1,
              name: 'Blankensee',
              summary: { type: 'window', label: '16:00–19:00', score: 5 },
            },
            { number: 2, name: 'Rosow', summary: { type: 'score', label: '2/5', score: 2 } },
          ],
        },
      };
    },
  };
  const night = { ...sample, hours: sample.hours.map((slot) => ({ ...slot, score: 5 })) };
  const settings = { guild: '1', channel: '2', alerts: 1, duration: 4, alert_minute: 630 };
  const state = {};
  // sample.start is 16:00 in Warsaw: 04:00 is overnight, 10:30 is the configured time.
  await job.alert(settings, state, night, sample.start - 12 * hour, () => {});
  assert.equal(requests.length, 0);
  await job.alert(settings, state, night, sample.start - 5.5 * hour, () => {});
  assert.equal(requests.length, 1);
  assert.equal(requests[0].files[0].contentType, 'image/png');
  const window = { start: sample.start + hour, end: sample.start + 5 * hour, length: 4 };
  const sites = await job.mapSites(night, sample.start);
  assert.deepEqual(
    sites.map(({ name }) => name),
    ['Blankensee'],
  );
  const card = renderAlertCard({ night, window, sites });
  assert.match(card, /Blankensee/);
  assert.match(card, /Co będzie widać/);
  assert.doesNotMatch(renderAlertCard({ night, window }), /Gdzie będzie ładnie/);
  const quiet = {};
  await job.alert(
    { ...settings, alert_sites: 0 },
    quiet,
    night,
    sample.start - 5.5 * hour,
    () => {},
  );
  assert.equal(requests.length, 2);
});
