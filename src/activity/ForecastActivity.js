import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { renderSkyTimelinePng } from '../discord/messages/skyChart.js';
import { minimumGoodScore } from '../weather/nightForecast.js';

const hour = 3600000;

if (!isMainThread) {
  const { forecast, now } = workerData;
  const { labels, timeline, legends, ...layout } = await renderSkyTimelinePng(
    forecast,
    new Date(now),
  );
  const images = { labels, timeline, legends };
  const assets = Object.fromEntries(
    Object.entries(images).map(([name, png]) => [
      name,
      { image: `${name}.png`, width: png.readUInt32BE(16), height: png.readUInt32BE(20) },
    ]),
  );
  parentPort.postMessage({ images, assets, layout });
}

function render(forecast, now) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { forecast, now } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => {
      if (code !== 0) reject(new Error(`Forecast renderer exited with code ${code}`));
    });
  });
}

export class ForecastActivity {
  constructor(forecast) {
    this.forecast = forecast;
    this.revisions = new Map();
  }

  async snapshot() {
    const now = Math.floor(Date.now() / hour) * hour;
    const currentKey = `${now}-${this.forecast.cachedAt() ?? 0}`;
    if (this.revisions.has(currentKey)) return this.revisions.get(currentKey);
    if (this.pending) return this.pending;
    this.pending = this.create(now);
    try {
      return await this.pending;
    } finally {
      this.pending = null;
    }
  }

  async create(now) {
    const forecast = await this.forecast.series(new Date());
    const { images, assets, layout } = await render(forecast, now);
    const key = `${now}-${forecast.forecastFetchedAt ?? 0}`;
    for (const asset of Object.values(assets)) asset.image += `?v=${key}`;
    const start = forecast.chartStart * 1000;
    const end = forecast.hours.at(-1).time * 1000 + hour;
    const byTime = new Map(forecast.hours.map((slot) => [slot.time * 1000, slot]));
    const slots = Array.from({ length: (end - start) / hour }, (_, index) =>
      byTime.get(start + index * hour),
    );
    const snapshot = {
      images,
      metadata: {
        start,
        end,
        now,
        sunset: forecast.previousSunset * 1000,
        lastNightEnd: forecast.previousSunrise * 1000,
        fetchedAt: forecast.forecastFetchedAt,
        assets,
        ...layout,
        illumination: slots.map((slot) => slot?.illumination ?? null),
        scores: slots.map((slot) => slot?.score ?? null),
        minimumGoodScore,
      },
    };
    this.revisions.set(key, snapshot);
    if (this.revisions.size > 2) this.revisions.delete(this.revisions.keys().next().value);
    return snapshot;
  }

  image(revision, name) {
    return this.revisions.get(revision)?.images[name];
  }
}
