import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPairSync, sign } from 'node:crypto';
import { ActivityHttp } from '../src/activity/ActivityHttp.js';
import { InteractionServer } from '../src/http/InteractionServer.js';
import { Commands } from '../src/discord/Commands.js';
import { DiscordApi } from '../src/discord/DiscordApi.js';
import pl from '../src/locales/activity.pl.json' with { type: 'json' };
import { cameraPanel } from '../src/discord/messages/cameraPanel.js';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function activityEnabled(t, value) {
  const previous = process.env.ACTIVITY_ENABLED;
  process.env.ACTIVITY_ENABLED = value;
  t.after(() => {
    if (previous === undefined) delete process.env.ACTIVITY_ENABLED;
    else process.env.ACTIVITY_ENABLED = previous;
  });
}

const database = { commandRoles: () => ['moderator'] };
const member = { user: { id: '3' }, permissions: '0', roles: [] };
const button = {
  type: 3,
  application_id: '10',
  guild_id: '1',
  channel_id: '2',
  member,
  message: { author: { id: '10', bot: true } },
  data: { custom_id: 'allsky:open' },
};

test('public viewer is restricted to the configured guild and a genuine bot panel', async (t) => {
  activityEnabled(t, 'true');
  const commands = new Commands(database, {}, {}, '1');
  assert.deepEqual(await commands.handle(button), { type: 12 });
  for (const change of [
    { guild_id: '4' },
    { guild_id: undefined },
    { member: undefined },
    { message: { author: { id: '11', bot: true } } },
    { message: { author: { id: '10', bot: false } } },
  ]) {
    const response = await commands.handle({ ...button, ...change });
    assert.equal(response.type, 4);
    assert.equal(response.data.flags, 64);
  }
  const unconfigured = new Commands(database, {}, {}, undefined);
  assert.equal((await unconfigured.handle(button)).type, 4);
});

test('public viewer does not grant setup or panel publishing permissions', async (t) => {
  activityEnabled(t, 'true');
  const commands = new Commands(database, {}, {}, '1');
  for (const data of [{ custom_id: 'setup:3:menu' }, { custom_id: 'allsky:open:extra' }])
    assert.equal((await commands.handle({ ...button, data })).type, 4);
  for (const name of ['setup', 'skycam', 'forum'])
    assert.equal((await commands.handle({ ...button, type: 2, data: { name } })).type, 4);
});

test('the 14-day button launches only from the configured weather channel', async (t) => {
  activityEnabled(t, 'true');
  const commands = new Commands(
    { ...database, weatherPost: () => ({ channel: '2' }) },
    {},
    {},
    '1',
    null,
    {},
  );
  const forecast = { ...button, data: { custom_id: 'sky:timeline' } };
  assert.deepEqual(await commands.handle(forecast), { type: 12 });
  assert.equal((await commands.handle({ ...forecast, channel_id: '3' })).data.flags, 64);
});

test('the forecast guide replies privately with a PNG from a genuine bot message', async () => {
  const commands = new Commands(database, {}, {}, '1');
  const interaction = { ...button, data: { custom_id: 'sky:guide' } };
  const deferred = await commands.handle(interaction);
  assert.deepEqual(deferred.response, { type: 5, data: { flags: 64 } });
  const result = await deferred.complete();
  assert.equal(result.files[0].contentType, 'image/png');
  assert.equal(result.files[0].data.subarray(1, 4).toString(), 'PNG');
  assert.equal(result.attachments[0].filename, result.files[0].name);
  assert.deepEqual(result.allowed_mentions, { parse: [] });
  for (const change of [{ guild_id: '4' }, { message: { author: { id: '11', bot: true } } }]) {
    const denied = await commands.handle({ ...interaction, ...change });
    assert.equal(denied.type, 4);
    assert.equal(denied.data.flags, 64);
  }
});

