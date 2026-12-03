const { lstatSync, readFileSync, readdirSync, unlinkSync } = require('node:fs');
const { isAbsolute, join, normalize } = require('node:path');

const releaseName = /^release-\d{14}$/;
const retainedBackups = 2;

function archives(directory, pattern) {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && pattern.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function prune(root, release) {
  if (!root || !isAbsolute(root) || normalize(root) !== root || !releaseName.test(release ?? ''))
    throw new Error('Provide an absolute deployment directory and the verified release ID.');

  const backups = join(root, 'backups');
  if (![root, backups].every((directory) => lstatSync(directory).isDirectory()))
    throw new Error('Expected real deployment and backup directories.');
  const deployed = JSON.parse(readFileSync(join(root, 'app', 'config', 'release.json'), 'utf8'));
  if (deployed.release !== release)
    throw new Error('Deployment changed after verification. Retention was skipped.');

  const currentPackage = `${release}.tar.gz`;
  const currentBackup = `code-${currentPackage}`;
  const packages = archives(root, /^release-\d{14}\.tar\.gz$/);
  const copies = archives(backups, /^code-release-\d{14}\.tar\.gz$/);
  if (!packages.includes(currentPackage) || !copies.includes(currentBackup))
    throw new Error(
      'Current release package or rollback backup is missing. Retention was skipped.',
    );

  const oldPackages = packages.filter((name) => name < currentPackage).slice(0, -retainedBackups);
  const oldCopies = copies.filter((name) => name <= currentBackup).slice(0, -retainedBackups);
  let bytes = 0;
  for (const [directory, names] of [
    [root, oldPackages],
    [backups, oldCopies],
  ]) {
    for (const name of names) {
      const path = join(directory, name);
      const file = lstatSync(path);
      if (!file.isFile()) continue;
      unlinkSync(path);
      bytes += file.size;
    }
  }
  return { packagesRemoved: oldPackages.length, backupsRemoved: oldCopies.length, bytes };
}

const [root, release] = process.argv.slice(2);
try {
  console.log(JSON.stringify(prune(root, release)));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
