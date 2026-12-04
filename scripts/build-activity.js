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
const observingOutput = new URL('observing-map/', output);
const observingSource = new URL('../activity/observing-map/', import.meta.url);
const vendor = new URL('vendor/', observingOutput);
const dependencies = new URL('../node_modules/', import.meta.url);
await mkdir(vendor, { recursive: true });
const mapHtml = await readFile(new URL('index.html', observingSource), 'utf8');
const mapScript = await readFile(new URL('map.js', observingSource), 'utf8');
const mapStyles = await readFile(new URL('styles.css', observingSource));
const mapWeather = await readFile(new URL('weather-field.js', observingSource));
const mapVersion = createHash('sha256')
  .update(mapHtml)
  .update(mapScript)
  .update(mapStyles)
  .update(mapWeather)
  .digest('hex')
  .slice(0, 16);
await writeFile(
  new URL('index.html', observingOutput),
  mapHtml
    .replace(/<script type="importmap">[\s\S]*?<\/script>/, '')
    .replace('src="/map.js"', `src="/map.js?v=${mapVersion}"`)
    .replace('href="/styles.css"', `href="/styles.css?v=${mapVersion}"`)
    .replaceAll('href="/', 'href="./')
    .replaceAll('src="/', 'src="./')
    .replace('<body>', '<body data-map-root="./">'),
);
await writeFile(
  new URL('map.js', observingOutput),
  mapScript
    .replace("from 'leaflet'", "from './vendor/leaflet.mjs'")
    .replace("'./weather-field.js'", `'./weather-field.js?v=${mapVersion}'`)
    .replace(
      "import('@maplibre/maplibre-gl-leaflet')",
      "import('./vendor/leaflet-maplibre-gl.mjs')",
    ),
);
const adapter = await readFile(
  new URL('@maplibre/maplibre-gl-leaflet/dist/leaflet-maplibre-gl.mjs', dependencies),
  'utf8',
);
await writeFile(
  new URL('leaflet-maplibre-gl.mjs', vendor),
  adapter
    .replace('from "leaflet"', 'from "./leaflet.mjs"')
    .replace('from "maplibre-gl"', 'from "./maplibre-gl.mjs"'),
);
await writeFile(new URL('styles.css', observingOutput), mapStyles);
await writeFile(new URL('weather-field.js', observingOutput), mapWeather);
await copyFile(
  new URL('leaflet/dist/leaflet.css', dependencies),
  new URL('leaflet.css', observingOutput),
);
await copyFile(
  new URL('leaflet/dist/leaflet-src.esm.js', dependencies),
  new URL('leaflet.mjs', vendor),
);
await copyFile(
  new URL('maplibre-gl/dist/maplibre-gl.css', dependencies),
  new URL('maplibre-gl.css', observingOutput),
);
for (const name of ['maplibre-gl.mjs', 'maplibre-gl-shared.mjs', 'maplibre-gl-worker.mjs'])
  await copyFile(new URL(`maplibre-gl/dist/${name}`, dependencies), new URL(name, vendor));
console.log('Activity assets built.');
