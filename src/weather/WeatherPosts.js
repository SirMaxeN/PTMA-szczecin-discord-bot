import { randomInt, randomUUID } from 'node:crypto';
import { renderSkyChartPng } from '../discord/messages/skyChart.js';
import { renderAlertCardPng } from '../discord/messages/alertCard.js';
import { skyForecastChartMessage, skyForecastMessage } from '../discord/messages/skyForecast.js';
import { bestWindow, minimumGoodScore } from './nightForecast.js';
import { forecastGuideRow } from '../discord/messages/forecastGuide.js';

const hour = 3600;
const interval = 3 * hour;
const silent = 4096;
const hourStart = (seconds) => Math.floor(seconds / hour) * hour;
const cardMarker = (now, start, end) => (now >= start && now < end ? hourStart(now) : null);
const clock = new Intl.DateTimeFormat('pl-PL', {
  timeZone: 'Europe/Warsaw',
  hour: '2-digit',
  minute: '2-digit',
});

export function goodWeatherWindow(night, minimum, now, current) {
  let start;
  let previous;
  let best;
  const overlap = (window) =>
    current && window
      ? Math.max(0, Math.min(window.end, current.end) - Math.max(window.start, current.start))
      : 0;
  for (const slot of night.hours) {
    const end = slot.time + hour;
    if (
      slot.daylight ||
      !(slot.score >= minimumGoodScore) ||
      slot.time < night.start ||
      end > night.end
    ) {
      start = previous = undefined;
      continue;
    }
    if (slot.time !== previous) start = slot.time;
    previous = end;
    const length = (end - start) / hour;
    if (end <= now || length < minimum) continue;
    const candidate = { start, end, length };
    if (
      !best ||
      length > best.length ||
      (length === best.length && overlap(candidate) > overlap(best))
    )
      best = candidate;
  }
  return best;
}

function testWeatherWindow(night, duration) {
  const available = night.hours.filter(
    (slot) =>
      !slot.daylight &&
      Number.isFinite(slot.score) &&
      slot.time >= night.start &&
      slot.time + hour <= night.end,
  );
  for (let length = Math.min(duration, available.length); length > 0; length--) {
    const starts = available.filter(
      (slot, index) => available[index + length - 1]?.time === slot.time + (length - 1) * hour,
    );
    if (starts.length) {
      const start = starts[randomInt(starts.length)].time;
      return { start, end: start + length * hour, length, test: true };
    }
  }
  return null;
}

const calendar = new Intl.DateTimeFormat('pl-PL', {
  timeZone: 'Europe/Warsaw',
  day: 'numeric',
  month: 'long',
});
const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' });
const localTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Warsaw',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** New alerts wait for the configured morning time (default 10:30 Warsaw time): none overnight. */
export const defaultAlertMinute = 10 * 60 + 30;
const alertMinuteOf = (settings) =>
  Number.isInteger(settings.alert_minute) ? settings.alert_minute : defaultAlertMinute;
export function localMinutes(seconds) {
  const [hours, minutes] = localTime
    .format(new Date(seconds * 1000))
    .split(':')
    .map(Number);
  return hours * 60 + minutes;
}
const today = (seconds) => localDay.format(new Date(seconds * 1000));

function sitesLines(sites) {
  if (!sites?.length) return [];
  return [
    'Stanowiska PTMA z oknem 4–5/5:',
    ...sites.map(({ number, name, label, score }) => `${number}. ${name} · ${label} · ${score}/5`),
  ];
}

export async function weatherAlertMessage(night, window, sites = []) {
  const start = new Date(window.start * 1000);
  const end = new Date(window.end * 1000);
  const startDay = calendar.format(start);
  const endDay = calendar.format(end);
  const range = `${startDay}, ${clock.format(start)} – ${startDay === endDay ? '' : `${endDay}, `}${clock.format(end)}`;
  const title = window.test
    ? `**Testowy alert pogodowy · ${night.place}**`
    : `**Prognoza zapowiada dobre warunki do obserwacji · ${night.place}**`;
  const detail = window.test
    ? `${range} · wylosowany fragment aktualnej prognozy (${window.length} godz.).`
    : `${range} · ${window.length} godz. z oceną 4–5/5.`;
  const payload = {
    content: [title, detail].join('\n'),
    allowed_mentions: { parse: [] },
    embeds: [],
    attachments: [],
  };
  try {
    const name = 'okno-obserwacyjne.png';
    const data = await renderAlertCardPng({ night, window, sites });
    payload.embeds = [{ image: { url: `attachment://${name}` } }];
    payload.attachments = [
      {
        id: 0,
        filename: name,
        description: 'Karta alertu: okno, widoczne obiekty i stanowiska PTMA',
      },
    ];
    return { payload, files: [{ name, contentType: 'image/png', data }] };
  } catch (error) {
    console.error('Weather alert card could not be rendered.', error.name);
    payload.content = [title, detail, ...sitesLines(sites)].join('\n');
    return { payload, files: [] };
  }
}

