import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Database } from '../src/storage/Database.js';
import { CameraCatalog } from '../src/activity/CameraCatalog.js';
import { CameraMonitor, nextCheck } from '../src/cameras/CameraMonitor.js';
import { probeCamera } from '../src/cameras/CameraProbe.js';
import { Commands } from '../src/discord/Commands.js';
import { FakeDiscord } from './helpers/FakeDiscord.js';

const camera = { id: 'allsky', name: 'AllSky', checkUrl: 'https://camera.example/hls/index.m3u8' };

function database(t) {
  const dir = mkdtempSync(join(tmpdir(), 'camera-test-'));
  const db = new Database(join(dir, 'test.sqlite'));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return db;
}

function setup(t, results) {
  const db = database(t);
  const discord = new FakeDiscord();
  const probes = [];
  const sleeps = [];
  const monitor = new CameraMonitor(
    db,
    discord,
    { monitored: () => [camera] },
    {
      probe: async (url) => {
        probes.push(url);
        const next = results.shift();
        return next === undefined ? { ok: true } : next;
      },
      sleep: async (ms) => sleeps.push(ms),
    },
  );
  return { db, discord, monitor, probes, sleeps };
}

const down = { ok: false, reason: 'playlist HTTP 404' };
const at = (iso) => new Date(iso);
const outageStart = +at('2026-12-01T10:00:00Z');
const after = (minutes) => new Date(outageStart + minutes * 60000);

test('existing camera settings retain the channel and cadence and default to a 30-minute threshold', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'camera-migration-'));
  const file = join(dir, 'test.sqlite');
  const legacy = new DatabaseSync(file);
  legacy.exec(`
    CREATE TABLE camera_settings(guild TEXT PRIMARY KEY,channel TEXT,interval INTEGER NOT NULL DEFAULT 360);
    INSERT INTO camera_settings VALUES('guild','alerts',60);
  `);
  legacy.close();
  const db = new Database(file);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  assert.deepEqual(
    { ...db.cameraSettings('guild') },
    { channel: 'alerts', interval: 60, outage_minutes: 30 },
  );
});

test('next checks align to local times, e.g. four times a day', () => {
  // 01:20 UTC is 02:20 in Warsaw in winter; the next 6-hour slot is 06:00 local.
  assert.equal(
    new Date(nextCheck(at('2026-12-01T01:20:31Z'), 360)).toISOString(),
    '2026-12-01T05:00:00.000Z',
  );
  assert.equal(
    new Date(nextCheck(at('2026-12-01T01:20:00Z'), 15)).toISOString(),
    '2026-12-01T01:30:00.000Z',
  );
});

test('a single failed probe is retried and does not post an outage', async (t) => {
  const { db, discord, monitor, probes, sleeps } = setup(t, [down, { ok: true }]);
  db.setCameraChannel('g', 'alerts');
  await monitor.run(at('2026-12-01T10:00:00Z'));
  assert.equal(probes.length, 2);
  assert.deepEqual(sleeps, [30000]);
  assert.equal(discord.messages.size, 0);
  assert.equal(db.cameraStatus('g', 'allsky').state, 'up');
});

test('outage posts one notice, refreshes it and deletes it on recovery', async (t) => {
  const { db, discord, monitor } = setup(t, Array(16).fill(down));
  db.setCameraChannel('g', 'alerts');
  for (let minutes = 0; minutes < 30; minutes += 5) {
    await monitor.run(after(minutes));
    assert.equal(discord.messages.size, 0);
    assert.equal(db.cameraStatus('g', 'allsky').next_check, +after(minutes + 5));
  }
  await monitor.run(after(30));
  assert.equal(discord.messages.size, 1);
  const [notice] = discord.messages.values();
  assert.equal(notice.channel_id, 'alerts');
  assert.match(notice.content, /AllSky nie działa/);
  assert.deepEqual(notice.allowed_mentions, { parse: [] });
  const status = db.cameraStatus('g', 'allsky');
  assert.equal(status.state, 'down');
  assert.equal(status.message, notice.id);
  // While down the camera is rechecked every 15 minutes, not after 6 hours.
  assert.equal(status.next_check, +after(45));
  await monitor.run(after(40));
  assert.equal(discord.calls.filter((call) => call.method === 'PATCH').length, 0);
  await monitor.run(after(45));
  assert.equal(discord.messages.size, 1);
  assert.equal(discord.calls.filter((call) => call.method === 'PATCH').length, 1);
  assert.equal(db.cameraStatus('g', 'allsky').since, status.since);
  await monitor.run(after(60));
  assert.equal(discord.messages.size, 0);
  const recovered = db.cameraStatus('g', 'allsky');
  assert.equal(recovered.state, 'up');
  assert.equal(recovered.message, null);
  assert.equal(new Date(recovered.next_check).toISOString(), '2026-12-01T17:00:00.000Z');
});

