import { ActivityHttp } from './src/activity/ActivityHttp.js';
import { ForecastActivity } from './src/activity/ForecastActivity.js';
import { runtime } from './src/runtime.js';
import { InteractionServer } from './src/http/InteractionServer.js';

const app = runtime();
const server = new InteractionServer(
  process.env.DISCORD_PUBLIC_KEY,
  process.env.DISCORD_APPLICATION_ID,
  app.commands,
  new ActivityHttp({
    applicationId: process.env.DISCORD_APPLICATION_ID,
    basePath: process.env.HTTP_BASE_PATH,
    streamPath: process.env.ACTIVITY_STREAM_PATH,
    camerasFile: process.env.ACTIVITY_CAMERAS_FILE,
    bannerFile: process.env.ACTIVITY_BANNER_FILE,
    enabled: process.env.ACTIVITY_ENABLED === 'true',
    forecast: app.skyForecast ? new ForecastActivity(app.skyForecast) : null,
    forecastChannel: () => app.database.weatherPost(process.env.DISCORD_GUILD_ID || '').channel,
  }),
);
await server.listen(Number(process.env.PORT || 3001));
console.log('Forum Bot HTTP server started.');
let timer;
function schedule() {
  const delay = 60000 - (Date.now() % 60000);
  timer = setTimeout(async () => {
    try {
      await app.monitor.hourly();
    } catch {
      console.error('Hourly forum check failed.');
    }
    try {
      await app.cameraMonitor.run();
    } catch {
      console.error('Camera check failed.');
    }
    try {
      await app.weatherPosts.run();
    } catch {
      console.error('Weather maintenance failed.');
    }
    schedule();
  }, delay);
  timer.unref();
}
schedule();
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, async () => {
    clearTimeout(timer);
    await server.close();
    app.database.close();
  });