test('authorized publisher sends a permanent panel without mentions or expiring links', async (t) => {
  activityEnabled(t, 'true');
  const sent = [];
  const discord = new DiscordApi('unused');
  discord.validateChannel = async (guild, channel) =>
    assert.deepEqual([guild, channel], ['1', '5']);
  discord.request = async (...args) => sent.push(args);
  const commands = new Commands(database, {}, discord, '1');
  const interaction = {
    ...button,
    id: '20',
    type: 2,
    locale: 'pl',
    member: { ...member, roles: ['moderator'] },
    data: { name: 'skycam', options: [{ name: 'channel', value: '5' }] },
  };
  const deferred = await commands.handle(interaction);
  assert.equal(deferred.response.data.flags, 64);
  assert.equal(sent.length, 0);
  const result = await deferred.complete();
  assert.match(result.content, /<#5>/);
  const [path, method, payload] = sent[0];
  assert.equal(path, 'channels/5/messages');
  assert.equal(method, 'POST');
  assert.equal(payload.flags, undefined);
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  assert.equal(payload.enforce_nonce, true);
  assert.deepEqual(payload.components[0].components[0], {
    type: 2,
    style: 1,
    custom_id: 'allsky:open',
    label: pl.button,
  });
  assert.doesNotMatch(JSON.stringify(payload), /https?:|token|password/);
});

test('disabled Activity has a private response and cannot publish or launch', async (t) => {
  activityEnabled(t, 'false');
  const commands = new Commands(database, {}, {}, '1');
  for (const interaction of [
    button,
    { ...button, type: 2, data: { name: 'skycam' }, member: { ...member, permissions: '8' } },
  ]) {
    const response = await commands.handle(interaction);
    assert.equal(response.type, 4);
    assert.equal(response.data.flags, 64);
  }
});

async function serve(t, activity) {
  const server = createServer(async (req, res) => {
    if (!(await activity.handle(req, res))) {
      res.writeHead(418);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('the Activity routes the configured channel to the forecast and serves versioned images', async (t) => {
  const png = Buffer.from([137, 80, 78, 71]);
  const base = await serve(
    t,
    new ActivityHttp({
      enabled: true,
      applicationId: '10',
      forecastChannel: () => '2',
      forecast: {
        snapshot: async () => ({
          metadata: { assets: { timeline: { image: 'timeline.png?v=42' } } },
        }),
        image: (revision, name) => (revision === '42' && name === 'timeline' ? png : undefined),
      },
    }),
  );
  const config = await (await fetch(`${base}/activity/config.json?channel=2`)).json();
  assert.equal(config.forecast, true);
  const entry = `${base}/activity/forecast/`;
  const redirect = await fetch(entry, { redirect: 'manual' });
  assert.equal(redirect.status, 308);
  const location = redirect.headers.get('location');
  assert.match(location, /^\.\/v-[a-f0-9]{16}\/$/);
  const view = new URL(location, entry);
  const html = await (await fetch(view)).text();
  assert.match(html, /src="live\.js"/);
  assert.match(html, /id="forecast-guide"/);
  assert.doesNotMatch(html, /forecastPreview|data:image\/png/);
  const live = await (await fetch(new URL('live.js', view))).text();
  assert.match(live, /fetch\('\.\/data\.json'\)/);
  assert.doesNotMatch(live, /forecastPreview/);
  for (const asset of ['styles.css', 'timeline.js'])
    assert.equal((await fetch(new URL(asset, view))).status, 200);
  const app = await (await fetch(`${base}/activity/app.js`)).text();
  assert.ok(app.includes(location.slice(4, -1)));
  const data = await (await fetch(new URL('data.json', view))).json();
  const image = await fetch(new URL(data.assets.timeline.image, view));
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
  assert.equal((await fetch(`${base}/activity/forecast/timeline.png?v=old`)).status, 404);
});

test('Activity serves built assets with restrictive headers and explicit public configuration', async (t) => {
  const base = await serve(
    t,
    new ActivityHttp({
      applicationId: '10',
      basePath: '/bot',
      streamPath: '/camera/index.m3u8',
      enabled: true,
    }),
  );
  for (const prefix of ['/activity', '/bot/activity']) {
    const redirect = await fetch(`${base}${prefix}`, { redirect: 'manual' });
    assert.equal(redirect.status, 308);
    assert.equal(redirect.headers.get('location'), `${prefix}/`);
    for (const path of ['/', '/app.js', '/styles.css', '/config.json']) {
      const response = await fetch(`${base}${prefix}${path}`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.match(response.headers.get('content-security-policy'), /connect-src 'self'/);
      if (path === '/config.json')
        assert.deepEqual(await response.json(), {
          applicationId: '10',
          cameras: [{ id: 'allsky', name: 'AllSky', streamPath: '/camera/index.m3u8' }],
          enabled: true,
        });
    }
  }
  assert.equal((await fetch(`${base}/health`)).status, 418);
  assert.equal(
    (await fetch(`${base}/activity/app.js`, { method: 'HEAD' })).headers.get('content-type'),
    'text/javascript; charset=utf-8',
  );
  assert.equal(await (await fetch(`${base}/activity/app.js`, { method: 'HEAD' })).text(), '');
  assert.equal((await fetch(`${base}/activity/config.json`, { method: 'POST' })).status, 405);
  for (const path of ['/.env', '/%2e%2e%2f.env', '/secrets.json', '/unknown.js'])
    assert.equal((await fetch(`${base}/activity${path}`)).status, 404);
});

test('Activity rejects external, protocol-relative and malformed stream configuration', async (t) => {
  for (const streamPath of [
    undefined,
    'https://example.org/feed',
    '//example.org/feed',
    '/\\example.org/feed',
    '/camera\r\nInjected: yes',
  ]) {
    const base = await serve(t, new ActivityHttp({ applicationId: '10', streamPath }));
    assert.equal((await fetch(`${base}/activity/config.json`)).status, 503);
  }
});

test('adding public assets preserves signed interaction verification and launch callbacks', async (t) => {
  activityEnabled(t, 'true');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const hex = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
  const server = new InteractionServer(
    hex,
    '10',
    new Commands(database, {}, {}, '1'),
    new ActivityHttp({ applicationId: '10', streamPath: '/camera/index.m3u8' }),
  );
  await server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.server.address().port}`;
  assert.equal((await fetch(`${base}/activity/config.json`)).status, 200);
  const body = JSON.stringify({ ...button, id: '30', token: 'test-interaction' });
  assert.equal((await fetch(`${base}/interactions`, { method: 'POST', body })).status, 401);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = sign(null, Buffer.from(timestamp + body), privateKey).toString('hex');
  const response = await fetch(`${base}/interactions`, {
    method: 'POST',
    body,
    headers: { 'x-signature-timestamp': timestamp, 'x-signature-ed25519': signature },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { type: 12 });
});

test('panel artwork is a normal attachment, with no embed and the same launch button', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'panel-upload-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, 'banner.png');
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  writeFileSync(file, png);
  const panel = cameraPanel(pl, file);
  assert.equal(panel.body.content, '');
  assert.deepEqual(panel.body.embeds, []);
  assert.deepEqual(panel.body.attachments, [
    { id: 0, filename: 'allsky.png', description: pl.bannerDescription },
  ]);
  assert.equal(panel.body.components[0].components[0].custom_id, 'allsky:open');
  assert.deepEqual(panel.files[0].data, png);
  writeFileSync(file, 'invalid');
  assert.throws(() => cameraPanel(pl, file), /Invalid PNG/);
});

test('Discord uploads preserve multipart attachment bytes and JSON components', async (t) => {
  const api = new DiscordApi('test-token', 'https://example.org/api');
  const data = Buffer.from('89504e470d0a1a0a', 'hex');
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const request = new Request(url, init);
    assert.match(request.headers.get('content-type'), /multipart\/form-data; boundary=/);
    const form = await request.formData();
    assert.deepEqual(JSON.parse(form.get('payload_json')), {
      embeds: [],
      attachments: [{ id: 0, filename: 'allsky.png' }],
    });
    const file = form.get('files[0]');
    assert.equal(file.name, 'allsky.png');
    assert.equal(file.type, 'image/png');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), data);
    return Response.json({ id: '42' });
  });
  assert.deepEqual(
    await api.request(
      'channels/2/messages/42',
      'PATCH',
      { embeds: [], attachments: [{ id: 0, filename: 'allsky.png' }] },
      [{ name: 'allsky.png', contentType: 'image/png', data }],
    ),
    { id: '42' },
  );
});

test('only the configured PNG banner is served and the private directory is not exposed', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'activity-banner-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const bannerFile = join(directory, 'approved.png');
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0+0AAAAASUVORK5CYII=',
    'base64',
  );
  writeFileSync(bannerFile, png);
  writeFileSync(join(directory, 'private.txt'), 'private');
  const base = await serve(t, new ActivityHttp({ bannerFile }));
  const response = await fetch(`${base}/activity/panel-banner.png`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  assert.equal((await fetch(`${base}/activity/private.txt`)).status, 404);
  writeFileSync(bannerFile, 'not a PNG');
  assert.equal((await fetch(`${base}/activity/panel-banner.png`)).status, 503);
});
