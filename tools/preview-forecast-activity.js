import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Body, Illumination } from 'astronomy-engine';
import { moonAltitude, minimumGoodScore } from '../src/weather/nightForecast.js';
import { relativeMoonBrightness } from '../src/weather/lunarBrightness.js';
import { observingWindows } from '../src/weather/observingWindows.js';
import { renderSkyTimelinePng } from '../src/discord/messages/skyChart.js';
import { withForecastGuide } from '../scripts/forecast-guide.js';

const output = new URL('../local-artifacts/forecast-activity/', import.meta.url);

const hourMs = 3600000;
const start = Date.UTC(2026, 11, 2, 14);
const end = start + 360 * hourMs;
const now = Date.UTC(2026, 11, 3, 16);
const lastNightEnd = start + 17 * hourMs;
const latitude = 53.43;
const longitude = 14.55;
const limit = (value) => Math.round(Math.max(0, Math.min(100, value)));

const hours = Array.from({ length: (end - start) / hourMs }, (_, index) => {
  const time = start + index * hourMs;
  const localHour = (index + 15) % 24;
  const progress = (time - now) / hourMs;
  const front = 39 + 36 * Math.sin(index / 16 - 0.3);
  const clouds = [
    limit(35 + 28 * Math.sin(index / 13 + 0.3)),
    limit(front - 20 + 20 * Math.sin(index / 7)),
    limit(front + 19 * Math.cos(index / 5)),
  ];
  const rain = limit((clouds[2] - 61) * 2);
  const gust = Math.round(14 + (1 + Math.cos(index / 14 + 2.4)) * 17);
  const wind = Math.round(gust * 0.61);
  const night = localHour >= 15 || localHour < 8;
  const score = Math.max(
    1,
    Math.min(
      gust >= 45 ? 2 : gust >= 30 ? 3 : 5,
      5 - Math.round((clouds[1] + clouds[2]) / 49 + rain / 90),
    ),
  );
  const lunarTime = time + hourMs / 2;
  const lunar = Illumination(Body.Moon, new Date(lunarTime));
  return {
    time,
    night,
    score,
    clouds,
    rain,
    wind,
    gust,
    temperature: Math.round(
      3 + 3 * Math.cos(((localHour - 14) * Math.PI) / 12) + 2 * Math.sin(index / 40),
    ),
    direction: ['NW', 'W', 'SW', 'S'][Math.floor(index / 22) % 4],
    seeing: 2 + Math.floor((1 + Math.sin(index / 11)) * 1.65),
    moon:
      moonAltitude(lunarTime / 1000, latitude, longitude) > 0
        ? limit(relativeMoonBrightness(lunar.phase_angle) * 100)
        : null,
    illumination: Math.round(lunar.phase_fraction * 100),
    models: progress < 60 ? 12 : progress < 140 ? 9 : progress < 225 ? 6 : 4,
    meteoblue: progress < 144,
  };
});

const chartDirectory = new URL('charts/', output);
await mkdir(chartDirectory, { recursive: true });

const compass = { N: 0, NW: 315, W: 270, SW: 225, S: 180 };
const forecast = {
  place: 'Szczecin',
  start: start / 1000 + 45 * 60,
  end: lastNightEnd / 1000,
  chartStart: start / 1000,
  sample: true,
  forecastFetchedAt: now - hourMs,
  chartUpdatedAt: now,
  sources: ['meteoblue'],
  hours: hours.map((hour) => ({
    time: hour.time / 1000,
    daylight: !hour.night,
    score: hour.score,
    seeing: hour.seeing,
    temperature: hour.temperature,
    layers: [...hour.clouds].reverse(),
    rainShare: hour.rain / 100,
    humidity: 72,
    moonBrightness: hour.moon === null ? null : hour.moon / 100,
    wind: { speed: hour.wind, gust: hour.gust, direction: compass[hour.direction] },
    hasCloudLayers: true,
    hasPrecipitation: true,
  })),
};
forecast.observingWindows = observingWindows(forecast, latitude, longitude, {
  hours: hours.length,
});
const { labels, timeline, legends, ...layout } = await renderSkyTimelinePng(
  forecast,
  new Date(now),
);
const images = { labels, timeline, legends };
const assets = {};
for (const [name, png] of Object.entries(images)) {
  const file = name + '.png';
  await writeFile(new URL(file, chartDirectory), png);
  assets[name] = {
    image: 'charts/' + file,
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
  };
}
const metadata = {
  start,
  end,
  now,
  lastNightEnd,
  sunset: forecast.start * 1000,
  assets,
  ...layout,
  illumination: hours.map((hour) => hour.illumination),
  scores: hours.map((hour) => (hour.night ? hour.score : null)),
  minimumGoodScore,
};
await writeFile(
  new URL('sample-data.js', output),
  'globalThis.forecastPreview = ' + JSON.stringify(metadata) + ';\n',
);

const source = new URL('../activity/forecast/', import.meta.url);
const [html, css] = await Promise.all(
  ['index.html', 'styles.css'].map((file) => readFile(new URL(file, source), 'utf8')),
);
const standalone = {
  ...metadata,
  assets: Object.fromEntries(
    Object.entries(assets).map(([name, asset]) => [
      name,
      { ...asset, image: 'data:image/png;base64,' + images[name].toString('base64') },
    ]),
  ),
};
const { outputFiles } = await build({
  stdin: {
    contents: `import { openForecast, reportForecastError } from './timeline.js';
      openForecast(globalThis.forecastPreview, 'Tryb testowy · dane przykładowe').catch(reportForecastError);`,
    resolveDir: fileURLToPath(source),
  },
  bundle: true,
  format: 'iife',
  write: false,
});
const page = withForecastGuide(html)
  .replace('<link rel="stylesheet" href="styles.css" />', () => '<style>' + css + '</style>')
  .replace('<script type="module" src="live.js"></script>', '')
  .replace(
    '</body>',
    () =>
      '<script>globalThis.forecastPreview = ' +
      JSON.stringify(standalone) +
      ';\n' +
      outputFiles[0].text +
      '</script></body>',
  );
await writeFile(new URL('index.html', output), page);