test('a short reset clears the pending outage; a later outage starts a new countdown', async (t) => {
  const { db, discord, monitor } = setup(t, [
    down,
    down,
    { ok: true },
    down,
    down,
    down,
    down,
    down,
    down,
  ]);
  db.setCameraChannel('g', 'alerts');
  db.setCameraOutageMinutes('g', 10);
  await monitor.run(after(0));
  await monitor.run(after(5));
  assert.equal(db.cameraStatus('g', 'allsky').state, 'up');
  assert.equal(discord.messages.size, 0);
  for (const minutes of [15, 20]) {
    await monitor.checkNow('g', after(minutes));
    assert.equal(discord.messages.size, 0);
  }
  assert.equal(db.cameraStatus('g', 'allsky').since, after(15).toISOString());
  await monitor.run(after(25));
  assert.equal(discord.messages.size, 1);
});

test('a notice removed by hand is not posted again during the same outage', async (t) => {
  const { db, discord, monitor } = setup(t, Array(8).fill(down));
  db.setCameraChannel('g', 'alerts');
  db.setCameraOutageMinutes('g', 10);
  for (const minutes of [0, 5, 10]) await monitor.run(after(minutes));
  discord.messages.clear();
  await monitor.run(after(15));
  assert.equal(discord.messages.size, 0);
  assert.equal(db.cameraStatus('g', 'allsky').dismissed, 1);
  // Recovery resets the flag, so the next outage is announced again.
  await monitor.run(at('2026-12-01T10:30:00Z'));
  assert.equal(db.cameraStatus('g', 'allsky').dismissed, 0);
});

test('changing the channel moves an active notice and disabling removes it', async (t) => {
  const { db, discord, monitor } = setup(t, Array(8).fill(down));
  db.setCameraChannel('g', 'old');
  db.setCameraOutageMinutes('g', 10);
  for (const minutes of [0, 5, 10]) await monitor.run(after(minutes));
  db.setCameraChannel('g', 'new');
  // The channel change resets the schedule, so the next minute checks again.
  await monitor.run(after(11));
  assert.deepEqual(
    [...discord.messages.values()].map((message) => message.channel_id),
    ['new'],
  );
  await monitor.disable('g');
  assert.equal(discord.messages.size, 0);
  assert.equal(db.cameraSettings('g').channel, null);
  assert.equal(db.cameraStatus('g', 'allsky').since, null);
  assert.equal(db.cameraGuilds().length, 0);
});

test('scheduled runs respect the configured interval and skip when busy', async (t) => {
  const { db, monitor, probes } = setup(t, []);
  db.setCameraChannel('g', 'alerts');
  db.setCameraInterval('g', 360);
  await monitor.run(at('2026-12-01T10:00:00Z'));
  await monitor.run(at('2026-12-01T10:30:00Z'));
  assert.equal(probes.length, 1);
  assert.ok(db.acquire('camera', 'someone-else'));
  await monitor.run(at('2026-12-01T17:00:00Z'));
  assert.equal(probes.length, 1);
  await assert.rejects(monitor.checkNow('g'), /już trwa/);
  db.release('camera', 'someone-else');
  await monitor.run(at('2026-12-01T17:00:00Z'));
  assert.equal(probes.length, 2);
  assert.throws(() => db.setCameraInterval('g', 7), /częstotliwość/);
});

test('camera catalog keeps check addresses away from viewers', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'camera-catalog-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'cameras.json');
  writeFileSync(
    file,
    JSON.stringify({
      cameras: [
        {
          id: 'allsky',
          name: 'AllSky',
          streamPath: '/camera/index.m3u8',
          checkUrl: camera.checkUrl,
        },
        { id: 'other', name: 'Other', streamPath: '/other/index.m3u8' },
      ],
    }),
  );
  const catalog = new CameraCatalog({ camerasFile: file });
  assert.ok(catalog.list().every((entry) => !('checkUrl' in entry)));
  assert.deepEqual(catalog.monitored(), [camera]);
  for (const checkUrl of [
    'http://camera.example/a.m3u8',
    'https://user:pass@camera.example/a',
    5,
  ]) {
    writeFileSync(
      file,
      JSON.stringify({ cameras: [{ id: 'a', name: 'A', streamPath: '/a', checkUrl }] }),
    );
    assert.throws(() => catalog.list(), /Invalid camera configuration/);
  }
  const single = new CameraCatalog({ streamPath: '/camera/index.m3u8', checkUrl: camera.checkUrl });
  assert.deepEqual(single.monitored(), [camera]);
});

