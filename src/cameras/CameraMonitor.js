import { randomUUID } from 'node:crypto';
import { probeCamera } from './CameraProbe.js';
import { cameraOutage } from '../discord/messages/cameraOutage.js';

const minute = 60000;
// While a camera is down it is checked this often, so the notice disappears soon
// after the stream returns regardless of the configured interval.
const outageInterval = 15;
const confirmationInterval = 5 * minute;

/** Minutes since local midnight in the bot's time zone. */
function minuteOfDay(now) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Warsaw',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  return (
    Number(parts.find((part) => part.type === 'hour').value) * 60 +
    Number(parts.find((part) => part.type === 'minute').value)
  );
}

/** Next local time aligned to the interval, e.g. 00:00, 06:00, 12:00, 18:00 for 6 hours. */
export function nextCheck(now, interval) {
  const start = new Date(now);
  start.setUTCSeconds(0, 0);
  const elapsed = minuteOfDay(start) % interval;
  return start.getTime() + (interval - elapsed) * minute;
}

/**
 * Checks configured cameras on a schedule. A camera is reported as down only after
 * a configurable delay from the first check that fails twice. The notice is
 * refreshed on later checks and deleted as soon as a probe succeeds.
 */
export class CameraMonitor {
  constructor(database, discord, catalog, options = {}) {
    Object.assign(this, { database, discord, catalog });
    this.probe = options.probe || probeCamera;
    this.retryDelay = options.retryDelay ?? 30000;
    this.sleep = options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  cameras() {
    try {
      return this.catalog.monitored();
    } catch {
      return [];
    }
  }

  /** Runs every due check. Called each minute by the scheduler and cron. */
  async run(now = new Date()) {
    const cameras = this.cameras();
    if (!cameras.length) return;
    // The app timer and cron both call this each minute; one of them simply skips.
    await this.locked(async () => {
      for (const settings of this.database.cameraGuilds()) {
        for (const camera of cameras) {
          const status = this.database.cameraStatus(settings.guild, camera.id);
          if (status?.next_check && now.getTime() < status.next_check) continue;
          await this.check(settings.guild, camera, now);
        }
      }
    }, true);
  }

  /** Manual check from /setup; ignores the schedule. */
  async checkNow(guild, now = new Date()) {
    const cameras = this.cameras();
    if (!cameras.length) throw new Error('Brak kamer z adresem kontrolnym w konfiguracji.');
    if (!this.database.cameraSettings(guild).channel)
      throw new Error('Najpierw wybierz kanał dla komunikatów AllSky.');
    return this.locked(async () => {
      const results = [];
      for (const camera of cameras) results.push(await this.check(guild, camera, now));
      return results;
    });
  }

  /** Stops monitoring and removes any outage notice the bot still shows. */
  async disable(guild) {
    await this.locked(async () => {
      for (const status of this.database.cameraStatuses(guild)) {
        await this.remove(status);
        this.database.saveCameraStatus(guild, status.camera, {
          state: null,
          since: null,
          channel: null,
          message: null,
          dismissed: false,
          next_check: null,
        });
      }
      this.database.setCameraChannel(guild, null);
    });
  }

  async locked(task, skipWhenBusy = false) {
    const owner = randomUUID();
    if (!this.database.acquire('camera', owner)) {
      if (skipWhenBusy) return undefined;
      throw new Error('Sprawdzanie kamery już trwa. Spróbuj za chwilę.');
    }
    try {
      return await task();
    } finally {
      this.database.release('camera', owner);
    }
  }

  async confirmedProbe(url) {
    const first = await this.probe(url);
    if (first.ok) return first;
    await this.sleep(this.retryDelay);
    return this.probe(url);
  }

  async check(guild, camera, now) {
    const previous = this.database.cameraStatus(guild, camera.id) || {};
    const result = await this.confirmedProbe(camera.checkUrl);
    const settings = this.database.cameraSettings(guild);
    const checked = now.toISOString();
    if (result.ok) {
      await this.remove(previous);
      this.database.saveCameraStatus(guild, camera.id, {
        state: 'up',
        since: previous.state === 'up' ? previous.since : checked,
        checked,
        next_check: nextCheck(now, settings.interval),
        reason: null,
        channel: null,
        message: null,
        dismissed: false,
      });
      return { camera, ok: true };
    }
    const previousFailure = Date.parse(previous.since);
    const since = previous.state === 'down' && previousFailure <= +now ? previous.since : checked;
    const alertAt = Date.parse(since) + settings.outage_minutes * minute;
    const pending = !previous.message && !previous.dismissed && +now < alertAt;
    let { channel, message, dismissed } = previous;
    if (channel && channel !== settings.channel) {
      await this.remove(previous);
      channel = message = null;
      dismissed = false;
    }
    if (settings.channel && !dismissed && !pending) {
      const body = cameraOutage(camera, since, checked);
      if (message) {
        try {
          await this.discord.request(`channels/${channel}/messages/${message}`, 'PATCH', body);
        } catch (error) {
          if (error.status !== 404) throw error;
          // Someone removed the notice by hand; do not post it again for this outage.
          message = null;
          dismissed = true;
        }
      } else {
        const created = await this.discord.request(
          `channels/${settings.channel}/messages`,
          'POST',
          body,
        );
        channel = settings.channel;
        message = created.id;
      }
    }
    this.database.saveCameraStatus(guild, camera.id, {
      state: 'down',
      since,
      checked,
      next_check: pending
        ? Math.min(+now + confirmationInterval, alertAt)
        : nextCheck(now, outageInterval),
      reason: result.reason,
      channel,
      message,
      dismissed,
    });
    return { camera, ok: false, reason: result.reason };
  }

  async remove(status) {
    if (!status?.channel || !status?.message) return;
    try {
      await this.discord.request(`channels/${status.channel}/messages/${status.message}`, 'DELETE');
    } catch (error) {
      if (error.status !== 404) throw error;
    }
  }
}
