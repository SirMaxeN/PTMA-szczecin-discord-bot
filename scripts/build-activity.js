import { build } from 'esbuild';
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const output = new URL('../public/activity/', import.meta.url);
await mkdir(output, { recursive: true });
await build({
  entryPoints: [fileURLToPath(new URL('../activity/main.js', import.meta.url))],
  outfile: fileURLToPath(new URL('app.js', output)),
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2022'],
  sourcemap: false,
});
for (const name of ['index.html', 'styles.css'])
  await copyFile(new URL(`../activity/${name}`, import.meta.url), new URL(name, output));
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