test('probe follows playlist, variant and newest segment', async (t) => {
  let publishing = true;
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    if (!publishing) {
      res.writeHead(404);
      return res.end('no stream');
    }
    if (req.url === '/hls/index.m3u8') {
      res.writeHead(200, { 'Set-Cookie': 'session=abc; Path=/' });
      return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nvideo.m3u8\n');
    }
    if (req.url === '/hls/video.m3u8') {
      assert.equal(req.headers.cookie, 'session=abc');
      return res.end('#EXTM3U\n#EXTINF:5,\nseg1.mp4\n#EXTINF:5,\nseg2.mp4\n');
    }
    if (req.url === '/hls/seg2.mp4') return res.end(Buffer.alloc(4096, 1));
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/hls/index.m3u8`;
  assert.deepEqual(await probeCamera(url), { ok: true });
  assert.deepEqual(requests, ['/hls/index.m3u8', '/hls/video.m3u8', '/hls/seg2.mp4']);
  publishing = false;
  assert.deepEqual(await probeCamera(url), { ok: false, reason: 'playlist HTTP 404' });
  server.close();
  assert.equal((await probeCamera(url, { timeout: 2000 })).ok, false);
});

test('setup shows the AllSky section and saves its settings', async (t) => {
  const db = database(t);
  const discord = new FakeDiscord();
  discord.validateChannel = async () => {};
  const monitor = new CameraMonitor(db, discord, { monitored: () => [camera] });
  const commands = new Commands(db, {}, discord, '1', monitor);
  const member = { user: { id: 'u' }, permissions: '8', roles: [] };
  const click = (action, values) =>
    commands.handle({
      type: 3,
      guild_id: '1',
      member,
      data: { custom_id: `setup:u:${action}`, ...(values ? { values } : {}) },
    });
  const menu = await commands.handle({ type: 2, guild_id: '1', member, data: { name: 'setup' } });
  assert.ok(
    menu.data.components[0].components.some((button) => button.custom_id === 'setup:u:allsky'),
  );
  const panel = await click('allsky');
  assert.match(panel.data.content, /co 6 godzin \(4 razy dziennie\)/);
  assert.match(panel.data.content, /kontrola wyłączona/);
  assert.match(panel.data.content, /Alert po \*\*30 min\*\*/);
  const threshold = await click('allsky-outage-minutes', ['60']);
  assert.equal(threshold.type, 7);
  assert.equal(db.cameraSettings('1').outage_minutes, 60);
  assert.throws(() => db.setCameraOutageMinutes('1', 65), /próg alertu/);
  const saved = await click('allsky-interval', ['120']);
  assert.equal(saved.type, 7);
  assert.equal(db.cameraSettings('1').interval, 120);
  const channel = await click('allsky-channel', ['555']);
  assert.match((await channel.complete()).content, /<#555>/);
  assert.equal(db.cameraSettings('1').channel, '555');
});

test('help and AllSky panel fit in one Discord message', async (t) => {
  const { HelpView } = await import('../src/discord/views/HelpView.js');
  const { CameraMonitorView } = await import('../src/discord/views/CameraMonitorView.js');
  const interaction = { guild_id: '1', member: { user: { id: 'u' }, permissions: '8' } };
  assert.ok(HelpView.render(interaction).data.content.length <= 2000);
  const db = database(t);
  const cameras = Array.from({ length: 16 }, (_, index) => ({
    id: `camera-${index}`,
    name: 'Kamera '.repeat(11).slice(0, 80),
  }));
  db.setCameraChannel('1', '555');
  for (const item of cameras)
    db.saveCameraStatus('1', item.id, {
      state: 'down',
      since: '2026-12-01T10:00:00Z',
      checked: '2026-12-01T10:15:00Z',
      reason: 'playlist HTTP 404',
    });
  const panel = CameraMonitorView.render(interaction, db, { cameras: () => cameras });
  assert.ok(panel.data.content.length <= 2000, `panel has ${panel.data.content.length} chars`);
});
