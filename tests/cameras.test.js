import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CameraCatalog } from '../src/activity/CameraCatalog.js';
import { mediaRequest } from '../activity/mediaRequest.js';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'camera-catalog-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'cameras.json');
}
const camera = (id) => ({ id, name: `Camera ${id}`, streamPath: `/camera-${id}/index.m3u8` });

test('multiple cameras retain independent proxy paths and discard private fields', (t) => {
  const camerasFile = fixture(t);
  writeFileSync(
    camerasFile,
    JSON.stringify({ cameras: [{ ...camera('a'), internalNote: 'private' }, camera('b')] }),
  );
  const catalog = new CameraCatalog({ camerasFile });
  assert.deepEqual(catalog.list(), [camera('a'), camera('b')]);
  writeFileSync(camerasFile, JSON.stringify({ cameras: [camera('c')] }));
  assert.deepEqual(catalog.list(), [camera('c')]);
});

test('camera catalog rejects invalid entries, duplicate ids and oversized lists', (t) => {
  const camerasFile = fixture(t);
  const catalog = new CameraCatalog({ camerasFile });
  for (const cameras of [
    [],
    [camera('a'), camera('a')],
    [{ ...camera('a'), name: '' }],
    [{ ...camera('a'), id: '../a' }],
    [{ ...camera('a'), streamPath: '//example.org/feed' }],
    [{ ...camera('a'), streamPath: 'https://example.org/feed' }],
    Array.from({ length: 17 }, (_, i) => camera(`c${i}`)),
    null,
    [null],
  ]) {
    writeFileSync(camerasFile, JSON.stringify({ cameras }));
    assert.throws(() => catalog.list());
  }
  writeFileSync(camerasFile, ' '.repeat(65537));
  assert.throws(() => catalog.list(), /too large/);
  writeFileSync(camerasFile, '{broken');
  assert.throws(() => catalog.list());
});

test('legacy single-camera setting remains supported without a camera file', () => {
  assert.deepEqual(new CameraCatalog({ streamPath: '/camera/index.m3u8?variant=main' }).list(), [
    { id: 'allsky', name: 'AllSky', streamPath: '/camera/index.m3u8?variant=main' },
  ]);
});

test('media requests preserve session queries, range headers and abort signals', () => {
  const controller = new AbortController();
  const context = { url: 'https://example.org/camera/video1_seg42.mp4?session=test-value' };
  const init = { headers: { Range: 'bytes=0-100' }, signal: controller.signal };
  const request = mediaRequest(context, init);
  assert.equal(request.url, context.url);
  assert.equal(request.headers.get('range'), 'bytes=0-100');
  assert.equal(request.credentials, 'omit');
  controller.abort();
  assert.equal(request.signal.aborted, true);
  assert.equal(mediaRequest(context, {}).url, context.url);
  const playlist = { url: 'https://example.org/camera/video1_stream.m3u8?session=test-value' };
  assert.equal(mediaRequest(playlist, {}).url, playlist.url);
});
