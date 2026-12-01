// TaigAYA entry point. The app lives in src/ (server) and public/ (browser).
import { loadConfig } from './src/config.js';
import { createApp } from './src/app.js';

const config = loadConfig();
createApp(config).listen(config.port, '127.0.0.1', () => {
  console.log(`TaigAYA dashboard at http://localhost:${config.port}/`);
  if (!config.defaultPassword) console.warn('TAIGAYA_DEFAULT_PASSWORD is not set. Add user stays off until it is.');
});
