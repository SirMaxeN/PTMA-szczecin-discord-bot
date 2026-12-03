import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSkyChart, renderSkyChartPng } from '../src/discord/messages/skyChart.js';

const input =
  process.argv[2] ?? new URL('../tests/fixtures/sky-forecast-sample.json', import.meta.url);
const output = resolve(
  process.argv[3] ?? fileURLToPath(new URL('../local-artifacts/sky-chart.svg', import.meta.url)),
);
const forecast = JSON.parse(readFileSync(input, 'utf8'));
mkdirSync(dirname(output), { recursive: true });
writeFileSync(
  output,
  output.endsWith('.png') ? await renderSkyChartPng(forecast) : renderSkyChart(forecast),
);
console.log(`Rendered ${output}`);
