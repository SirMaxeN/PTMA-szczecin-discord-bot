import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { renderSkyChartPng } from '../src/discord/messages/skyChart.js';
import { observingWindows } from '../src/weather/observingWindows.js';
import { buildNight, MODELS } from '../src/weather/nightForecast.js';
import { relativeMoonBrightness } from '../src/weather/lunarBrightness.js';

const sample = JSON.parse(
  readFileSync(new URL('../tests/fixtures/sky-forecast-sample.json', import.meta.url)),
);
const output = new URL('../local-artifacts/observing-windows/', import.meta.url);
mkdirSync(output, { recursive: true });

const hour = 3600;
const start = sample.start;
const time = (index) => start + index * hour;
const window = (start, end, conditional = false) => ({
  start: time(start),
  end: time(end),
  conditional,
});

const scenarios = [
  {
    name: '01-full-moon-no-planets',
    phaseIcon: 'fullMoon',
    note: 'Pełnia nad horyzontem · blask ogranicza słabe galaktyki i mgławice.',
    moonWarning: true,
    moon: [window(3, 12)],
    planets: [],
    deepSky: [window(5, 10, true), window(12, 14)],
    imaging: [],
    illumination: 100,
    weather: (index) => (index < 3 || index >= 13 ? [12, 8, 29] : [8, 4, 17]),
  },
  {
    name: '02-new-moon-with-planets',
    phaseIcon: 'newMoon',
    note: 'Nów · brak blasku Księżyca. Wysokie chmury ograniczają kontrast Saturna na początku wieczoru.',
    moon: [],
    moonEmpty: 'Nów · tarcza nieoświetlona',
    planets: [
      { name: 'Saturn', icon: 'saturn', windows: [window(5, 8, true), window(8, 10)] },
      { name: 'Jowisz', icon: 'jupiter', windows: [window(8, 14)] },
    ],
    deepSky: [window(8, 14)],
    imaging: [window(9, 14)],
    illumination: 0,
    weather: (index) => (index < 8 ? [9, 6, 62] : [3, 2, 6]),
  },
  {
    name: '03-all-observing-modes',
    phaseIcon: 'moon',
    note: 'Cienki sierp zachodzi wieczorem · później ciemne tło sprzyja głębokiemu niebu i astrofoto.',
    moon: [window(1, 5)],
    planets: [
      { name: 'Saturn', icon: 'saturn', windows: [window(3, 10)] },
      { name: 'Jowisz', icon: 'jupiter', windows: [window(6, 14)] },
      { name: 'Mars', icon: 'mars', windows: [window(9, 16)] },
    ],
    deepSky: [window(5, 14)],
    imaging: [window(6, 14)],
    illumination: 14,
    weather: (index) => (index < 5 ? [5, 6, 17] : [2, 2, 4]),
  },
];

for (const { name, illumination, weather, ...observingPreview } of scenarios) {
  const phaseAngle = (Math.acos((2 * illumination) / 100 - 1) * 180) / Math.PI;
  const hours = sample.hours.map((slot, index) => {
    const layers = weather(index);
    const moonAboveHorizon = observingPreview.moon.some(
      ({ start, end }) => slot.time >= start && slot.time < end,
    );
    return {
      ...slot,
      layers,
      rainShare: 0,
      uncertain: false,
      moonBrightness: moonAboveHorizon ? relativeMoonBrightness(phaseAngle) : null,
      seeing: index < 5 ? 3 : 4,
      score: slot.daylight
        ? null
        : layers[2] >= 50 || (illumination >= 50 && moonAboveHorizon)
          ? 3
          : 4,
    };
  });
  const forecast = {
    ...sample,
    hours,
    forecastFetchedAt: time(-1) * 1000,
    observingPreview: { ...observingPreview, illumination },
  };
  writeFileSync(
    new URL(`${name}.png`, output),
    await renderSkyChartPng(forecast, new Date(time(7) * 1000)),
  );
}

