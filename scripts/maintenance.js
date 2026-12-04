import { runtime } from '../src/runtime.js';
import { WorkerRestart } from './WorkerRestart.js';
WorkerRestart.runRequested();
const app = runtime();
try {
  await app.monitor.hourly();
} catch {
  console.error('Forum maintenance failed.');
  process.exitCode = 1;
}
try {
  await app.cameraMonitor.run();
} catch {
  console.error('Camera maintenance failed.');
  process.exitCode = 1;
}
try {
  await app.weatherPosts.run();
  await app.mapPosts.run();
} catch {
  console.error('Weather maintenance failed.');
  process.exitCode = 1;
}
try {
  await app.observingMap?.refreshBrightness();
} catch (error) {
  console.error('Sky brightness maintenance failed.', error.message);
  process.exitCode = 1;
} finally {
  app.database.close();
}
