import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const script = fileURLToPath(new URL('../scripts/rollback-remote.cjs', import.meta.url));
const current = 'release-20261203010000';
const selected = 'release-20261202010000';
const invalid = 'release-20261201010000';
const transaction = 'a'.repeat(32);
const paths = [
  'app.js',
  'startup.cjs',
  'package.json',
  'package-lock.json',
  'src',
  'scripts',
  'activity',
  'public/activity',
];

test('rollback replaces the selected code and recovers the previous release without changing private state', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ptma-rollback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (base, relative, value) => {
    const file = join(base, relative);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, value);
  };
  const makeRelease = (base, label, valid = true) => {
    const manifest = { name: 'rollback-test', version: '1.0.0' };
    for (const folder of ['src', 'scripts', 'activity', 'public/activity']) {
      write(base, `${folder}/code.txt`, label);
    }
    write(base, 'app.js', label);
    write(base, 'startup.cjs', label);
    write(base, 'package.json', valid ? JSON.stringify(manifest) : '{');
    write(
      base,
      'package-lock.json',
      JSON.stringify({
        ...manifest,
        lockfileVersion: 3,
        packages: { '': manifest },
      }),
    );
  };
  const app = join(root, 'app');
  makeRelease(app, 'current');
  write(app, 'config/release.json', JSON.stringify({ release: current }));
  write(app, 'src/latest-only.txt', 'live code');
  for (const [file, value] of [
    ['.env', 'private'],
    ['data/bot.sqlite', 'state'],
    ['config/site.json', 'settings'],
  ])
    write(app, file, value);
  for (const [id, valid] of [
    [selected, true],
    [invalid, false],
  ]) {
    const source = join(root, id);
    makeRelease(source, id, valid);
    execFileSync('tar', ['-czf', join(root, id + '.tar.gz'), '-C', source, ...paths]);
  }
  const run = (action, target = selected, expected = current) =>
    spawnSync(process.execPath, [script, root, action, expected, target, transaction], {
      encoding: 'utf8',
      env: { ...process.env, npm_config_offline: 'true' },
    });
  const success = (action) => {
    const result = run(action);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const read = (file) => readFileSync(join(app, file), 'utf8');
  const release = () => JSON.parse(read('config/release.json')).release;
  assert.deepEqual(JSON.parse(success('list')), { current, releases: [selected, invalid] });
  assert.match(run('apply', selected, invalid).stderr, /Release changed/);
  success('apply');
  assert.equal(release(), selected);
  assert.equal(read('src/code.txt'), selected);
  assert.equal(existsSync(join(app, 'src/latest-only.txt')), false);
  assert.match(JSON.parse(read('tmp/reload-request.json')).id, /^release-[a-zA-Z0-9]+$/);
  assert.equal(read('.env'), 'private');
  assert.equal(read('data/bot.sqlite'), 'state');
  success('restore');
  assert.equal(release(), current);
  assert.equal(read('src/latest-only.txt'), 'live code');
  assert.equal(read('config/site.json'), 'settings');
  success('finish');
  assert.equal(existsSync(join(root, `.rollback-${transaction}`)), false);
  assert.notEqual(run('apply', invalid).status, 0);
  assert.equal(release(), current);
  assert.equal(read('src/latest-only.txt'), 'live code');
  assert.equal(existsSync(join(root, `.rollback-${transaction}`)), false);
});