export class WeatherPosts {
  constructor(database, discord, forecast) {
    Object.assign(this, { database, discord, forecast });
  }

  async remove(message) {
    try {
      await this.discord.request(`channels/${message.channel}/messages/${message.id}`, 'DELETE');
    } catch (error) {
      if (error.status !== 404) throw error;
    }
  }

  /** Adds the next night's best window when this night has none, for the card's summary box. */
  async withNextNight(night, cacheOnly) {
    if (!this.forecast || !Number.isFinite(night.nextSunset) || bestWindow(night.hours))
      return night;
    try {
      const date = new Date((night.nextSunset + 60) * 1000);
      const next = await (cacheOnly ? this.forecast.cachedNight(date) : this.forecast.night(date));
      if ((!cacheOnly && next.forecastStale) || next.start !== night.nextSunset) return night;
      const hours = next.hours.filter(
        (slot) => slot.time >= next.start && slot.time + hour <= next.end,
      );
      return { ...night, next: { start: next.start, end: next.end, best: bestWindow(hours) } };
    } catch (error) {
      console.error('Next night forecast could not be added.', error.name);
      return night;
    }
  }

  async card(
    settings,
    state,
    night,
    slot,
    { editOnly = false, date = new Date(), cacheOnly = false } = {},
  ) {
    night = await this.withNextNight(night, cacheOnly);
    const fallback = skyForecastMessage(night);
    const { flags, ...text } = fallback;
    let payload = { ...text, embeds: [], attachments: [] };
    let files = [];
    try {
      const chart = await renderSkyChartPng({ ...night, chartUpdatedAt: +date }, date);
      const message = skyForecastChartMessage(night, chart, fallback);
      const { files: attachments, fallback: _, ...body } = message;
      payload = body;
      files = attachments;
    } catch (error) {
      console.error('Scheduled forecast chart could not be rendered.', error.name);
    }
    payload.components = [
      ...(process.env.ACTIVITY_ENABLED === 'true'
        ? [
            {
              type: 1,
              components: [
                { type: 2, style: 1, custom_id: 'sky:timeline', label: 'Prognoza 14-dniowa' },
              ],
            },
          ]
        : []),
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 2,
            custom_id: 'sky:open',
            label: 'Pokaż prognozę na 24 h od teraz · tylko dla Ciebie',
          },
        ],
      },
      forecastGuideRow,
    ];
    const route = `channels/${settings.channel}/messages`;
    const record = () => {
      state.cardFetchedAt = night.forecastFetchedAt;
      state.cardChartStart = hourStart(night.chartStart ?? night.start);
      state.cardChartEnd = hourStart(night.until ?? night.start + 24 * hour);
      state.cardSunrise = night.end;
      const now = +date / 1000;
      state.cardRenderedAt = now;
      state.cardMarker = cardMarker(now, state.cardChartStart, state.cardChartEnd);
    };
    if (state.card?.channel === settings.channel) {
      try {
        await this.discord.request(`${route}/${state.card.id}`, 'PATCH', payload, files);
        record();
        return;
      } catch (error) {
        if (error.status !== 404 || error.code !== 10008) throw error;
        if (editOnly) {
          state.card = null;
          return;
        }
      }
    }
    if (editOnly) return;
    const nonce = this.discord.nonce(settings.guild, `forecast:${settings.channel}:${slot}`);
    const created = await this.discord.request(
      route,
      'POST',
      { ...payload, flags: silent, nonce, enforce_nonce: true },
      files,
    );
    if (state.card && state.card.channel !== settings.channel) state.oldCard = state.card;
    state.card = { channel: settings.channel, id: created.id };
    record();
  }

  async syncCard(guild, night) {
    if (!night || night.forecastStale || !Number.isFinite(night.forecastFetchedAt)) return;
    const owner = randomUUID();
    const lock = 'weather-posts';
    if (!this.database.acquire(lock, owner)) return;
    try {
      const settings = this.database.weatherPost(guild);
      const state = JSON.parse(settings.state);
      if (
        !settings.channel ||
        state.card?.channel !== settings.channel ||
        state.cardFetchedAt >= night.forecastFetchedAt
      )
        return;
      await this.card(settings, state, night, null, { editOnly: true });
      this.database.saveWeatherPostState(guild, state);
    } finally {
      this.database.release(lock, owner);
    }
  }

  /** Map sites with a 4–5/5 window in the same night, for the alert text. */
  async mapSites(night, now) {
    if (!this.map) return [];
    try {
      const { data } = await this.map.overview(new Date(now * 1000), night.forecastFetchedAt);
      if (data.sample || !(Math.abs(data.nightStart - night.start) < 3 * hour)) return [];
      return data.sites
        .filter(({ summary }) => summary?.type === 'window')
        .map(({ number, name, summary }) => ({
          number,
          name,
          label: summary.label,
          score: summary.score,
        }));
    } catch (error) {
      console.error('Observing map sites could not be added to the alert.', error.name);
      return [];
    }
  }

  async alert(settings, state, night, now, save) {
    if (!settings.alerts) return;
    const current = state.alert?.night === night.start ? state.alert : null;
    const window = goodWeatherWindow(night, settings.duration, now, current);
    if (state.alert && (state.alert.night !== night.start || !window)) {
      await this.remove(state.alert);
      state.alert = null;
      save();
    }
    if (!window) return;
    if (
      state.alert?.start === window.start &&
      state.alert.end === window.end &&
      state.alert.forecastFetchedAt === (night.forecastFetchedAt ?? null)
    )
      return;
    if (!state.alert && state.alertedNight === night.start) return;
    // Existing alerts may change or go away at any time; a new one is never posted before 10:30.
    if (!state.alert && localMinutes(now) < alertMinuteOf(settings)) return;
    const sites = settings.alert_sites === 0 ? [] : await this.mapSites(night, now);
    const { payload, files } = await weatherAlertMessage(night, window, sites);
    const route = `channels/${settings.channel}/messages`;
    const details = {
      start: window.start,
      end: window.end,
      forecastFetchedAt: night.forecastFetchedAt ?? null,
    };
    if (state.alert) {
      try {
        await this.discord.request(`${route}/${state.alert.id}`, 'PATCH', payload, files);
        Object.assign(state.alert, details);
      } catch (error) {
        if (error.status !== 404 || error.code !== 10008) throw error;
        state.alert = null;
      }
      save();
      return;
    }
    const nonce = this.discord.nonce(settings.guild, `good-weather:${night.start}`);
    const message = await this.discord.request(
      route,
      'POST',
      { ...payload, nonce, enforce_nonce: true },
      files,
    );
    state.alertedNight = night.start;
    state.alert = {
      channel: settings.channel,
      id: message.id,
      night: night.start,
      ...details,
    };
    save();
  }

  async test(guild, action, interactionId, date = new Date()) {
    const owner = randomUUID();
    const lock = 'weather-posts';
    if (!this.database.acquire(lock, owner)) return 'Trwa aktualizacja pogody. Spróbuj za chwilę.';
    try {
      const settings = this.database.weatherPost(guild);
      const state = JSON.parse(settings.state);
      const save = () => this.database.saveWeatherPostState(guild, state);
      if (action === 'weather-test-remove') {
        if (!state.testAlert) return 'Nie ma alertu testowego do usunięcia.';
        await this.remove(state.testAlert);
        state.testAlert = null;
        save();
        return 'Usunięto alert testowy.';
      }
      if (!settings.channel) return 'Najpierw wybierz kanał prognozy.';
      if (action === 'weather-test-alert') {
        if (state.testAlert) {
          const existing = await this.discord.optional(
            `channels/${state.testAlert.channel}/messages/${state.testAlert.id}`,
          );
          if (existing) return 'Alert testowy już istnieje. Możesz go usunąć poniżej.';
        }
        const night = await this.forecast.night(date);
        if (night.forecastStale) return 'Aktualna prognoza jest niedostępna.';
        const window = testWeatherWindow(night, settings.duration);
        if (!window) return 'Prognoza nie zawiera godzin do użycia w alercie testowym.';
        const now = Math.floor(date.getTime() / 1000);
        const sites = settings.alert_sites === 0 ? [] : await this.mapSites(night, now);
        const { payload, files } = await weatherAlertMessage(night, window, sites);
        const message = await this.discord.request(
          `channels/${settings.channel}/messages`,
          'POST',
          {
            ...payload,
            nonce: this.discord.nonce(guild, `weather-test:${interactionId}`),
            enforce_nonce: true,
          },
          files,
        );
        state.testAlert = { channel: settings.channel, id: message.id };
        save();
        return 'Wysłano alert testowy.';
      }
      const now = Math.floor(date.getTime() / 1000);
      const night = await this.forecast.night(date);
      if (night.forecastStale)
        return 'Źródło pogody jest niedostępne. Zachowano poprzednią prognozę.';
      await this.card(settings, state, night, Math.floor(now / interval), { date });
      state.cardUpdated = now;
      save();
      return 'Zaktualizowano post z prognozą.';
    } finally {
      this.database.release(lock, owner);
    }
  }

  async run(date = new Date()) {
    const owner = randomUUID();
    const lock = 'weather-posts';
    if (!this.database.acquire(lock, owner)) return;
    try {
      const now = Math.floor(date.getTime() / 1000);
      const slot = Math.floor(now / interval);
      let forecast;
      let cachedForecast;
      for (const settings of this.database.weatherPosts()) {
        const state = JSON.parse(settings.state);
        const save = () => this.database.saveWeatherPostState(settings.guild, state);
        try {
          if (
            state.alert &&
            (!settings.alerts || settings.channel !== state.alert.channel || state.alert.end <= now)
          ) {
            await this.remove(state.alert);
            state.alert = null;
            save();
          }
          if (state.oldCard) {
            await this.remove(state.oldCard);
            state.oldCard = null;
            save();
          }
          if (!settings.channel || !this.forecast) continue;
          const config = [
            settings.channel,
            settings.alerts,
            settings.duration,
            alertMinuteOf(settings),
            settings.alert_sites,
          ].join(':');
          const cardDue =
            state.card?.channel !== settings.channel || !(state.cardUpdated + interval > now);
          const alertDue =
            settings.alerts &&
            localMinutes(now) >= alertMinuteOf(settings) &&
            state.alertCheckedDay !== today(now);
          const clockDue =
            state.card?.channel === settings.channel &&
            this.forecast.cachedNight &&
            (state.cardMarker !== cardMarker(now, state.cardChartStart, state.cardChartEnd) ||
              (state.cardRenderedAt < state.cardSunrise && now >= state.cardSunrise));
          const waiting =
            state.config === config &&
            ((!cardDue && !alertDue && state.nextUpdate > now) || state.retry > now);
          if (waiting) {
            if (clockDue && !(state.cardClockRetry > now)) {
              state.cardClockRetry = now + 15 * 60;
              save();
              cachedForecast ??= this.forecast.cachedNight(date);
              await this.card(settings, state, await cachedForecast, slot, {
                editOnly: true,
                date,
                cacheOnly: true,
              });
              state.cardClockRetry = null;
              save();
            }
            continue;
          }
          if (state.config !== config) state.nextUpdate = null;
          state.config = config;
          state.retry = now + 15 * 60;
          save();
          forecast ??= this.forecast.night(date);
          const night = await forecast;
          if (night.forecastStale) continue;
          if (cardDue || clockDue) {
            await this.card(settings, state, night, slot, { editOnly: !cardDue, date });
            if (cardDue) state.cardUpdated = now;
            save();
          }
          if (state.oldCard) {
            await this.remove(state.oldCard);
            state.oldCard = null;
            save();
          }
          await this.alert(settings, state, night, now, save);
          if (localMinutes(now) >= alertMinuteOf(settings)) state.alertCheckedDay = today(now);
          state.nextUpdate = now + interval;
          save();
        } catch (error) {
          console.error('Scheduled weather update failed.', error.name, error.status ?? '');
        }
      }
    } finally {
      this.database.release(lock, owner);
    }
  }
}
