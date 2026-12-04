import { openForecast, reportForecastError } from './timeline.js';

async function loadForecast() {
  const response = await fetch('./data.json');
  if (!response.ok) throw new Error('Forecast unavailable');
  const data = await response.json();
  await openForecast(data, data.statusLabel);
}

loadForecast().catch(reportForecastError);
