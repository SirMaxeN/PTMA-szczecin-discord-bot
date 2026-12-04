const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { parseEnv } = require('node:util');
process.chdir(__dirname);
try {
  const envFile = process.env.ENV_FILE || join(__dirname, '.env');
  process.loadEnvFile(envFile);
  const { DISCORD_PUBLIC_KEY, DATABASE_PATH } = parseEnv(readFileSync(envFile, 'utf8'));
  // Use the configured verifier and the same database as scheduled maintenance.
  if (DISCORD_PUBLIC_KEY) process.env.DISCORD_PUBLIC_KEY = DISCORD_PUBLIC_KEY;
  if (DATABASE_PATH) process.env.DATABASE_PATH = DATABASE_PATH;
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
import('./app.js').catch(() => {
  console.error('Forum bot startup failed.');
  process.exit(1);
});
