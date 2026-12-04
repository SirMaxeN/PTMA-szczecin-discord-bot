import { randomUUID } from 'node:crypto';

const interval = 3 * 3600000;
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
      if (
        !manual &&
        state.activityButton &&
        state.channel === channel &&
        state.publishedAt + interval > +now
      )
        return;
      state.retryAt = +now + retryInterval;
      this.database.saveMapPostState(guild, state);
      const snapshot = await this.map.overview(now);
      if (snapshot.data.sample || +now - snapshot.data.updated >= interval)
        return 'Dane regionalne są nieaktualne. Zachowano poprzednią kartę.';
      const current = this.database.mapPost(guild);
      if ((!manual && !current.enabled) || channel !== (current.channel ?? current.forecastChannel))
        return 'Ustawienia zmieniły się podczas aktualizacji.';
      const route = `channels/${channel}/messages`;
      const payload = {
        content: '**Nadchodząca noc · PTMA Szczecin**',
        allowed_mentions: { parse: [] },
        embeds: [],
        attachments: [{ id: 0, filename, description: 'Karta nocy z ocenami stanowisk PTMA' }],
        components: [
          {
            type: 1,
            components: [
              { type: 2, style: 1, label: 'Otwórz mapę obserwacyjną', custom_id: openObservingMap },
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
        activityButton: true,
      });
      return 'Zaktualizowano kartę nocy.';
    } finally {
      this.database.release(lock, owner);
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
