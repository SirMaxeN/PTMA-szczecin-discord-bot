const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const releasePattern = /^release-\d{14}$/;
const packagePaths = [
  'app.js',
  'startup.cjs',
  'package.json',
  'package-lock.json',
  'src',
  'scripts',
  'activity',
  'public/activity',
];
const managedPaths = [...packagePaths, 'config/release.json'];

function isDirectory(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false })?.isDirectory() === true;
}

function isFile(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() === true;
}

function run(root, action, original, selected, transaction) {
  if (!root || !path.isAbsolute(root) || path.normalize(root) !== root || !isDirectory(root))
    throw new Error('Invalid deployment directory.');
  const app = path.join(root, 'app');
  if (!isDirectory(app)) throw new Error('Application directory is unavailable.');
  const releaseFile = path.join(app, 'config/release.json');
  const currentRelease = () => JSON.parse(fs.readFileSync(releaseFile, 'utf8')).release;
  if (action === 'list') {
    const releases = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^release-\d{14}\.tar\.gz$/.test(entry.name))
      .map((entry) => entry.name.slice(0, -7))
      .sort()
      .reverse();
    console.log(JSON.stringify({ current: currentRelease(), releases }));
    return;
  }
  if (
    !releasePattern.test(original ?? '') ||
    !releasePattern.test(selected ?? '') ||
    original === selected ||
    !/^[a-f0-9]{32}$/.test(transaction ?? '')
  )
    throw new Error('Invalid rollback request.');

  const work = path.join(root, `.rollback-${transaction}`);
  const incoming = path.join(work, 'incoming');
  const previous = path.join(work, 'previous');
  const rejected = path.join(work, 'rejected');
  const lock = path.join(root, '.release-operation');
  const rename = (from, to, entry) => {
    const target = path.join(to, entry);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(path.join(from, entry), target);
  };
  const removeWork = () => fs.rmSync(work, { recursive: true, force: true });
  const install = () =>
    execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts'], {
      cwd: app,
      shell: process.platform === 'win32',
      stdio: 'inherit',
    });
  const restart = () => {
    const tmp = path.join(app, 'tmp');
    fs.mkdirSync(tmp, { recursive: true });
    const request = path.join(tmp, `reload-${transaction}.json`);
    fs.writeFileSync(
      request,
      JSON.stringify({
        id: `release-${randomUUID().replaceAll('-', '')}`,
        action: 'restart',
        expires: Date.now() + 600000,
      }),
      { mode: 0o600 },
    );
    fs.renameSync(request, path.join(tmp, 'reload-request.json'));
    const trigger = path.join(tmp, 'restart.txt');
    fs.closeSync(fs.openSync(trigger, 'a'));
    fs.utimesSync(trigger, new Date(), new Date());
  };
  const restore = () => {
    for (const entry of [...managedPaths].reverse()) {
      if (!fs.existsSync(path.join(previous, entry))) continue;
      if (fs.existsSync(path.join(app, entry))) rename(app, rejected, entry);
      rename(previous, app, entry);
    }
    install();
    restart();
  };
  const requireCurrent = (expected) => {
    if (currentRelease() !== expected)
      throw new Error('Release changed. Restart the rollback picker.');
  };

  fs.mkdirSync(lock);
  try {
    if (action === 'apply') {
      requireCurrent(original);
      const archive = path.join(root, `${selected}.tar.gz`);
      if (!isFile(archive)) throw new Error('The selected release archive no longer exists.');
      fs.mkdirSync(work, { mode: 0o700 });
      let moved = false;
      try {
        fs.mkdirSync(incoming);
        const entries = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' })
          .trim()
          .split(/\r?\n/);
        if (
          entries.some(
            (entry) =>
              entry.split('/').includes('..') ||
              !packagePaths.some((allowed) => entry === allowed || entry.startsWith(allowed + '/')),
          )
        )
          throw new Error('The release archive includes unexpected paths.');
        execFileSync('tar', ['-xzf', archive, '-C', incoming]);
        for (const entry of packagePaths) {
          const item = path.join(incoming, entry);
          if (!(isFile(item) || isDirectory(item)))
            throw new Error(`Incomplete release archive: ${entry}`);
        }
        fs.mkdirSync(path.join(incoming, 'config'));
        fs.writeFileSync(
          path.join(incoming, 'config/release.json'),
          JSON.stringify({ release: selected }),
        );
        for (const entry of managedPaths) {
          if (!fs.existsSync(path.join(app, entry)))
            throw new Error(`Missing production path: ${entry}`);
        }
        for (const entry of managedPaths) {
          rename(app, previous, entry);
          moved = true;
          rename(incoming, app, entry);
        }
        install();
        restart();
      } catch (error) {
        if (moved) {
          try {
            restore();
          } catch (recoveryError) {
            throw new Error(
              `Rollback failed and recovery is incomplete. Recovery directory: ${path.basename(work)}. ${recoveryError.message}`,
            );
          }
        }
        removeWork();
        throw error;
      }
    } else if (action === 'restore') {
      requireCurrent(selected);
      if (!isDirectory(work)) throw new Error('Rollback recovery files are missing.');
      restore();
    } else if (action === 'finish') {
      if (isDirectory(work)) removeWork();
    } else {
      throw new Error('Unknown rollback operation.');
    }
  } finally {
    fs.rmdirSync(lock);
  }
}

try {
  run(...process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
