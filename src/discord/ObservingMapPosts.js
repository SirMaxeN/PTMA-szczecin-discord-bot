import { randomUUID } from 'node:crypto';
import { nightTitle } from './messages/observingMapCard.js';

const interval = 3 * 3600000;
const hour = 3600000;
const retryInterval = 15 * 60000;
const filename = 'karta-nocy.png';
export const openObservingMap = 'observing-map:open';

export class ObservingMapPosts {
  constructor(database, discord, map) {
    Object.assign(this, { database, discord, map });
  }

  async publish(guild, now = new Date(), manual = false) {
    const lock = `observing-map-post:${guild}`;
    const owner = randomUUID();
    if (!this.database.acquire(lock, owner, 180000)) return 'Aktualizacja karty już trwa.';
    try {
      const settings = this.database.mapPost(guild);
      const channel = settings.channel ?? settings.forecastChannel;
      if (!channel || !this.map) return 'Karta nocy wymaga konfiguracji oraz kanału.';
      if (!manual && !settings.enabled) return;
      const state = JSON.parse(settings.state);
      if (!manual && state.retryAt > +now) return;
      // Follow the Szczecin forecast card: a new forecast there refreshes this card in the same run.
      const weatherFetchedAt = this.weatherFetchedAt(guild);
      const followsWeather = !(weatherFetchedAt > (state.weatherFetchedAt ?? 0));
      const forecastCheckedAt = state.forecastCheckedAt ?? state.publishedAt;
      const forecastDue =
        !state.id ||
        state.channel !== channel ||
        !(forecastCheckedAt + interval > +now) ||
        !followsWeather;
      const crossedSunrise =
        state.publishedAt < state.nightEnd * 1000 && +now >= state.nightEnd * 1000;
      if (
        !manual &&
        state.activityButton &&
        state.channel === channel &&
        !forecastDue &&
        Math.floor(state.publishedAt / hour) === Math.floor(+now / hour) &&
        !crossedSunrise
      )
        return;
      state.retryAt = +now + retryInterval;
      this.database.saveMapPostState(guild, state);
      const cacheOnly = !manual && !forecastDue;
      const snapshot = await this.map.overview(now, weatherFetchedAt, cacheOnly);
      if (
        snapshot.data.sample ||
        ((!state.id || state.channel !== channel) && +now - snapshot.data.updated >= interval)
      )
        return 'Dane regionalne są nieaktualne. Zachowano poprzednią kartę.';
      const current = this.database.mapPost(guild);
      if ((!manual && !current.enabled) || channel !== (current.channel ?? current.forecastChannel))
        return 'Ustawienia zmieniły się podczas aktualizacji.';
      const route = `channels/${channel}/messages`;
      const payload = {
        content: `**${nightTitle(snapshot.data)} · PTMA Szczecin**`,
        allowed_mentions: { parse: [] },
        embeds: [],
        attachments: [{ id: 0, filename, description: 'Karta nocy z ocenami stanowisk PTMA' }],
        components: [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 1,
                label: 'Otwórz interaktywną mapę obserwacyjną',
                custom_id: openObservingMap,
              },
            ],
          },
        ],
      };
      const files = [{ name: filename, contentType: 'image/png', data: snapshot.png }];
      let id = state.channel === channel ? state.id : null;
      if (id) {
        try {
          await this.discord.request(`${route}/${id}`, 'PATCH', payload, files);
        } catch (error) {
          if (error.status !== 404 || error.code !== 10008) throw error;
          id = null;
        }
      }
      if (!id) {
        const nonce = this.discord.nonce(
          guild,
          `observing-map:${channel}:${Math.floor(+now / interval)}`,
        );
        const sent = await this.discord.request(
          route,
          'POST',
          { ...payload, flags: 4096, nonce, enforce_nonce: true },
          files,
        );
        id = sent.id;
      }
      this.database.saveMapPostState(guild, {
        channel,
        id,
        publishedAt: +now,
        forecastCheckedAt: cacheOnly ? forecastCheckedAt : +now,
        activityButton: true,
        weatherFetchedAt: weatherFetchedAt ?? null,
        nightEnd: snapshot.data.nightEnd,
      });
      return 'Zaktualizowano kartę nocy.';
    } finally {
      this.database.release(lock, owner);
    }
  }

  /** When the forecast shown on the Szczecin card was fetched, in milliseconds. */
  weatherFetchedAt(guild) {
    try {
      const state = JSON.parse(this.database.weatherPost?.(guild)?.state ?? '{}');
      return Number.isFinite(state.cardFetchedAt) ? state.cardFetchedAt : null;
    } catch {
      return null;
    }
  }

  async run(now = new Date()) {
    if (!this.map) return;
    for (const { guild } of this.database.mapPosts()) {
      try {
        await this.publish(guild, now);
      } catch (error) {
        console.error('Scheduled observing map update failed.', error.name, error.status ?? '');
      }
    }
  }
}
