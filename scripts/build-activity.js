import { build } from 'esbuild';
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { renderForecastGuidePng, withForecastGuide } from './forecast-guide.js';
import { fileURLToPath } from 'node:url';
const output = new URL('../public/activity/', import.meta.url);
const forecastFiles = ['index.html', 'styles.css', 'timeline.js', 'live.js'];
const forecastAssets = await Promise.all(
  forecastFiles.map((name) => readFile(new URL(`../activity/forecast/${name}`, import.meta.url))),
);
forecastAssets[0] = Buffer.from(withForecastGuide(forecastAssets[0].toString('utf8')));
const guideImage = await renderForecastGuidePng();
const forecastHash = createHash('sha256');
for (const asset of forecastAssets) forecastHash.update(asset);
forecastHash.update(guideImage);
const forecastVersion = forecastHash.digest('hex').slice(0, 16);
await mkdir(output, { recursive: true });
await build({
  entryPoints: [fileURLToPath(new URL('../activity/main.js', import.meta.url))],
  outfile: fileURLToPath(new URL('app.js', output)),
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2022'],
  sourcemap: false,
  define: { FORECAST_ACTIVITY_VERSION: JSON.stringify(forecastVersion) },
});
for (const name of ['index.html', 'styles.css'])
  await copyFile(new URL(`../activity/${name}`, import.meta.url), new URL(name, output));
await mkdir(new URL('forecast/', output), { recursive: true });
for (const [index, name] of forecastFiles.entries())
  await writeFile(new URL(`forecast/${name}`, output), forecastAssets[index]);
await writeFile(new URL('forecast/version.txt', output), forecastVersion);
await writeFile(new URL('forecast/guide.png', output), guideImage);
const version = createHash('sha256')
  .update(await readFile(new URL('app.js', output)))
  .digest('hex')
  .slice(0, 16);
const html = await readFile(new URL('index.html', output), 'utf8');
await writeFile(
  new URL('index.html', output),
  html
    .replace('./app.js', `./app.js?v=${version}`)
    .replace('./styles.css', `./styles.css?v=${version}`),
);
console.log('Activity assets built.');