const daylightScenarios = [
  { name: '06-daytime-moon-and-sun', day: 3, highCloud: 6 },
  { name: '07-daytime-moon-with-clouds', day: 3, highCloud: 50 },
  { name: '08-new-moon-sun-only', day: 9, highCloud: 6 },
];

for (const { name, day, highCloud } of daylightScenarios) {
  const firstSlot = Date.UTC(2026, 11, day, 14) / 1000;
  const start = firstSlot + 45 * 60;
  const end = firstSlot + 17 * hour;
  const hours = sample.hours.slice(0, 24).map((slot, index) => {
    const time = firstSlot + index * hour;
    const daylight = time >= end;
    return {
      ...slot,
      time,
      daylight,
      score: daylight ? null : 4,
      layers: [3, 2, daylight ? highCloud : 6],
      moonlight: 0,
      rainShare: 0,
      uncertain: false,
      seeing: 4,
      humidity: 70,
      hasCloudLayers: true,
      hasPrecipitation: true,
    };
  });
  const forecast = { ...sample, start, end, hours };
  forecast.observingWindows = observingWindows(forecast, 53.43, 14.55);
  writeFileSync(new URL(`${name}.png`, output), await renderSkyChartPng(forecast, null));
}

const lunarScenarios = [
  { day: 17, name: '10-quarter-moon-and-wind', windy: true },
  { day: 23, name: '11-full-moon-and-calm' },
  {
    day: 17,
    name: '12-cloud-layer-colors',
    clouds: (hour, layer) => [0, 25, 50, 75, 100, 50][(Math.floor(hour / 4) + layer) % 6],
  },
];
for (const { day, name, windy, clouds } of lunarScenarios) {
  const firstSlot = Date.UTC(2026, 11, day, 14) / 1000;
  const times = Array.from({ length: 48 }, (_, index) => firstSlot + (index - 12) * hour);
  const cloudCover = (time, layer) => clouds?.((time - times[0]) / hour, layer) ?? [5, 3, 8][layer];
  const wind = (time) => {
    const index = (time - firstSlot) / hour;
    if (!windy || index < 3 || index >= 11) return [8, 15, 290];
    return index < 7 ? [15, 31, 310] : [27, 49, 330];
  };
  const hourly = { time: times };
  for (const model of MODELS) {
    for (const [variable, get] of Object.entries({
      cloud_cover_low: (time) => cloudCover(time, 0),
      cloud_cover_mid: (time) => cloudCover(time, 1),
      cloud_cover_high: (time) => cloudCover(time, 2),
      precipitation: () => 0,
      relative_humidity_2m: () => 65,
      temperature_2m: (time) =>
        Math.round(2 + 3 * Math.cos(((time - firstSlot) / (24 * hour)) * 2 * Math.PI)),
      wind_speed_250hPa: () => 48,
      wind_speed_10m: (time) => wind(time)[0],
      wind_gusts_10m: (time) => wind(time - hour)[1],
      wind_direction_10m: (time) => wind(time)[2],
    })) {
      hourly[`${variable}_${model}`] = times.map(get);
    }
  }
  const daily = {
    sunrise: [firstSlot - 7 * hour, firstSlot + 17 * hour],
    sunset: [firstSlot + 45 * 60, firstSlot + 24 * hour + 45 * 60],
  };
  const site = { latitude: 53.43, longitude: 14.55 };
  const forecast = {
    ...sample,
    ...buildNight({ daily, hourly }, null, new Date(firstSlot * 1000), site),
    chartUpdatedAt: firstSlot * 1000,
    forecastFetchedAt: (firstSlot - hour) * 1000,
  };
  forecast.observingWindows = observingWindows(forecast, site.latitude, site.longitude);
  writeFileSync(new URL(`${name}.png`, output), await renderSkyChartPng(forecast, null));
}
