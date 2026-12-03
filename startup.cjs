const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { parseEnv } = require('node:util');
process.chdir(__dirname);
try {
  const envFile = process.env.ENV_FILE || join(__dirname, '.env');
  process.loadEnvFile(envFile);
  const { DISCORD_PUBLIC_KEY } = parseEnv(readFileSync(envFile, 'utf8'));
  // The host can inject a stale key before startup. Use this application's configured verifier.
  if (DISCORD_PUBLIC_KEY) process.env.DISCORD_PUBLIC_KEY = DISCORD_PUBLIC_KEY;
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
import('./app.js').catch(() => {
  console.error('Forum bot startup failed.');
  process.exit(1);
});
